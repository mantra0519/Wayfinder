import { z } from "zod";

export const Strength = z.enum(["must", "prefer"]);
export type Strength = z.infer<typeof Strength>;

export const StopCategory = z.enum([
  "fuel",
  "ev_charging",
  "coffee",
  "pharmacy",
  "grocery",
  "restaurant",
  "parking",
  "other",
]);
export type StopCategory = z.infer<typeof StopCategory>;

export const PlaceQuery = z.strictObject({
  text: z.string().trim().min(1).max(200),
  category: StopCategory.optional(),
});
export type PlaceQuery = z.infer<typeof PlaceQuery>;

export const RequestedStop = z.strictObject({
  query: PlaceQuery,
  attributes: z
    .array(
      z.object({
        name: z.enum(["accessible_parking", "wheelchair_entrance", "quiet", "open_now", "fuel_type"]),
        value: z.string().max(40).optional(),
        strength: Strength,
      }),
    )
    .max(6)
    .default([]),
  visitMinutes: z.number().int().min(0).max(240).optional(),
});
export type RequestedStop = z.infer<typeof RequestedStop>;

export const TripConstraint = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("arrive_by"), at: z.iso.datetime({ offset: true }), strength: Strength }),
  z.object({ kind: z.literal("keep_stop_order"), strength: Strength }),
  z.object({ kind: z.literal("max_detour_minutes"), minutes: z.number().int().min(0).max(240), strength: Strength }),
  z.object({ kind: z.literal("avoid"), feature: z.enum(["tolls", "highways", "ferries"]), strength: Strength }),
  z.object({ kind: z.literal("optimize_for"), objective: z.enum(["fastest", "fewest_stops", "shortest", "accessible"]), strength: z.literal("prefer") }),
]);
export type TripConstraint = z.infer<typeof TripConstraint>;

export const Clarification = z.object({
  field: z.enum(["destination", "stop", "deadline", "origin", "other"]),
  question: z.string().min(1).max(300),
});
export type Clarification = z.infer<typeof Clarification>;

export const TripIntent = z.strictObject({
  destination: PlaceQuery,
  stops: z.array(RequestedStop).max(5).default([]),
  constraints: z.array(TripConstraint).max(10).default([]),
  clarifications: z.array(Clarification).max(3).default([]),
});
export type TripIntent = z.infer<typeof TripIntent>;
