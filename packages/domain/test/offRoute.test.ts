import { describe, expect, it } from "vitest";
import { OffRouteDetector } from "../src/index.ts";

const route = [
  { lat: 47.56, lng: -52.75 },
  { lat: 47.56, lng: -52.7 },
];
const metersNorth = (meters: number) => ({ lat: 47.56 + meters / 111_195, lng: -52.72 });
const fix = (meters: number, accuracyMeters = 5) => ({ position: metersNorth(meters), accuracyMeters });

describe("OffRouteDetector", () => {
  it("stays on route within the tolerance", () => {
    const detector = new OffRouteDetector(route);
    expect(detector.observe(fix(20)).status).toBe("on_route");
  });

  it("needs three consecutive bad fixes before declaring off route, so one GPS jump does not trigger a reroute", () => {
    const detector = new OffRouteDetector(route);
    expect(detector.observe(fix(120)).status).toBe("drifting");
    expect(detector.observe(fix(130)).status).toBe("drifting");
    expect(detector.observe(fix(140)).status).toBe("off_route");
  });

  it("resets the count when the car comes back onto the route", () => {
    const detector = new OffRouteDetector(route);
    detector.observe(fix(120));
    detector.observe(fix(120));
    expect(detector.observe(fix(10)).status).toBe("on_route");
    expect(detector.observe(fix(120)).status).toBe("drifting");
  });

  it("ignores fixes too inaccurate to judge", () => {
    const detector = new OffRouteDetector(route);
    expect(detector.observe(fix(500, 200)).status).toBe("ignored_low_accuracy");
  });

  it("widens the allowance by the fix's own accuracy", () => {
    const detector = new OffRouteDetector(route);
    expect(detector.observe(fix(70, 35)).status).toBe("on_route");
  });
});
