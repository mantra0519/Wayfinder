import { describe, expect, it } from "vitest";
import { applyDisruptions, arrivalRange, legKey } from "../src/index.ts";

// Made-up points and times.
const a = { lat: 47.56, lng: -52.75 };
const b = { lat: 47.56, lng: -52.71 }; // about 3 km east of a
const c = { lat: 47.6, lng: -52.75 }; // about 4.4 km north of a
const closure = { id: "x", location: { lat: 47.5601, lng: -52.73 }, radiusMeters: 200, delaySeconds: 600 };

describe("applyDisruptions", () => {
  it("slows only the legs that pass the disruption, in both directions", () => {
    const { durations, hits } = applyDisruptions(
      [
        [0, 300, 400],
        [300, 0, 500],
        [400, 500, 0],
      ],
      [a, b, c],
      [closure],
    );
    expect(durations[0]![1]).toBe(900);
    expect(durations[1]![0]).toBe(900);
    expect(durations[0]![2]).toBe(400);
    expect([...hits.keys()].sort()).toEqual([legKey(0, 1), legKey(1, 0)]);
  });

  it("leaves unknown legs unknown", () => {
    expect(applyDisruptions([[0, null], [null, 0]], [a, b], [closure]).durations[0]![1]).toBeNull();
  });
});

describe("arrivalRange", () => {
  it("puts the planned arrival inside the range and widens it for a reported delay", () => {
    const depart = new Date("2026-12-21T15:00:00Z");
    const calm = arrivalRange(depart, { driveSeconds: 1200, visitSeconds: 300, reportedDelaySeconds: 0 });
    const planned = depart.getTime() + 1500 * 1000;
    expect(calm.earliest.getTime()).toBeLessThan(planned);
    expect(calm.latest.getTime()).toBeGreaterThan(planned);
    const delayed = arrivalRange(depart, { driveSeconds: 1800, visitSeconds: 300, reportedDelaySeconds: 600 });
    expect(delayed.latest.getTime() - delayed.earliest.getTime()).toBeGreaterThan(calm.latest.getTime() - calm.earliest.getTime());
  });
});
