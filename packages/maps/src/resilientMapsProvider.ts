import type { LatLng, Place, Route } from "@wayfinder/contracts";
import {
  CircuitBreaker,
  DEFAULT_RETRY,
  type AttemptReport,
  type RetryPolicy,
  type Sleeper,
  withRetry,
  withTimeout,
} from "@wayfinder/resilience";
import type { MapsProvider, PlaceSearch, RouteMatrix, RouteRequest } from "./port.ts";

export interface ResilienceSettings {
  timeoutMs: number;
  retry: RetryPolicy;
  breaker: { failureThreshold: number; openForMs: number };
  sleeper?: Sleeper;
  onAttemptFailed?: (operation: string, report: AttemptReport) => void;
}

export const DEFAULT_MAPS_RESILIENCE: ResilienceSettings = {
  timeoutMs: 5_000,
  retry: { ...DEFAULT_RETRY, maxAttempts: 2 },
  breaker: { failureThreshold: 5, openForMs: 30_000 },
};

export class ResilientMapsProvider implements MapsProvider {
  readonly name: string;
  private readonly breaker: CircuitBreaker;

  constructor(
    private readonly inner: MapsProvider,
    private readonly settings: ResilienceSettings = DEFAULT_MAPS_RESILIENCE,
  ) {
    this.name = inner.name;
    this.breaker = new CircuitBreaker(`maps.${inner.name}`, settings.breaker);
  }

  searchPlaces(search: PlaceSearch): Promise<Place[]> {
    return this.call("searchPlaces", (signal) => this.inner.searchPlaces(search, signal));
  }

  computeRoute(request: RouteRequest): Promise<Route> {
    return this.call("computeRoute", (signal) => this.inner.computeRoute(request, signal));
  }

  computeRouteMatrix(origins: LatLng[], destinations: LatLng[]): Promise<RouteMatrix> {
    return this.call("computeRouteMatrix", (signal) => this.inner.computeRouteMatrix(origins, destinations, signal));
  }

  private call<T>(operation: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const dependency = `maps.${this.inner.name}.${operation}`;
    return withRetry(
      () => this.breaker.run(() => withTimeout(dependency, this.settings.timeoutMs, work)),
      this.settings.retry,
      {
        ...(this.settings.sleeper ? { sleeper: this.settings.sleeper } : {}),
        onAttemptFailed: (report) => this.settings.onAttemptFailed?.(operation, report),
      },
    );
  }
}
