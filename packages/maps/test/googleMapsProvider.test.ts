import { describe, expect, it } from "vitest";
import { GoogleMapsProvider } from "../src/index.ts";

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: any;
}

function fakeFetch(status: number, payload: unknown, headers: Record<string, string> = {}) {
  const calls: Captured[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return new Response(typeof payload === "string" ? payload : JSON.stringify(payload), { status, headers });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const origin = { lat: 47.56, lng: -52.75 };
const destination = { lat: 47.6, lng: -52.7 };

describe("GoogleMapsProvider.searchPlaces", () => {
  it("sends the key and a minimal field mask, and maps the response to our Place shape", async () => {
    const { fetchFn, calls } = fakeFetch(200, {
      places: [
        {
          id: "abc",
          displayName: { text: "Example Mall" },
          formattedAddress: "1 Example Rd",
          location: { latitude: 47.56, longitude: -52.75 },
          types: ["shopping_mall"],
          accessibilityOptions: { wheelchairAccessibleParking: true },
        },
      ],
    });
    const provider = new GoogleMapsProvider({ apiKey: "test-key-123456789012345", fetchFn });

    const places = await provider.searchPlaces({ text: "mall", near: origin, radiusMeters: 5_000 });

    expect(calls[0]!.url).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(calls[0]!.headers["x-goog-api-key"]).toBe("test-key-123456789012345");
    expect(calls[0]!.headers["x-goog-fieldmask"]).not.toContain("editorialSummary");
    expect(calls[0]!.headers["x-goog-fieldmask"]).not.toContain("currentOpeningHours");
    expect(calls[0]!.body.locationBias.circle.radius).toBe(5_000);
    expect(places).toEqual([
      {
        providerPlaceId: "abc",
        name: "Example Mall",
        address: "1 Example Rd",
        location: { lat: 47.56, lng: -52.75 },
        categories: ["shopping_mall"],
        accessibleParking: true,
        wheelchairEntrance: null,
        openNow: null,
        source: "provider",
      },
    ]);
  });

  it("treats an unexpected response shape as a provider error, never as data", async () => {
    const { fetchFn } = fakeFetch(200, { places: [{ id: "abc", location: { latitude: "north" } }] });
    const provider = new GoogleMapsProvider({ apiKey: "k".repeat(24), fetchFn });
    await expect(provider.searchPlaces({ text: "mall" })).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("reports rate limiting as retryable and passes on Retry-After", async () => {
    const { fetchFn } = fakeFetch(429, { error: "slow down" }, { "retry-after": "2" });
    const provider = new GoogleMapsProvider({ apiKey: "k".repeat(24), fetchFn });
    await expect(provider.searchPlaces({ text: "mall" })).rejects.toMatchObject({
      kind: "rate_limited",
      retryable: true,
      retryAfterMs: 2_000,
    });
  });

  it("reports a rejected key as unauthorized and does not leak the key in the message", async () => {
    const { fetchFn } = fakeFetch(403, { error: "denied" });
    const provider = new GoogleMapsProvider({ apiKey: "secret-key-should-not-appear", fetchFn });
    const error = await provider.searchPlaces({ text: "mall" }).catch((e) => e);
    expect(error.kind).toBe("unauthorized");
    expect(error.message).not.toContain("secret-key");
  });
});

describe("GoogleMapsProvider.computeRoute", () => {
  it("asks for a traffic-unaware route by default and decodes the geometry", async () => {
    const { fetchFn, calls } = fakeFetch(200, {
      routes: [
        {
          duration: "1260s",
          distanceMeters: 9_600,
          polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" },
          legs: [
            { duration: "600s", distanceMeters: 4_000 },
            { duration: "660s", distanceMeters: 5_600 },
          ],
        },
      ],
    });
    const provider = new GoogleMapsProvider({ apiKey: "k".repeat(24), fetchFn });

    const route = await provider.computeRoute({ origin, destination, intermediates: [{ lat: 47.58, lng: -52.72 }] });

    expect(calls[0]!.body.routingPreference).toBe("TRAFFIC_UNAWARE");
    expect(calls[0]!.body.intermediates).toHaveLength(1);
    expect(route.durationSeconds).toBe(1_260);
    expect(route.legs.map((l) => l.durationSeconds)).toEqual([600, 660]);
    expect(route.polyline).toHaveLength(3);
    expect(route).toMatchObject({ trafficAware: false, source: "provider" });
  });

  it("sends a departure time only for traffic-aware routes", async () => {
    const { fetchFn, calls } = fakeFetch(200, {
      routes: [{ duration: "60s", distanceMeters: 10, polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" } }],
    });
    const provider = new GoogleMapsProvider({ apiKey: "k".repeat(24), fetchFn });
    await provider.computeRoute({ origin, destination, trafficAware: true, departAt: new Date("2026-12-21T19:00:00Z") });
    expect(calls[0]!.body).toMatchObject({ routingPreference: "TRAFFIC_AWARE", departureTime: "2026-12-21T19:00:00.000Z" });
  });

  it("refuses more than 10 stops before calling Google, keeping requests on the cheaper SKU", async () => {
    const { fetchFn, calls } = fakeFetch(200, {});
    const provider = new GoogleMapsProvider({ apiKey: "k".repeat(24), fetchFn });
    const intermediates = Array.from({ length: 11 }, () => origin);
    await expect(provider.computeRoute({ origin, destination, intermediates })).rejects.toMatchObject({
      kind: "invalid_request",
    });
    expect(calls).toHaveLength(0);
  });

  it("reports no route as a provider error", async () => {
    const { fetchFn } = fakeFetch(200, {});
    const provider = new GoogleMapsProvider({ apiKey: "k".repeat(24), fetchFn });
    await expect(provider.computeRoute({ origin, destination })).rejects.toMatchObject({ kind: "invalid_response" });
  });
});

describe("GoogleMapsProvider.computeRouteMatrix", () => {
  it("maps elements by index and marks unreachable pairs as null", async () => {
    const { fetchFn } = fakeFetch(200, [
      { originIndex: 0, destinationIndex: 1, duration: "300s", distanceMeters: 2_000, condition: "ROUTE_EXISTS" },
      { originIndex: 0, destinationIndex: 0, condition: "ROUTE_NOT_FOUND" },
    ]);
    const provider = new GoogleMapsProvider({ apiKey: "k".repeat(24), fetchFn });
    const matrix = await provider.computeRouteMatrix([origin], [origin, destination]);
    expect(matrix.cells).toEqual([
      { originIndex: 0, destinationIndex: 1, durationSeconds: 300, distanceMeters: 2_000 },
      { originIndex: 0, destinationIndex: 0, durationSeconds: null, distanceMeters: null },
    ]);
  });
});
