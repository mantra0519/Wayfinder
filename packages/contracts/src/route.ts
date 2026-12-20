import { z } from "zod";
import { DataSource, LatLng } from "./geo.ts";

export const RouteLeg = z.object({
  distanceMeters: z.number().int().nonnegative(),
  durationSeconds: z.number().int().nonnegative(),
});
export type RouteLeg = z.infer<typeof RouteLeg>;

export const Route = z.object({
  legs: z.array(RouteLeg).min(1),
  polyline: z.array(LatLng).min(2),
  distanceMeters: z.number().int().nonnegative(),
  durationSeconds: z.number().int().nonnegative(),
  trafficAware: z.boolean(),
  source: DataSource,
});
export type Route = z.infer<typeof Route>;
