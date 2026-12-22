import type { LatLng } from "@wayfinder/contracts";
import { haversineMeters, OffRouteDetector, type PositionFix } from "@wayfinder/domain";
import { bearing, pathMeters, pointAt, progressMeters } from "./path.ts";

export const ARRIVAL_RADIUS_METERS = 60;

export interface DriveState {
  position: LatLng;
  heading: number;
  /** Meters along the planned line. */
  progress: number;
  remainingMeters: number;
  visitedStops: number;
  arrived: boolean;
  offRoute: boolean;
}

/**
 * Follows one planned route from position fixes, whether they come from the device or the simulated
 * drive. Off-route detection is the shared domain rule: three usable fixes in a row off the line.
 */
export class DriveTracker {
  private readonly detector: OffRouteDetector;
  private readonly total: number;
  private state: DriveState;

  constructor(
    private readonly path: readonly LatLng[],
    private readonly stops: readonly LatLng[],
    private readonly destination: LatLng,
  ) {
    this.detector = new OffRouteDetector(path);
    this.total = pathMeters(path);
    this.state = {
      position: path[0]!,
      heading: bearing(path[0]!, path[1] ?? path[0]!),
      progress: 0,
      remainingMeters: this.total,
      visitedStops: 0,
      arrived: false,
      offRoute: false,
    };
  }

  current(): DriveState {
    return this.state;
  }

  observe(fix: PositionFix): DriveState {
    const verdict = this.detector.observe(fix);
    if (verdict.status === "ignored_low_accuracy" || this.state.arrived) return this.state;
    const { position } = fix;
    const reach = ARRIVAL_RADIUS_METERS + fix.accuracyMeters;
    const nextStop = this.stops[this.state.visitedStops];
    const visitedStops = this.state.visitedStops + (nextStop && haversineMeters(position, nextStop) <= reach ? 1 : 0);
    const moved = haversineMeters(this.state.position, position) > 3;
    const progress = verdict.status === "on_route" ? progressMeters(this.path, position, this.state.progress) : this.state.progress;
    this.state = {
      position,
      heading: moved ? bearing(this.state.position, position) : this.state.heading,
      progress,
      remainingMeters: Math.max(0, this.total - progress),
      visitedStops,
      // The route can pass near the destination on its way to a stop, so every stop comes first.
      arrived: visitedStops === this.stops.length && haversineMeters(position, this.destination) <= reach,
      offRoute: verdict.status === "off_route" || (this.state.offRoute && verdict.status !== "on_route"),
    };
    return this.state;
  }
}

/** Made-up fixes along a route for the demo. A wrong turn leaves the line at a right angle. */
export class SimulatedDrive {
  private meters = 0;
  private strayed = 0;
  private wrongTurn: { from: LatLng; heading: number } | null = null;
  private readonly total: number;

  constructor(
    private readonly path: readonly LatLng[],
    private readonly metersPerFix: number,
  ) {
    this.total = pathMeters(path);
  }

  takeWrongTurn(): void {
    if (this.wrongTurn) return;
    const from = pointAt(this.path, this.meters);
    const ahead = pointAt(this.path, Math.min(this.total, this.meters + 50));
    this.wrongTurn = { from, heading: bearing(from, ahead) + 90 };
  }

  next(): PositionFix {
    if (this.wrongTurn) {
      // Strays for a short while, then waits there for the new route.
      this.strayed = Math.min(400, this.strayed + 80);
      return { position: offset(this.wrongTurn.from, this.wrongTurn.heading, this.strayed), accuracyMeters: 5 };
    }
    this.meters = Math.min(this.total, this.meters + this.metersPerFix);
    return { position: pointAt(this.path, this.meters), accuracyMeters: 5 };
  }
}

function offset(from: LatLng, heading: number, meters: number): LatLng {
  const rad = (heading * Math.PI) / 180;
  const perDegree = 111_320;
  return {
    lat: from.lat + (Math.cos(rad) * meters) / perDegree,
    lng: from.lng + (Math.sin(rad) * meters) / (perDegree * Math.cos((from.lat * Math.PI) / 180)),
  };
}
