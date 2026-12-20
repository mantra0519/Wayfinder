import { describe, expect, it } from "vitest";
import { TripIntent } from "../src/index.ts";

describe("TripIntent", () => {
  it("accepts the brief's example request as must and prefer constraints", () => {
    const parsed = TripIntent.parse({
      destination: { text: "Avalon Mall" },
      stops: [
        { query: { text: "fuel", category: "fuel" } },
        {
          query: { text: "coffee shop", category: "coffee" },
          attributes: [
            { name: "accessible_parking", strength: "must" },
            { name: "quiet", strength: "prefer" },
          ],
        },
      ],
      constraints: [{ kind: "arrive_by", at: "2026-12-21T16:30:00-03:30", strength: "must" }],
    });

    expect(parsed.stops).toHaveLength(2);
    expect(parsed.clarifications).toEqual([]);
  });

  it("rejects coordinates invented by the model instead of silently dropping them", () => {
    const result = TripIntent.safeParse({
      destination: { text: "Avalon Mall", lat: 47.56, lng: -52.75 },
    });

    expect(result.success).toBe(false);
  });

  it("rejects an unknown constraint kind", () => {
    const result = TripIntent.safeParse({
      destination: { text: "Avalon Mall" },
      constraints: [{ kind: "teleport", strength: "must" }],
    });

    expect(result.success).toBe(false);
  });

  it("caps the number of stops so one request cannot fan out into unbounded tool calls", () => {
    const stops = Array.from({ length: 6 }, () => ({ query: { text: "coffee" } }));

    expect(TripIntent.safeParse({ destination: { text: "x" }, stops }).success).toBe(false);
  });
});
