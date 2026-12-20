import type { LatLng, Place, Route } from "@wayfinder/contracts";
import { haversineMeters } from "@wayfinder/domain";
import { DependencyError } from "@wayfinder/resilience";
import type { MapsProvider, PlaceSearch, RouteMatrix, RouteRequest } from "../port.ts";

export interface FixtureDataset {
  label: string;
  places: Place[];
}

export interface FixtureOptions {
  roadFactor?: number;
  averageSpeedKmh?: number;
  failures?: Partial<Record<"searchPlaces" | "computeRoute" | "computeRouteMatrix", DependencyError[]>>;
}

const STOP_WORDS = new Set(["the", "and", "for", "near", "find", "stop", "take", "some", "with", "any"]);
const normalise = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, " ");

export class FixtureMapsProvider implements MapsProvider {
  readonly name = "fixture";
  private readonly roadFactor: number;
  private readonly metersPerSecond: number;
  private readonly failures: NonNullable<FixtureOptions["failures"]>;

  constructor(
    private readonly dataset: FixtureDataset,
    options: FixtureOptions = {},
  ) {
    this.roadFactor = options.roadFactor ?? 1.35;
    this.metersPerSecond = ((options.averageSpeedKmh ?? 40) * 1000) / 3600;
    this.failures = Object.fromEntries(
      Object.entries(options.failures ?? {}).map(([operation, errors]) => [operation, [...(errors ?? [])]]),
    );
  }

  async searchPlaces(search: PlaceSearch): Promise<Place[]> {
    this.failNextIfScripted("searchPlaces");
    const words = normalise(search.text).split(/\s+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
    const matches = this.dataset.places.filter((place) => {
      const haystack = normalise(`${place.name} ${place.categories.join(" ")}`);
      const categoryMatch = search.category ? place.categories.includes(search.category) : false;
      return categoryMatch || words.some((word) => haystack.includes(word));
    });
    const ranked = search.near
      ? matches.sort((a, b) => haversineMeters(search.near!, a.location) - haversineMeters(search.near!, b.location))
      : matches;
    return ranked.slice(0, search.maxResults ?? 5);
  }

  async computeRoute(request: RouteRequest): Promise<Route> {
    this.failNextIfScripted("computeRoute");
    const points = [request.origin, ...(request.intermediates ?? []), request.destination];
    const legs = points.slice(1).map((to, i) => this.leg(points[i]!, to));
    return {
      legs,
      polyline: points,
      distanceMeters: legs.reduce((sum, l) => sum + l.distanceMeters, 0),
      durationSeconds: legs.reduce((sum, l) => sum + l.durationSeconds, 0),
      trafficAware: false,
      source: "simulated",
    };
  }

  async computeRouteMatrix(origins: LatLng[], destinations: LatLng[]): Promise<RouteMatrix> {
    this.failNextIfScripted("computeRouteMatrix");
    const cells = origins.flatMap((origin, originIndex) =>
      destinations.map((destination, destinationIndex) => {
        const leg = this.leg(origin, destination);
        return { originIndex, destinationIndex, durationSeconds: leg.durationSeconds, distanceMeters: leg.distanceMeters };
      }),
    );
    return { cells, trafficAware: false, source: "simulated" };
  }

  private leg(from: LatLng, to: LatLng) {
    const distanceMeters = Math.round(haversineMeters(from, to) * this.roadFactor);
    return { distanceMeters, durationSeconds: Math.round(distanceMeters / this.metersPerSecond) };
  }

  private failNextIfScripted(operation: keyof NonNullable<FixtureOptions["failures"]>) {
    const next = this.failures[operation]?.shift();
    if (next) throw next;
  }
}
