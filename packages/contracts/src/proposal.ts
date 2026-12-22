import { z } from "zod";
import { ProposalDisruption } from "./disruption.ts";
import { DataSource, LatLng } from "./geo.ts";
import { Clarification, Strength, TripIntent } from "./intent.ts";
import { Route } from "./route.ts";

const IsoTime = z.iso.datetime({ offset: true });

/** What the user sees of a place. The provider's free-text description is left out on purpose. */
export const PlaceSummary = z.object({
  providerPlaceId: z.string().min(1).max(300),
  name: z.string().min(1).max(200),
  address: z.string().max(400).optional(),
  location: LatLng,
  accessibleParking: z.boolean().nullable(),
  wheelchairEntrance: z.boolean().nullable(),
  openNow: z.boolean().nullable(),
  source: DataSource,
});
export type PlaceSummary = z.infer<typeof PlaceSummary>;

export const ProposedStop = z.object({
  /** Index into the intent's stops, so the user's words and the chosen place stay linked. */
  requestIndex: z.number().int().min(0),
  place: PlaceSummary,
  arriveAt: IsoTime,
  leaveAt: IsoTime,
  visitMinutesSource: z.enum(["user", "default"]),
});
export type ProposedStop = z.infer<typeof ProposedStop>;

/** A plan waiting for the user's yes. Nothing is saved until the user confirms it. */
export const PlanProposal = z.object({
  status: z.literal("pending"),
  departAt: IsoTime,
  arriveAt: IsoTime,
  destination: PlaceSummary,
  stops: z.array(ProposedStop),
  deadline: z.object({ at: IsoTime, strength: Strength, met: z.boolean() }).nullable(),
  /** The driving route for the map, or null if the route call failed after the plan was made. */
  route: Route.nullable(),
  explanation: z.array(z.string()),
  notes: z.array(z.string()),
  /** Reported disruptions on the planned route, already counted in the times above. */
  disruptions: z.array(ProposalDisruption).max(10).default([]),
  /** A rough range around arriveAt from fixed assumptions, not learned data (labelled as an estimate). */
  arrivalRange: z.object({ earliest: IsoTime, latest: IsoTime, method: z.literal("fixed_assumptions") }).nullable().default(null),
  dataSource: DataSource,
});
export type PlanProposal = z.infer<typeof PlanProposal>;

export const PlaceOption = PlaceSummary.pick({ providerPlaceId: true, name: true, address: true });
export type PlaceOption = z.infer<typeof PlaceOption>;

export const ClarificationRequest = Clarification.extend({
  options: z.array(PlaceOption).max(3).default([]),
});
export type ClarificationRequest = z.infer<typeof ClarificationRequest>;

export const RelaxationChoice = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("drop_stop"), requestIndex: z.number().int().min(0), label: z.string() }),
  z.object({ kind: z.literal("extend_deadline"), to: IsoTime }),
  z.object({ kind: z.literal("allow_reorder") }),
  z.object({ kind: z.literal("raise_detour_cap"), toMinutes: z.number().int().min(0).max(240) }),
]);
export type RelaxationChoice = z.infer<typeof RelaxationChoice>;

export const ConflictOption = z.object({
  changes: z.array(RelaxationChoice).min(1),
  arriveAt: IsoTime,
});
export type ConflictOption = z.infer<typeof ConflictOption>;

export const ToolTraceEntry = z.object({
  step: z.enum(["resolve_places", "route"]),
  tool: z.string(),
  status: z.enum(["ok", "failed", "rejected"]),
  attempts: z.number().int().min(0),
  latencyMs: z.number().min(0),
  error: z.string().optional(),
});
export type ToolTraceEntry = z.infer<typeof ToolTraceEntry>;

export const FallbackReason = z.enum([
  "invalid_output",
  "timeout",
  "model_unavailable",
  "budget_exceeded",
  "maps_unavailable",
]);
export type FallbackReason = z.infer<typeof FallbackReason>;

/** Every way a planning turn can end. Each one keeps what the user asked for. */
export const PlanOutcome = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("proposal"), intent: TripIntent, proposal: PlanProposal, trace: z.array(ToolTraceEntry) }),
  z.object({ kind: z.literal("clarify"), intent: TripIntent, questions: z.array(ClarificationRequest).min(1).max(3), trace: z.array(ToolTraceEntry) }),
  z.object({
    kind: z.literal("conflict"),
    intent: TripIntent,
    explanation: z.array(z.string()),
    options: z.array(ConflictOption),
    trace: z.array(ToolTraceEntry),
  }),
  z.object({
    kind: z.literal("fallback"),
    reason: FallbackReason,
    message: z.string(),
    userText: z.string().nullable(),
    intent: TripIntent.nullable(),
    trace: z.array(ToolTraceEntry),
  }),
]);
export type PlanOutcome = z.infer<typeof PlanOutcome>;
