import { z } from "zod";
import { DataSource, LatLng } from "./geo.ts";

export const Place = z.object({
  providerPlaceId: z.string().min(1).max(300),
  name: z.string().min(1).max(200),
  address: z.string().max(400).optional(),
  location: LatLng,
  categories: z.array(z.string().max(60)).max(20).default([]),
  accessibleParking: z.boolean().nullable().default(null),
  wheelchairEntrance: z.boolean().nullable().default(null),
  openNow: z.boolean().nullable().default(null),
  description: z.string().max(2000).optional(),
  source: DataSource,
});
export type Place = z.infer<typeof Place>;
