import { z } from "zod";

export const LatLng = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type LatLng = z.infer<typeof LatLng>;

export const DataSource = z.enum(["provider", "user", "device", "simulated"]);
export type DataSource = z.infer<typeof DataSource>;
