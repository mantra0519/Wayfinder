import type { LatLng } from "@wayfinder/contracts";
import { distanceToSegmentMeters } from "./geometry.ts";

/** What the planner needs to know about one reported disruption. */
export interface DisruptionEffect {
  id: string;
  location: LatLng;
  radiusMeters: number;
  delaySeconds: number;
}

export interface DelayedMatrix {
  durations: (number | null)[][];
  /** For each "from>to" leg that was slowed, the disruptions on it. */
  hits: Map<string, string[]>;
}

export const legKey = (from: number, to: number) => `${from}>${to}`;

/**
 * Adds reported delays to a travel-time matrix before the solver sees it, so the deadline check
 * and the choice of stops already account for them. A leg counts as affected when the straight
 * line between its ends passes within the disruption's radius. That is an approximation (the real
 * road may curve around it); it errs on the side of warning the user.
 */
export function applyDisruptions(durations: (number | null)[][], points: readonly LatLng[], effects: readonly DisruptionEffect[]): DelayedMatrix {
  const hits = new Map<string, string[]>();
  const delayed = durations.map((row, from) =>
    row.map((seconds, to) => {
      if (seconds === null || from === to) return seconds;
      const on = effects.filter((e) => distanceToSegmentMeters(e.location, points[from]!, points[to]!) <= e.radiusMeters);
      if (on.length === 0) return seconds;
      hits.set(legKey(from, to), on.map((e) => e.id));
      return seconds + on.reduce((sum, e) => sum + e.delaySeconds, 0);
    }),
  );
  return { durations: delayed, hits };
}

export interface ArrivalRange {
  earliest: Date;
  latest: Date;
}

/**
 * A rough arrival range around the planned arrival, from fixed assumptions rather than learned
 * data (there is no history to learn from here): driving can run 10% faster or 25% slower, stops
 * up to 20% longer, and a reported delay between half and one and a half times its estimate.
 * The planned arrival is the middle estimate. Shown as a range, labelled as an estimate.
 */
export function arrivalRange(
  departAt: Date,
  parts: { driveSeconds: number; visitSeconds: number; reportedDelaySeconds: number },
): ArrivalRange {
  const free = Math.max(0, parts.driveSeconds - parts.reportedDelaySeconds);
  const earliest = free * 0.9 + parts.visitSeconds + parts.reportedDelaySeconds * 0.5;
  const latest = free * 1.25 + parts.visitSeconds * 1.2 + parts.reportedDelaySeconds * 1.5;
  return { earliest: new Date(departAt.getTime() + earliest * 1000), latest: new Date(departAt.getTime() + latest * 1000) };
}
