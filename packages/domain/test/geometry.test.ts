import { describe, expect, it } from "vitest";
import { distanceToPolylineMeters, haversineMeters } from "../src/index.ts";

const pointA = { lat: 47.5701, lng: -52.6819 };
const pointB = { lat: 47.5236, lng: -52.6195 };

describe("haversineMeters", () => {
  it("is zero for the same point", () => {
    expect(haversineMeters(pointA, pointA)).toBe(0);
  });

  it("gives 111.195 km for one degree of latitude, the textbook value for the mean Earth radius", () => {
    const meters = haversineMeters({ lat: 47, lng: -52.7 }, { lat: 48, lng: -52.7 });
    expect(meters).toBeCloseTo(111_195, -1);
  });

  it("is symmetric", () => {
    expect(haversineMeters(pointA, pointB)).toBeCloseTo(haversineMeters(pointB, pointA), 6);
  });
});

describe("distanceToPolylineMeters", () => {
  const eastWest = [
    { lat: 47.56, lng: -52.75 },
    { lat: 47.56, lng: -52.7 },
  ];

  it("measures the perpendicular distance to a segment", () => {
    const north100m = { lat: 47.56 + 100 / 111_195, lng: -52.72 };
    expect(distanceToPolylineMeters(north100m, eastWest)).toBeCloseTo(100, 0);
  });

  it("measures to the nearest end when the point is past the segment", () => {
    const pastEnd = { lat: 47.56, lng: -52.69 };
    expect(distanceToPolylineMeters(pastEnd, eastWest)).toBeCloseTo(haversineMeters(pastEnd, eastWest[1]!), -1);
  });
});
