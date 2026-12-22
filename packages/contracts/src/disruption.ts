import { z } from "zod";
import { DataSource, LatLng } from "./geo.ts";

const IsoTime = z.iso.datetime({ offset: true });

/** A reported problem on the roads, from a disruption feed. Every one carries its source. */
export const Disruption = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(["closure", "collision", "roadwork", "congestion"]),
  title: z.string().min(1).max(200),
  location: LatLng,
  radiusMeters: z.number().int().min(50).max(5_000),
  delayMinutes: z.number().int().min(1).max(120),
  reportedAt: IsoTime,
  validUntil: IsoTime,
  source: DataSource,
});
export type Disruption = z.infer<typeof Disruption>;

/** What a proposal shows about a disruption on its route. */
export const ProposalDisruption = Disruption.pick({ id: true, kind: true, title: true, delayMinutes: true, reportedAt: true, source: true });
export type ProposalDisruption = z.infer<typeof ProposalDisruption>;
