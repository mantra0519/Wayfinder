import type { LatLng, Place, Route, StopCategory } from "@wayfinder/contracts";

export interface PlaceSearch {
  text: string;
  category?: StopCategory;
  near?: LatLng;
  radiusMeters?: number;
  maxResults?: number;
}

export interface RouteRequest {
  origin: LatLng;
  destination: LatLng;
  intermediates?: LatLng[];
  departAt?: Date;
  trafficAware?: boolean;
  avoid?: { tolls?: boolean; highways?: boolean; ferries?: boolean };
}

export interface MatrixCell {
  originIndex: number;
  destinationIndex: number;
  durationSeconds: number | null;
  distanceMeters: number | null;
}

export interface RouteMatrix {
  cells: MatrixCell[];
  trafficAware: boolean;
  source: "provider" | "simulated";
}

export interface MapsProvider {
  readonly name: string;
  searchPlaces(search: PlaceSearch, signal?: AbortSignal): Promise<Place[]>;
  computeRoute(request: RouteRequest, signal?: AbortSignal): Promise<Route>;
  computeRouteMatrix(origins: LatLng[], destinations: LatLng[], signal?: AbortSignal): Promise<RouteMatrix>;
}

export const MAX_INTERMEDIATE_STOPS = 10;
export const MAX_MATRIX_ELEMENTS = 625;

export function durationOf(matrix: RouteMatrix, originIndex: number, destinationIndex: number): number | null {
  return (
    matrix.cells.find((c) => c.originIndex === originIndex && c.destinationIndex === destinationIndex)
      ?.durationSeconds ?? null
  );
}
