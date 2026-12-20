import type { LatLng } from "@wayfinder/contracts";
import { distanceToPolylineMeters } from "./geometry.ts";

export interface PositionFix {
  position: LatLng;
  accuracyMeters: number;
}

export interface OffRoutePolicy {
  toleranceMeters: number;
  consecutiveFixes: number;
  maxUsableAccuracyMeters: number;
}

export const DEFAULT_OFF_ROUTE_POLICY: OffRoutePolicy = {
  toleranceMeters: 40,
  consecutiveFixes: 3,
  maxUsableAccuracyMeters: 50,
};

export type OffRouteVerdict =
  | { status: "on_route"; distanceMeters: number }
  | { status: "drifting"; distanceMeters: number; strikes: number }
  | { status: "off_route"; distanceMeters: number }
  | { status: "ignored_low_accuracy"; accuracyMeters: number };

export class OffRouteDetector {
  private strikes = 0;

  constructor(
    private readonly polyline: readonly LatLng[],
    private readonly policy: OffRoutePolicy = DEFAULT_OFF_ROUTE_POLICY,
  ) {}

  observe(fix: PositionFix): OffRouteVerdict {
    if (fix.accuracyMeters > this.policy.maxUsableAccuracyMeters) {
      return { status: "ignored_low_accuracy", accuracyMeters: fix.accuracyMeters };
    }
    const distanceMeters = distanceToPolylineMeters(fix.position, this.polyline);
    const allowance = this.policy.toleranceMeters + fix.accuracyMeters;
    if (distanceMeters <= allowance) {
      this.strikes = 0;
      return { status: "on_route", distanceMeters };
    }
    this.strikes += 1;
    if (this.strikes >= this.policy.consecutiveFixes) {
      this.strikes = 0;
      return { status: "off_route", distanceMeters };
    }
    return { status: "drifting", distanceMeters, strikes: this.strikes };
  }
}
