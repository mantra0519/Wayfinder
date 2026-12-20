import request from "supertest";
import { describe, expect, it } from "vitest";
import { createLogger } from "@wayfinder/observability";
import { createApp } from "../src/app.ts";

const app = (databaseUp: boolean) =>
  createApp({
    logger: createLogger({ level: "silent" }),
    health: { checkDatabase: async () => databaseUp, mapsProvider: "fixture", modelProvider: "fake" },
  });

describe("api", () => {
  it("reports healthy when the database answers", async () => {
    const response = await request(app(true)).get("/api/v1/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "ok",
      checks: { database: true },
      providers: { maps: "fixture", model: "fake" },
    });
  });

  it("reports degraded with 503 when the database is down", async () => {
    const response = await request(app(false)).get("/api/v1/health");
    expect(response.status).toBe(503);
    expect(response.body.status).toBe("degraded");
  });

  it("returns a request id on every response and in error bodies", async () => {
    const response = await request(app(true)).get("/api/v1/nope");
    expect(response.status).toBe(404);
    expect(response.headers["x-request-id"]).toBeTruthy();
    expect(response.body.error.requestId).toBe(response.headers["x-request-id"]);
    expect(response.body.error.code).toBe("not_found");
  });

  it("keeps a valid caller-supplied request id and replaces an unsafe one", async () => {
    const kept = await request(app(true)).get("/api/v1/health").set("x-request-id", "trace-12345678");
    expect(kept.headers["x-request-id"]).toBe("trace-12345678");
    const replaced = await request(app(true)).get("/api/v1/health").set("x-request-id", "<script>");
    expect(replaced.headers["x-request-id"]).not.toBe("<script>");
  });

  it("answers malformed JSON with a validation error, not a stack trace", async () => {
    const response = await request(app(true))
      .post("/api/v1/health")
      .set("content-type", "application/json")
      .send("{not json");
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("validation_failed");
  });

  it("does not advertise the framework", async () => {
    const response = await request(app(true)).get("/api/v1/health");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });
});
