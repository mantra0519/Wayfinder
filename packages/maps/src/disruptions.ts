import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Disruption, LatLng } from "@wayfinder/contracts";
import { haversineMeters } from "@wayfinder/domain";
import { z } from "zod";

/** Where reported road problems come from. Read-only, like every maps port. */
export interface DisruptionFeed {
  readonly name: string;
  /** Disruptions active at `at` within `radiusMeters` of any of the points. */
  disruptionsNear(points: LatLng[], at: Date, radiusMeters: number, signal?: AbortSignal): Promise<Disruption[]>;
}

const FixtureEntry = z.strictObject({
  id: z.string(),
  kind: Disruption.shape.kind,
  title: z.string(),
  location: LatLng,
  radiusMeters: z.number().int(),
  delayMinutes: z.number().int(),
  /** Reported this long before the time asked about, and active for two hours after it. */
  reportedMinutesAgo: z.number().int().min(0).max(120),
});
const FixtureFile = z.object({ label: z.string().min(1), disruptions: z.array(FixtureEntry) });

/**
 * A made-up disruption feed for the demo, tests and evals. Google Maps Platform has no public
 * incidents API for this, so the closure scenario uses simulated reports, each one labelled
 * "simulated" all the way to the screen. Times are relative to the request, so the demo works on
 * any day.
 */
export class FixtureDisruptionFeed implements DisruptionFeed {
  readonly name = "fixture";
  private readonly entries: z.infer<typeof FixtureEntry>[];

  constructor(filePath: string = SYNTHETIC_DISRUPTIONS_PATH) {
    this.entries = FixtureFile.parse(JSON.parse(readFileSync(filePath, "utf8"))).disruptions;
  }

  async disruptionsNear(points: LatLng[], at: Date, radiusMeters: number): Promise<Disruption[]> {
    return this.entries
      .filter((e) => points.some((p) => haversineMeters(p, e.location) <= radiusMeters + e.radiusMeters))
      .map((e) =>
        Disruption.parse({
          id: e.id,
          kind: e.kind,
          title: e.title,
          location: e.location,
          radiusMeters: e.radiusMeters,
          delayMinutes: e.delayMinutes,
          reportedAt: new Date(at.getTime() - e.reportedMinutesAgo * 60_000).toISOString(),
          validUntil: new Date(at.getTime() + 2 * 60 * 60_000).toISOString(),
          source: "simulated",
        }),
      );
  }
}

export const SYNTHETIC_DISRUPTIONS_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/synthetic-disruptions.json",
);
