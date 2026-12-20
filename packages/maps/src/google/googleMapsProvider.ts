import type { LatLng, Place, Route } from "@wayfinder/contracts";
import { DependencyError, failureKindForStatus } from "@wayfinder/resilience";
import type { z } from "zod";
import { MAX_INTERMEDIATE_STOPS, MAX_MATRIX_ELEMENTS, type MapsProvider, type PlaceSearch, type RouteMatrix, type RouteRequest } from "../port.ts";
import { decodePolyline } from "../polyline.ts";
import { ComputeRoutesResponse, parseDurationSeconds, PlacesSearchTextResponse, RouteMatrixResponse } from "./googleSchemas.ts";

const PLACES_URL = "https://places.googleapis.com/v1/places:searchText";
const ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";
const MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";

export type PlaceDetailLevel = "standard" | "with_opening_hours";

const PLACE_FIELDS: Record<PlaceDetailLevel, string> = {
  standard: "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.accessibilityOptions",
  with_opening_hours:
    "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.accessibilityOptions,places.currentOpeningHours.openNow",
};
const ROUTE_FIELDS = "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.legs.duration,routes.legs.distanceMeters";
const MATRIX_FIELDS = "originIndex,destinationIndex,duration,distanceMeters,status,condition";

export interface GoogleMapsOptions {
  apiKey: string;
  fetchFn?: typeof fetch;
  placeDetail?: PlaceDetailLevel;
  regionCode?: string;
}

const toWire = (point: LatLng) => ({ location: { latLng: { latitude: point.lat, longitude: point.lng } } });

export class GoogleMapsProvider implements MapsProvider {
  readonly name = "google";
  private readonly fetchFn: typeof fetch;

  constructor(private readonly options: GoogleMapsOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async searchPlaces(search: PlaceSearch, signal?: AbortSignal): Promise<Place[]> {
    const body = {
      textQuery: search.text,
      pageSize: Math.min(search.maxResults ?? 5, 10),
      regionCode: this.options.regionCode ?? "CA",
      ...(search.near
        ? {
            locationBias: {
              circle: {
                center: { latitude: search.near.lat, longitude: search.near.lng },
                radius: Math.min(search.radiusMeters ?? 10_000, 50_000),
              },
            },
          }
        : {}),
    };
    const fields = PLACE_FIELDS[this.options.placeDetail ?? "standard"];
    const response = await this.post("google.places", PLACES_URL, fields, body, PlacesSearchTextResponse, signal);
    return response.places.map((p) => ({
      providerPlaceId: p.id,
      name: p.displayName?.text ?? "Unnamed place",
      ...(p.formattedAddress ? { address: p.formattedAddress } : {}),
      location: { lat: p.location.latitude, lng: p.location.longitude },
      categories: p.types ?? [],
      accessibleParking: p.accessibilityOptions?.wheelchairAccessibleParking ?? null,
      wheelchairEntrance: p.accessibilityOptions?.wheelchairAccessibleEntrance ?? null,
      openNow: p.currentOpeningHours?.openNow ?? null,
      ...(p.editorialSummary ? { description: p.editorialSummary.text } : {}),
      source: "provider" as const,
    }));
  }

  async computeRoute(request: RouteRequest, signal?: AbortSignal): Promise<Route> {
    const intermediates = request.intermediates ?? [];
    if (intermediates.length > MAX_INTERMEDIATE_STOPS) {
      throw new DependencyError("google.routes", "invalid_request", `At most ${MAX_INTERMEDIATE_STOPS} stops per route`);
    }
    const trafficAware = request.trafficAware ?? false;
    const body = {
      origin: toWire(request.origin),
      destination: toWire(request.destination),
      intermediates: intermediates.map(toWire),
      travelMode: "DRIVE",
      routingPreference: trafficAware ? "TRAFFIC_AWARE" : "TRAFFIC_UNAWARE",
      ...(trafficAware && request.departAt ? { departureTime: request.departAt.toISOString() } : {}),
      routeModifiers: {
        avoidTolls: request.avoid?.tolls ?? false,
        avoidHighways: request.avoid?.highways ?? false,
        avoidFerries: request.avoid?.ferries ?? false,
      },
      units: "METRIC",
    };
    const response = await this.post("google.routes", ROUTES_URL, ROUTE_FIELDS, body, ComputeRoutesResponse, signal);
    const route = response.routes[0];
    if (!route) throw new DependencyError("google.routes", "invalid_response", "No drivable route was found");
    const polyline = decodePolyline(route.polyline.encodedPolyline);
    if (polyline.length < 2) throw new DependencyError("google.routes", "invalid_response", "Route geometry is empty");
    const durationSeconds = parseDurationSeconds(route.duration);
    const legs = route.legs.length
      ? route.legs.map((leg) => ({ distanceMeters: leg.distanceMeters, durationSeconds: parseDurationSeconds(leg.duration) }))
      : [{ distanceMeters: route.distanceMeters, durationSeconds }];
    return {
      legs,
      polyline,
      distanceMeters: route.distanceMeters,
      durationSeconds,
      trafficAware,
      source: "provider",
    };
  }

  async computeRouteMatrix(origins: LatLng[], destinations: LatLng[], signal?: AbortSignal): Promise<RouteMatrix> {
    if (origins.length * destinations.length > MAX_MATRIX_ELEMENTS) {
      throw new DependencyError("google.matrix", "invalid_request", `At most ${MAX_MATRIX_ELEMENTS} origin-destination pairs`);
    }
    const body = {
      origins: origins.map((o) => ({ waypoint: toWire(o) })),
      destinations: destinations.map((d) => ({ waypoint: toWire(d) })),
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_UNAWARE",
    };
    const elements = await this.post("google.matrix", MATRIX_URL, MATRIX_FIELDS, body, RouteMatrixResponse, signal);
    return {
      trafficAware: false,
      source: "provider",
      cells: elements.map((e) => {
        const found = e.condition === "ROUTE_EXISTS" && !e.status?.code && e.duration !== undefined;
        return {
          originIndex: e.originIndex,
          destinationIndex: e.destinationIndex,
          durationSeconds: found ? parseDurationSeconds(e.duration!) : null,
          distanceMeters: found ? (e.distanceMeters ?? 0) : null,
        };
      }),
    };
  }

  private async post<S extends z.ZodType>(
    dependency: string,
    url: string,
    fieldMask: string,
    body: unknown,
    schema: S,
    signal?: AbortSignal,
  ): Promise<z.infer<S>> {
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.options.apiKey,
          "x-goog-fieldmask": fieldMask,
        },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      throw new DependencyError(dependency, aborted ? "timeout" : "unavailable", `${dependency} could not be reached`);
    }
    if (!response.ok) {
      const retryAfter = Number(response.headers.get("retry-after"));
      throw new DependencyError(
        dependency,
        failureKindForStatus(response.status),
        `${dependency} answered ${response.status}`,
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
      );
    }
    const parsed = schema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) {
      throw new DependencyError(dependency, "invalid_response", `${dependency} returned data in an unexpected shape`);
    }
    return parsed.data;
  }
}
