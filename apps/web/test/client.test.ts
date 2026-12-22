import { describe, expect, it } from "vitest";
import { ApiFailure, WayfinderClient, type TokenStore } from "../src/api/client.ts";

function memoryTokens(token: string | null = null): TokenStore {
  return { get: () => token, set: (next) => void (token = next) };
}

type Seen = { method: string; path: string; headers: Record<string, string> };

/** A stand-in server: each path has a list of answers, used in order (the last one repeats). */
function server(answers: Record<string, [number, unknown][]>) {
  const seen: Seen[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.replace("/api/v1", "")}`;
    seen.push({ method: init.method!, path: url, headers: init.headers as Record<string, string> });
    const list = answers[key]!;
    const [status, body] = list.length > 1 ? list.shift()! : list[0]!;
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fetcher, seen };
}

const trip = { id: "t1", status: "planned", version: 1, title: null, arriveBy: null, createdAt: "2026-12-22T15:00:00Z", stops: [] };

describe("WayfinderClient", () => {
  it("signs in once, even for two requests at the same time", async () => {
    const { fetcher, seen } = server({ "POST /sessions": [[201, { token: "a" }]], "GET /trips": [[200, { trips: [trip] }]], "GET /preferences": [[200, { preferences: [] }]] });
    const client = new WayfinderClient(memoryTokens(), fetcher);
    await Promise.all([client.trips(), client.preferences()]);
    expect(seen.filter((s) => s.path.endsWith("/sessions"))).toHaveLength(1);
  });

  it("signs in again when the session has ended, but only once", async () => {
    const { fetcher, seen } = server({ "POST /sessions": [[201, { token: "new" }]], "GET /trips": [[401, { error: { message: "no" } }], [200, { trips: [] }]] });
    expect(await new WayfinderClient(memoryTokens("old"), fetcher).trips()).toEqual([]);
    expect(seen.at(-1)!.headers.authorization).toBe("Bearer new");

    const refused = server({ "POST /sessions": [[201, { token: "new" }]], "GET /trips": [[401, { error: { message: "Sign in first." } }]] });
    await expect(new WayfinderClient(memoryTokens("old"), refused.fetcher).trips()).rejects.toMatchObject({ status: 401, message: "Sign in first." });
  });

  it("sends the same Idempotency-Key for the same proposal, so a double click saves one trip", async () => {
    const { fetcher, seen } = server({ "POST /proposals/p1/confirm": [[201, { trip }]] });
    const client = new WayfinderClient(memoryTokens("a"), fetcher);
    await client.confirm("p1");
    await client.confirm("p1");
    expect(new Set(seen.map((s) => s.headers["idempotency-key"]))).toEqual(new Set(["confirm-p1"]));
  });

  it("deletes the account it is signed in as, and never signs in to do it", async () => {
    const tokens = memoryTokens("a");
    const ok = server({ "DELETE /me": [[204, null]] });
    await new WayfinderClient(tokens, ok.fetcher).deleteAccount();
    expect(tokens.get()).toBeNull();
    await new WayfinderClient(tokens, ok.fetcher).deleteAccount(); // never signed in: nothing to delete
    expect(ok.seen).toHaveLength(1);

    const ended = server({ "DELETE /me": [[401, { error: { message: "no" } }]] });
    await expect(new WayfinderClient(memoryTokens("old"), ended.fetcher).deleteAccount()).rejects.toThrow("session has ended");
    expect(ended.seen).toHaveLength(1);
  });

  it("shows the server's own message, and a plain one when the server or its answer is wrong", async () => {
    const conflict = server({ "POST /proposals/p1/confirm": [[409, { error: { message: "This proposal has expired." } }]] });
    await expect(new WayfinderClient(memoryTokens("a"), conflict.fetcher).confirm("p1")).rejects.toThrow("This proposal has expired.");

    const odd = server({ "GET /trips": [[200, { trips: "none" }]] });
    await expect(new WayfinderClient(memoryTokens("a"), odd.fetcher).trips()).rejects.toThrow("does not understand");

    const down = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    const error = await new WayfinderClient(memoryTokens("a"), down).trips().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiFailure);
    expect((error as ApiFailure).status).toBe(0);
  });
});
