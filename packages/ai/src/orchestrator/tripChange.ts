import { TripIntent, type PlanProposal, type TripChange } from "@wayfinder/contracts";

export class TripChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TripChangeError";
  }
}

/**
 * The request for the rest of a trip, after a change on the way. Pure code, no model call: stops
 * already visited are taken out, the change is applied, and every constraint is kept, so a
 * deadline the user set still holds for the new plan. `proposal` is the plan the trip was saved
 * from; its stops are in visiting order and point back to the request through `requestIndex`.
 */
export function remainingIntent(intent: TripIntent, proposal: PlanProposal, visitedStops: number, change: TripChange): TripIntent {
  if (visitedStops > proposal.stops.length) throw new TripChangeError("More stops visited than the trip has.");
  const byPosition = proposal.stops.map((s) => s.requestIndex); // position 1 is index 0
  const remove = new Set(byPosition.slice(0, visitedStops));

  if (change.kind === "drop_stop") {
    if (change.position > byPosition.length) throw new TripChangeError("The trip has no stop at that position.");
    if (change.position <= visitedStops) throw new TripChangeError("That stop is already behind you.");
    remove.add(byPosition[change.position - 1]!);
  }

  const next: TripIntent = structuredClone(intent);
  next.stops = intent.stops.filter((_, index) => !remove.has(index));
  if (change.kind === "add_stop") next.stops.push(change.stop);
  next.clarifications = [];
  // The intent contract allows at most 5 stops; parse again so a change can never exceed it.
  const parsed = TripIntent.safeParse(next);
  if (!parsed.success) throw new TripChangeError("A trip can have at most 5 stops.");
  return parsed.data;
}
