import { z } from "zod";

const LatLngWire = z.object({ latitude: z.number(), longitude: z.number() });

export const PlacesSearchTextResponse = z.object({
  places: z
    .array(
      z.object({
        id: z.string(),
        displayName: z.object({ text: z.string() }).optional(),
        formattedAddress: z.string().optional(),
        location: LatLngWire,
        types: z.array(z.string()).optional(),
        accessibilityOptions: z
          .object({
            wheelchairAccessibleParking: z.boolean().optional(),
            wheelchairAccessibleEntrance: z.boolean().optional(),
          })
          .optional(),
        currentOpeningHours: z.object({ openNow: z.boolean().optional() }).optional(),
        editorialSummary: z.object({ text: z.string() }).optional(),
      }),
    )
    .default([]),
});

export const ComputeRoutesResponse = z.object({
  routes: z
    .array(
      z.object({
        duration: z.string(),
        distanceMeters: z.number().int().nonnegative().default(0),
        polyline: z.object({ encodedPolyline: z.string() }),
        legs: z
          .array(z.object({ duration: z.string(), distanceMeters: z.number().int().nonnegative().default(0) }))
          .default([]),
      }),
    )
    .default([]),
});

export const RouteMatrixResponse = z.array(
  z.object({
    originIndex: z.number().int().nonnegative().default(0),
    destinationIndex: z.number().int().nonnegative().default(0),
    duration: z.string().optional(),
    distanceMeters: z.number().int().nonnegative().optional(),
    condition: z.string().optional(),
    status: z.object({ code: z.number().optional(), message: z.string().optional() }).optional(),
  }),
);

export function parseDurationSeconds(value: string): number {
  const match = /^(\d+(?:\.\d+)?)s$/.exec(value);
  if (!match) throw new Error(`Unexpected duration format: ${value}`);
  return Math.round(Number(match[1]));
}
