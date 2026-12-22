import { z } from "zod";
import { LatLng } from "./geo.ts";
import { RequestedStop, TripIntent } from "./intent.ts";
import { RelaxationChoice } from "./proposal.ts";

/** An IANA zone name the runtime knows, such as America/St_Johns. */
export const TimeZone = z
  .string()
  .min(1)
  .max(64)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, "unknown time zone");

export const CreateSessionRequest = z.strictObject({
  displayName: z.string().trim().min(1).max(80),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequest>;

/** A new request in the user's own words. Origin comes from the device, never from the model. */
export const PlanRequest = z.strictObject({
  text: z.string().trim().min(1).max(500),
  origin: LatLng,
  timeZone: TimeZone,
});
export type PlanRequest = z.infer<typeof PlanRequest>;

/** A follow-up: the intent from the last answer plus the user's pick. No model call is made. */
export const ReplanRequest = z.strictObject({
  intent: TripIntent,
  origin: LatLng,
  timeZone: TimeZone,
  destinationPlaceId: z.string().min(1).max(300).optional(),
  option: RelaxationChoice.optional(),
});
export type ReplanRequest = z.infer<typeof ReplanRequest>;

/** A change to a saved trip while on the way. Positions are the trip's stop positions (1 = first stop). */
export const TripChange = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("add_stop"), stop: RequestedStop }),
  z.strictObject({ kind: z.literal("drop_stop"), position: z.number().int().min(1).max(5) }),
  /** Nothing to change, but plan again from here (running late, a missed turn). */
  z.strictObject({ kind: z.literal("from_here") }),
]);
export type TripChange = z.infer<typeof TripChange>;

export const TripReplanRequest = z.strictObject({
  /** The trip version the client is looking at. A stale one is refused, so no change is lost. */
  baseVersion: z.number().int().min(1),
  origin: LatLng,
  timeZone: TimeZone,
  /** How many stops of the saved trip are already done, in the saved order. */
  visitedStops: z.number().int().min(0).max(5).default(0),
  change: TripChange,
  option: RelaxationChoice.optional(),
});
export type TripReplanRequest = z.infer<typeof TripReplanRequest>;

export const ConfirmProposalRequest = z.strictObject({
  title: z.string().trim().min(1).max(120).optional(),
});
export type ConfirmProposalRequest = z.infer<typeof ConfirmProposalRequest>;

/** Same rule as the database column: 8 to 100 characters, letters, digits, dash and underscore. */
export const IdempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/, "Idempotency-Key must be 8 to 100 letters, digits, - or _");
