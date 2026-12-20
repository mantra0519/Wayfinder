import { describe, expect, it } from "vitest";
import { REDACTED, redact, redactString } from "../src/index.ts";

describe("redact", () => {
  it("removes secrets by key name", () => {
    expect(redact({ apiKey: "x", Authorization: "Bearer y", databaseUrl: "z" })).toEqual({
      apiKey: REDACTED,
      Authorization: REDACTED,
      databaseUrl: REDACTED,
    });
  });

  it("removes secrets found inside free text, such as a connection string in an error message", () => {
    const message = "connect failed for postgres://app:hunter2@db:5432/navigator";
    expect(redactString(message)).toBe(`connect failed for ${REDACTED}`);
  });

  it("removes a Google API key pattern from text", () => {
    expect(redactString(`key=AIza${"a".repeat(35)}`)).toBe(`key=${REDACTED}`);
  });

  it("coarsens coordinates to about 1 km instead of logging a precise location", () => {
    expect(redact({ origin: { lat: 47.561234, lng: -52.712345 } })).toEqual({
      origin: { lat: 47.56, lng: -52.71 },
    });
  });

  it("removes contact details", () => {
    expect(redact({ email: "a@b.ca", note: "mail me at a@b.ca" })).toEqual({
      email: REDACTED,
      note: `mail me at ${REDACTED}`,
    });
  });

  it("leaves ordinary values alone", () => {
    expect(redact({ step: "compute_route", latencyMs: 412, ok: true })).toEqual({
      step: "compute_route",
      latencyMs: 412,
      ok: true,
    });
  });
});
