import { describe, expect, it } from "vitest";
import { CircuitBreaker, DependencyError, failureKindForStatus, withRetry, withTimeout } from "../src/index.ts";

const noSleep = { sleep: async () => undefined };
const unavailable = () => new DependencyError("maps", "unavailable", "503");
const badRequest = () => new DependencyError("maps", "invalid_request", "400");

describe("withTimeout", () => {
  it("returns the result when work finishes in time", async () => {
    expect(await withTimeout("maps", 100, async () => "ok")).toBe("ok");
  });

  it("fails with a timeout and aborts the work when it is too slow", async () => {
    let aborted = false;
    const slow = (signal: AbortSignal) =>
      new Promise<string>((resolve) => {
        signal.addEventListener("abort", () => (aborted = true));
        setTimeout(() => resolve("late"), 200);
      });
    await expect(withTimeout("model", 20, slow)).rejects.toMatchObject({ kind: "timeout", dependency: "model" });
    expect(aborted).toBe(true);
  });
});

describe("withRetry", () => {
  it("retries a transient failure and reports each failed attempt", async () => {
    const reports: number[] = [];
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls++;
        if (calls < 2) throw unavailable();
        return "ok";
      },
      { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 100 },
      { sleeper: noSleep, onAttemptFailed: (r) => reports.push(r.attempt) },
    );
    expect(result).toBe("ok");
    expect(calls).toBe(2);
    expect(reports).toEqual([1]);
  });

  it("stops after the attempt limit, so retries are bounded", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw unavailable();
        },
        { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 100 },
        { sleeper: noSleep },
      ),
    ).rejects.toMatchObject({ kind: "unavailable" });
    expect(calls).toBe(3);
  });

  it("does not retry a request that is wrong, because it would fail the same way again", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw badRequest();
        },
        undefined,
        { sleeper: noSleep },
      ),
    ).rejects.toMatchObject({ kind: "invalid_request" });
    expect(calls).toBe(1);
  });

  it("backs off exponentially with jitter, capped at the maximum delay", async () => {
    const delays: number[] = [];
    await expect(
      withRetry(
        async () => {
          throw unavailable();
        },
        { maxAttempts: 4, baseDelayMs: 100, maxDelayMs: 300 },
        { sleeper: noSleep, random: () => 1, onAttemptFailed: (r) => delays.push(r.delayMs) },
      ),
    ).rejects.toThrow();
    expect(delays).toEqual([100, 200, 300, 0]);
  });
});

describe("CircuitBreaker", () => {
  it("opens after repeated outages, refuses calls while open, and tries again after the cool-down", async () => {
    let now = 0;
    const breaker = new CircuitBreaker("maps", { failureThreshold: 2, openForMs: 1_000, now: () => now });
    const failing = async () => {
      throw unavailable();
    };
    await expect(breaker.run(failing)).rejects.toThrow();
    await expect(breaker.run(failing)).rejects.toThrow();
    expect(breaker.currentState).toBe("open");
    await expect(breaker.run(async () => "x")).rejects.toMatchObject({ kind: "circuit_open" });

    now = 1_000;
    expect(breaker.currentState).toBe("half_open");
    expect(await breaker.run(async () => "recovered")).toBe("recovered");
    expect(breaker.currentState).toBe("closed");
  });

  it("does not count a bad request as an outage", async () => {
    const breaker = new CircuitBreaker("maps", { failureThreshold: 1, openForMs: 1_000 });
    await expect(breaker.run(async () => Promise.reject(badRequest()))).rejects.toThrow();
    expect(breaker.currentState).toBe("closed");
  });
});

describe("failureKindForStatus", () => {
  it("maps HTTP statuses to retryable and non-retryable kinds", () => {
    expect(failureKindForStatus(429)).toBe("rate_limited");
    expect(failureKindForStatus(503)).toBe("unavailable");
    expect(failureKindForStatus(403)).toBe("unauthorized");
    expect(failureKindForStatus(400)).toBe("invalid_request");
  });
});
