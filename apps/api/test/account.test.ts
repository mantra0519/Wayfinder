import { createLogger } from "@wayfinder/observability";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startCleanup } from "../src/cleanup.ts";
import { testApp } from "./testApp.ts";

describe("DELETE /me", () => {
  it("deletes the signed-in user only, and their token stops working", async () => {
    const { app } = testApp();
    const signIn = async (displayName: string) => {
      const { body } = await request(app).post("/api/v1/sessions").send({ displayName });
      return { authorization: `Bearer ${body.token}` };
    };
    const ann = await signIn("Ann");
    const bob = await signIn("Bob");
    for (const user of [ann, bob]) await request(app).put("/api/v1/preferences/avoid_tolls").set(user).send({ value: true }).expect(200);

    await request(app).delete("/api/v1/me").expect(401);
    await request(app).delete("/api/v1/me").set(ann).expect(204);
    await request(app).get("/api/v1/trips").set(ann).expect(401);
    await request(app).delete("/api/v1/me").set(ann).expect(401);
    expect((await request(app).get("/api/v1/preferences").set(bob).expect(200)).body.preferences).toHaveLength(1);
  });
});

describe("startCleanup", () => {
  afterEach(() => void vi.useRealTimers());

  it("runs at start and on a timer, keeps going after a failure, and stops when told", async () => {
    vi.useFakeTimers();
    const deleteExpired = vi
      .fn(async () => ({ proposals: 0, sessions: 0, keys: 0 }))
      .mockRejectedValueOnce(new Error("database is down"));
    const stop = startCleanup({ deleteExpired }, createLogger({ level: "silent" }), 1_000);
    expect(deleteExpired).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(deleteExpired).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(deleteExpired).toHaveBeenCalledTimes(3);
  });
});
