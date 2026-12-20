import { describe, expect, it } from "vitest";
import { decodePolyline } from "../src/index.ts";

describe("decodePolyline", () => {
  it("decodes the example from Google's encoded polyline algorithm documentation", () => {
    expect(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@")).toEqual([
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ]);
  });

  it("rejects a truncated string instead of returning a wrong point", () => {
    expect(() => decodePolyline("_p~iF~ps|U_")).toThrow(/Truncated/);
  });
});
