import { LatLng, StopCategory, type Disruption, type Place, type Route } from "@wayfinder/contracts";
import { MAX_INTERMEDIATE_STOPS, MAX_MATRIX_ELEMENTS, type DisruptionFeed, type MapsProvider, type RouteMatrix } from "@wayfinder/maps";
import { z } from "zod";
import type { ToolDefinition } from "./registry.ts";

export const TOOL_NAMES = {
  geocodePlace: "geocode_place",
  searchNearbyPlaces: "search_nearby_places",
  estimateStopDuration: "estimate_stop_duration",
  computeRouteMatrix: "compute_route_matrix",
  computeRoute: "compute_route",
  getDisruptions: "get_disruptions",
} as const;

/** Read-only tools only. Saving a trip is not a tool here: it needs the user's confirmation (API). */
export const DEFAULT_ALLOW_LIST = {
  resolve_places: [TOOL_NAMES.geocodePlace, TOOL_NAMES.searchNearbyPlaces, TOOL_NAMES.estimateStopDuration],
  route: [TOOL_NAMES.computeRouteMatrix, TOOL_NAMES.computeRoute, TOOL_NAMES.getDisruptions],
} as const;

const Text = z.string().trim().min(1).max(200);

export const GeocodePlaceArgs = z.strictObject({
  text: Text,
  category: StopCategory.optional(),
  near: LatLng.optional(),
  maxResults: z.number().int().min(1).max(5).default(5),
});

export const SearchNearbyArgs = z.strictObject({
  text: Text,
  category: StopCategory.optional(),
  near: LatLng,
  radiusMeters: z.number().int().min(100).max(50_000),
  maxResults: z.number().int().min(1).max(5).default(3),
});

export const EstimateStopDurationArgs = z.strictObject({
  category: StopCategory.optional(),
  requestedMinutes: z.number().int().min(0).max(240).optional(),
});

export const ComputeRouteMatrixArgs = z.strictObject({
  points: z
    .array(LatLng)
    .min(2)
    .refine((p) => p.length * p.length <= MAX_MATRIX_ELEMENTS, `at most ${MAX_MATRIX_ELEMENTS} matrix elements`),
});

export const ComputeRouteArgs = z.strictObject({
  origin: LatLng,
  destination: LatLng,
  intermediates: z.array(LatLng).max(MAX_INTERMEDIATE_STOPS).default([]),
  avoid: z
    .strictObject({ tolls: z.boolean().default(false), highways: z.boolean().default(false), ferries: z.boolean().default(false) })
    .default({ tolls: false, highways: false, ferries: false }),
});

export const GetDisruptionsArgs = z.strictObject({
  points: z.array(LatLng).min(1).max(MAX_MATRIX_ELEMENTS),
  at: z.iso.datetime(),
  radiusMeters: z.number().int().min(0).max(50_000),
});

/** Minutes spent at a stop when the user did not say. A documented guess, labelled as a default. */
export const DEFAULT_VISIT_MINUTES: Record<StopCategory | "unknown", number> = {
  fuel: 5,
  ev_charging: 30,
  coffee: 10,
  pharmacy: 10,
  grocery: 20,
  restaurant: 45,
  parking: 0,
  other: 10,
  unknown: 10,
};

export interface StopDuration {
  seconds: number;
  source: "user" | "default";
}

export function mapsTools(maps: MapsProvider) {
  const geocodePlace: ToolDefinition<z.output<typeof GeocodePlaceArgs>, Place[]> = {
    name: TOOL_NAMES.geocodePlace,
    description: "Find a named place or address. Returns up to 5 candidates, nearest first if a position is given.",
    args: GeocodePlaceArgs,
    run: (a, signal) =>
      maps.searchPlaces(
        { text: a.text, maxResults: a.maxResults, ...(a.category ? { category: a.category } : {}), ...(a.near ? { near: a.near } : {}) },
        signal,
      ),
  };

  const searchNearbyPlaces: ToolDefinition<z.output<typeof SearchNearbyArgs>, Place[]> = {
    name: TOOL_NAMES.searchNearbyPlaces,
    description: "Find places of a kind (gas, coffee) within a radius of a position.",
    args: SearchNearbyArgs,
    run: (a, signal) =>
      maps.searchPlaces(
        { text: a.text, near: a.near, radiusMeters: a.radiusMeters, maxResults: a.maxResults, ...(a.category ? { category: a.category } : {}) },
        signal,
      ),
  };

  const estimateStopDuration: ToolDefinition<z.output<typeof EstimateStopDurationArgs>, StopDuration> = {
    name: TOOL_NAMES.estimateStopDuration,
    description: "How long a stop takes: the user's own number if given, otherwise a default per category.",
    args: EstimateStopDurationArgs,
    run: async (a) =>
      a.requestedMinutes !== undefined
        ? { seconds: a.requestedMinutes * 60, source: "user" }
        : { seconds: DEFAULT_VISIT_MINUTES[a.category ?? "unknown"] * 60, source: "default" },
  };

  const computeRouteMatrix: ToolDefinition<z.output<typeof ComputeRouteMatrixArgs>, RouteMatrix> = {
    name: TOOL_NAMES.computeRouteMatrix,
    description: "Drive times between every pair of the given points.",
    args: ComputeRouteMatrixArgs,
    run: (a, signal) => maps.computeRouteMatrix(a.points, a.points, signal),
  };

  const computeRoute: ToolDefinition<z.output<typeof ComputeRouteArgs>, Route> = {
    name: TOOL_NAMES.computeRoute,
    description: "The driving route through the points in the given order, with distance, time and a polyline.",
    args: ComputeRouteArgs,
    run: (a, signal) =>
      maps.computeRoute(
        { origin: a.origin, destination: a.destination, intermediates: a.intermediates, avoid: a.avoid, trafficAware: true },
        signal,
      ),
  };

  return [geocodePlace, searchNearbyPlaces, estimateStopDuration, computeRouteMatrix, computeRoute] as const;
}

export function disruptionTools(feed: DisruptionFeed) {
  const getDisruptions: ToolDefinition<z.output<typeof GetDisruptionsArgs>, Disruption[]> = {
    name: TOOL_NAMES.getDisruptions,
    description: "Reported road problems (closures, collisions, roadwork) active at a time near the given points.",
    args: GetDisruptionsArgs,
    run: (a, signal) => feed.disruptionsNear(a.points, new Date(a.at), a.radiusMeters, signal),
  };
  return [getDisruptions] as const;
}
