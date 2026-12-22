import type {
  ClarificationRequest,
  ConflictOption,
  DataSource,
  Disruption,
  LatLng,
  Place,
  PlanOutcome,
  Preference,
  PlanProposal,
  RelaxationChoice,
  Route,
  TripIntent,
} from "@wayfinder/contracts";
import {
  applyDisruptions,
  arrivalRange,
  constraintsFromIntent,
  legKey,
  explainResult,
  timeFormatter,
  haversineMeters,
  solve,
  type PlanProblem,
  type RelaxationChange,
} from "@wayfinder/domain";
import type { DisruptionFeed, MapsProvider, RouteMatrix } from "@wayfinder/maps";
import { DependencyError } from "@wayfinder/resilience";
import { localIsoWithOffset } from "../intent/localTime.ts";
import { DEFAULT_ALLOW_LIST, disruptionTools, mapsTools, TOOL_NAMES, type StopDuration } from "../tools/mapsTools.ts";
import { ToolRegistry, type ToolRegistryOptions } from "../tools/registry.ts";
import { chooseDestination, filterStopCandidates, toOption, toSummary } from "./choosePlaces.ts";
import { applyPreferences } from "./preferences.ts";

export interface PlanTripContext {
  /** The device position. Comes from the browser, never from the model. */
  origin: LatLng;
  now: Date;
  timeZone: string;
  /** Preferences the user saved on purpose. Applied in code; the user's words in the request win. */
  preferences?: readonly Preference[];
  /** Answers to earlier questions, such as which mall. */
  choices?: { destinationPlaceId?: string };
  signal?: AbortSignal;
}

export interface PlanTripDeps {
  maps: MapsProvider;
  /** Reported road problems. Without one, no disruptions are checked (and none are claimed). */
  disruptions?: DisruptionFeed;
  registry?: Partial<Omit<ToolRegistryOptions, "allowList">>;
}

/** Questions no tool can answer, so they go back before any tool runs. */
const BLOCKING_FIELDS = new Set(["stop", "deadline", "other"]);
const MAX_CANDIDATES_PER_STOP = 3;
const MIN_SEARCH_RADIUS_M = 2_000;
const MAX_SEARCH_RADIUS_M = 50_000;

export const MAPS_UNAVAILABLE_MESSAGE =
  "The map service is not answering right now. Your request is kept: try again, or type an address.";

/**
 * Plan-then-execute. The steps are fixed from the typed intent before any tool runs: find the
 * destination, find each stop, get stop times, get a travel-time matrix, solve, draw the route.
 * Tool results fill in data (places, times) but never decide which tool runs next, so text inside
 * a place listing cannot steer the plan. No model is called here.
 */
export async function planTrip(request: TripIntent, ctx: PlanTripContext, deps: PlanTripDeps): Promise<PlanOutcome> {
  // Saved preferences shape this plan only. The outcome keeps the user's own request, so a
  // deleted preference stops applying on the next plan and is never written into a trip's intent.
  const { intent, used } = applyPreferences(request, ctx.preferences ?? []);
  const outcome = await planWithIntent(intent, ctx, deps, used);
  return outcome.kind === "fallback" ? { ...outcome, intent: outcome.intent ? request : null } : { ...outcome, intent: request };
}

async function planWithIntent(intent: TripIntent, ctx: PlanTripContext, deps: PlanTripDeps, used: string[]): Promise<PlanOutcome> {
  const registry = new ToolRegistry({ ...deps.registry, allowList: DEFAULT_ALLOW_LIST });
  registry.registerAll(mapsTools(deps.maps));
  if (deps.disruptions) registry.registerAll(disruptionTools(deps.disruptions));
  const trace = () => registry.trace.map((entry) => ({ ...entry }));
  const time = (d: Date) => localIsoWithOffset(d, ctx.timeZone);
  const spoken = timeFormatter(ctx.timeZone);
  const notes: string[] = [...used];

  const blocking = intent.clarifications.filter((c) => BLOCKING_FIELDS.has(c.field));
  if (blocking.length > 0) {
    return { kind: "clarify", intent, questions: blocking.map((q) => ({ ...q, options: [] })), trace: [] };
  }
  // The prompt marks a request that is not about a trip with destination "unknown". Searching the
  // map for the word "unknown" would only find a random place, so ask before any tool runs.
  if (intent.destination.text.trim().toLowerCase() === "unknown") {
    const question = intent.clarifications.find((c) => c.field === "destination")?.question ?? "Where would you like to go?";
    return { kind: "clarify", intent, questions: [{ field: "destination", question, options: [] }], trace: [] };
  }

  try {
    // Step 1: destination.
    const destinationQuery = intent.destination;
    const found = await registry.call<Place[]>(
      "resolve_places",
      TOOL_NAMES.geocodePlace,
      {
        text: destinationQuery.text,
        near: ctx.origin,
        ...(destinationQuery.category && destinationQuery.category !== "other" ? { category: destinationQuery.category } : {}),
      },
      ctx.signal,
    );
    const modelQuestion = intent.clarifications.find((c) => c.field === "destination");
    const choice = chooseDestination(destinationQuery.text, found, {
      modelSaysAmbiguous: Boolean(modelQuestion),
      ...(ctx.choices?.destinationPlaceId ? { chosenPlaceId: ctx.choices.destinationPlaceId } : {}),
    });
    if (choice.kind === "not_found") {
      return clarify(intent, trace(), [
        { field: "destination", question: `I could not find "${destinationQuery.text}". What is the name or address?`, options: [] },
      ]);
    }
    if (choice.kind === "ask") {
      return clarify(intent, trace(), [
        {
          field: "destination",
          question: modelQuestion?.question ?? `Which "${destinationQuery.text}" did you mean?`,
          options: choice.options.map(toOption),
        },
      ]);
    }
    const destination = choice.place;

    // Step 2: stops, searched around the middle of the trip, once more wider if nothing fits.
    const center = midpoint(ctx.origin, destination.location);
    const radius = clamp(Math.round(haversineMeters(ctx.origin, destination.location) * 0.75), MIN_SEARCH_RADIUS_M, MAX_SEARCH_RADIUS_M);
    const candidatesPerStop: Place[][] = [];
    const questions: ClarificationRequest[] = [];
    for (const stop of intent.stops) {
      const search = async (radiusMeters: number) =>
        filterStopCandidates(
          stop,
          await registry.call<Place[]>(
            "resolve_places",
            TOOL_NAMES.searchNearbyPlaces,
            {
              text: stop.query.text,
              near: center,
              radiusMeters,
              maxResults: 5,
              ...(stop.query.category && stop.query.category !== "other" ? { category: stop.query.category } : {}),
            },
            ctx.signal,
          ),
        );
      let result = await search(radius);
      const wider = Math.min(MAX_SEARCH_RADIUS_M, radius * 3);
      if (result.candidates.length === 0 && wider > radius) {
        result = await search(wider);
        notes.push(`Searched a wider area for ${stop.query.text}.`);
      }
      for (const name of result.unchecked) {
        notes.push(`Could not check "${name.replace(/_/g, " ")}" for ${stop.query.text}: the place data does not say.`);
      }
      if (result.candidates.length === 0) {
        const musts = stop.attributes.filter((a) => a.strength === "must").map((a) => a.name.replace(/_/g, " "));
        questions.push({
          field: "stop",
          question: `I could not find ${stop.query.text} near your route${musts.length ? ` that confirms ${musts.join(" and ")}` : ""}. Skip it, or name a place?`,
          options: [],
        });
      }
      candidatesPerStop.push(result.candidates.slice(0, MAX_CANDIDATES_PER_STOP));
    }
    if (questions.length > 0) return clarify(intent, trace(), questions.slice(0, 3));

    // Step 3: time at each stop.
    const visits: StopDuration[] = [];
    for (const stop of intent.stops) {
      visits.push(
        await registry.call<StopDuration>(
          "resolve_places",
          TOOL_NAMES.estimateStopDuration,
          {
            ...(stop.query.category ? { category: stop.query.category } : {}),
            ...(stop.visitMinutes !== undefined ? { requestedMinutes: stop.visitMinutes } : {}),
          },
          ctx.signal,
        ),
      );
    }
    if (visits.some((v) => v.source === "default")) {
      notes.push("Time at stops uses defaults (for example 5 min for fuel). Tell me if you need longer.");
    }

    // Step 4: travel times. If the matrix fails, recover by keeping the user's order and timing
    // that one route instead, so the user still gets a checked plan.
    const mapping = constraintsFromIntent(intent.constraints);
    const avoid = avoidFlags(mapping.notForSolver);
    const points = [ctx.origin, ...candidatesPerStop.flat().map((p) => p.location), destination.location];
    let matrix: RouteMatrix | null = null;
    try {
      matrix = await registry.call<RouteMatrix>("route", TOOL_NAMES.computeRouteMatrix, { points }, ctx.signal);
    } catch (error) {
      if (!(error instanceof DependencyError)) throw error;
      notes.push("Could not compare stop orders because the travel-time service failed, so the stops are in the order you gave.");
    }

    // Step 4b: reported disruptions near the trip, added to the travel times before solving so
    // the deadline check and the choice of stops already count them.
    let disruptions: Disruption[] = [];
    if (deps.disruptions) {
      try {
        disruptions = await registry.call<Disruption[]>(
          "route",
          TOOL_NAMES.getDisruptions,
          { points, at: ctx.now.toISOString(), radiusMeters: Math.min(50_000, Math.round(haversineMeters(ctx.origin, destination.location)) + 2_000) },
          ctx.signal,
        );
      } catch (error) {
        if (!(error instanceof DependencyError)) throw error;
        notes.push("Could not check for road disruptions, so none are counted in these times.");
      }
    }
    const effects = disruptions.map((d) => ({ id: d.id, location: d.location, radiusMeters: d.radiusMeters, delaySeconds: d.delayMinutes * 60 }));
    let hits = new Map<string, string[]>();
    /** For each solver node (start, stops, destination), its index in the points the delays were computed on. */
    let nodePoints: number[];

    let chosen: Place[];
    let durations: (number | null)[][];
    let route: Route | null = null;
    const constraints = { ...mapping.constraints };
    if (matrix) {
      const raw = matrixLookup(matrix);
      const delayed = applyDisruptions(points.map((_, from) => points.map((_, to) => (from === to ? 0 : raw(from, to)))), points, effects);
      hits = delayed.hits;
      const lookup = (from: number, to: number) => delayed.durations[from]?.[to] ?? null;
      const destinationIndex = points.length - 1;
      let offset = 1;
      const chosenIndexes = candidatesPerStop.map((candidates) => {
        const indexes = candidates.map((_, i) => offset + i);
        offset += candidates.length;
        return cheapestDetour(indexes, lookup, destinationIndex);
      });
      chosen = chosenIndexes.map((pointIndex) => placeAt(candidatesPerStop, pointIndex - 1));
      const nodes = [0, ...chosenIndexes, destinationIndex];
      nodePoints = nodes;
      durations = nodes.map((from) => nodes.map((to) => (from === to ? 0 : lookup(from, to))));
    } else {
      chosen = candidatesPerStop.map((candidates) => candidates[0]!);
      route = await registry.call<Route>(
        "route",
        TOOL_NAMES.computeRoute,
        { origin: ctx.origin, destination: destination.location, intermediates: chosen.map((p) => p.location), avoid },
        ctx.signal,
      );
      const size = chosen.length + 2;
      durations = Array.from({ length: size }, (_, from) =>
        Array.from({ length: size }, (_, to) => (from === to ? 0 : to === from + 1 ? (route!.legs[from]?.durationSeconds ?? null) : null)),
      );
      const delayed = applyDisruptions(durations, [ctx.origin, ...chosen.map((p) => p.location), destination.location], effects);
      durations = delayed.durations;
      hits = delayed.hits;
      nodePoints = durations.map((_, i) => i);
      constraints.keepStopOrder = "must";
      if (constraints.maxDetourSeconds) notes.push("The detour limit could not be checked without the travel-time service.");
    }

    // Step 5: solve in code.
    const problem: PlanProblem = {
      stops: chosen.map((place, i) => ({ id: `stop-${i}`, label: shortName(place), visitSeconds: visits[i]!.seconds, required: true })),
      durations,
      departAt: ctx.now,
      constraints,
    };
    const result = solve(problem);
    const explanation = explainResult(problem, result, { timeZone: ctx.timeZone });
    if (result.status === "infeasible") {
      const counted = disruptions.filter((d) => [...hits.values()].some((ids) => ids.includes(d.id)));
      return {
        kind: "conflict",
        intent,
        explanation: [...explanation, ...counted.map((d) => `These times include: ${disruptionNote(d, spoken)}`)],
        options: result.relaxations.map((r) => ({
          changes: r.changes.map((c) => toChoice(c, time)),
          arriveAt: time(r.plan.arriveAt),
        })) satisfies ConflictOption[],
        trace: trace(),
      };
    }
    const plan = result.plan;

    // Step 6: the route for the map, in the solved order.
    if (!route) {
      const ordered = plan.stopOrder.map((id) => chosen[stopIndex(id)]!.location);
      try {
        route = await registry.call<Route>(
          "route",
          TOOL_NAMES.computeRoute,
          { origin: ctx.origin, destination: destination.location, intermediates: ordered, avoid },
          ctx.signal,
        );
      } catch (error) {
        if (!(error instanceof DependencyError)) throw error;
        notes.push("The plan is checked, but the map line could not be drawn. Try again to see the route.");
      }
    }

    // Which disruptions are on the legs actually driven, and how much they add.
    const visitNodes = [0, ...plan.stopOrder.map((id) => stopIndex(id) + 1), chosen.length + 1];
    let reportedDelaySeconds = 0;
    const onRoute = new Set<string>();
    for (let i = 0; i < visitNodes.length - 1; i++) {
      for (const id of hits.get(legKey(nodePoints[visitNodes[i]!]!, nodePoints[visitNodes[i + 1]!]!)) ?? []) {
        onRoute.add(id);
        reportedDelaySeconds += effects.find((e) => e.id === id)!.delaySeconds;
      }
    }
    const used = disruptions.filter((d) => onRoute.has(d.id));
    for (const d of used) notes.push(disruptionNote(d, spoken));
    const range = arrivalRange(ctx.now, { driveSeconds: plan.driveSeconds, visitSeconds: plan.totalSeconds - plan.driveSeconds, reportedDelaySeconds });
    const planDeadline = constraints.deadline;
    // Compared by the minute, as shown: "as late as 4:03, after your 4:03 deadline" would make no sense.
    const minute = (d: Date) => Math.floor(d.getTime() / 60_000);
    if (planDeadline && minute(range.latest) > minute(planDeadline.at) && range.earliest <= planDeadline.at) {
      notes.push(`You could arrive as late as ${spoken(range.latest)} if the roads are slower than expected, after your ${spoken(planDeadline.at)} deadline.`);
    }

    const sources: DataSource[] = [destination.source, ...chosen.map((p) => p.source), ...used.map((d) => d.source)];
    if (matrix) sources.push(matrix.source === "simulated" ? "simulated" : "provider");
    if (route) sources.push(route.source);
    const deadline = constraints.deadline;
    const proposal: PlanProposal = {
      status: "pending",
      departAt: time(ctx.now),
      arriveAt: time(plan.arriveAt),
      destination: toSummary(destination),
      stops: plan.stops.map((s) => {
        const index = stopIndex(s.stopId);
        return {
          requestIndex: index,
          place: toSummary(chosen[index]!),
          arriveAt: time(s.arriveAt),
          leaveAt: time(s.leaveAt),
          visitMinutesSource: visits[index]!.source,
        };
      }),
      deadline: deadline
        ? { at: time(deadline.at), strength: deadline.strength, met: !plan.softViolations.some((v) => v.kind === "deadline") }
        : null,
      route,
      explanation,
      notes,
      disruptions: used.map((d) => ({ id: d.id, kind: d.kind, title: d.title, delayMinutes: d.delayMinutes, reportedAt: d.reportedAt, source: d.source })),
      arrivalRange: { earliest: time(range.earliest), latest: time(range.latest), method: "fixed_assumptions" },
      dataSource: sources.includes("simulated") ? "simulated" : "provider",
    };
    return { kind: "proposal", intent, proposal, trace: trace() };
  } catch (error) {
    if (error instanceof DependencyError) {
      return { kind: "fallback", reason: "maps_unavailable", message: MAPS_UNAVAILABLE_MESSAGE, userText: null, intent, trace: trace() };
    }
    throw error;
  }
}

function clarify(intent: TripIntent, trace: PlanOutcome["trace"], questions: ClarificationRequest[]): PlanOutcome {
  return { kind: "clarify", intent, questions, trace };
}

function toChoice(change: RelaxationChange, time: (d: Date) => string): RelaxationChoice {
  switch (change.kind) {
    case "drop_stop":
      return { kind: "drop_stop", requestIndex: stopIndex(change.stopId), label: change.label };
    case "extend_deadline":
      return { kind: "extend_deadline", to: time(change.to) };
    case "allow_reorder":
      return { kind: "allow_reorder" };
    case "raise_detour_cap":
      return { kind: "raise_detour_cap", toMinutes: Math.ceil(change.toSeconds / 60) };
  }
}

/** One line for the user: what, how much later, and where the report comes from. */
function disruptionNote(d: Disruption, time: (date: Date) => string): string {
  const from = d.source === "simulated" ? "simulated report" : "reported";
  return `${d.title}: about ${d.delayMinutes} min added (${from}, ${time(new Date(d.reportedAt))}).`;
}

function stopIndex(id: string): number {
  return Number(id.slice("stop-".length));
}

/** "North Fuel Stop (test)" stays as is; long provider names are cut for the explanation. */
function shortName(place: Place): string {
  return place.name.length > 60 ? `${place.name.slice(0, 57)}...` : place.name;
}

function avoidFlags(list: TripIntent["constraints"]) {
  const avoid = { tolls: false, highways: false, ferries: false };
  for (const c of list) if (c.kind === "avoid") avoid[c.feature] = true;
  return avoid;
}

function matrixLookup(matrix: RouteMatrix): (from: number, to: number) => number | null {
  const cells = new Map(matrix.cells.map((c) => [`${c.originIndex},${c.destinationIndex}`, c.durationSeconds]));
  return (from, to) => cells.get(`${from},${to}`) ?? null;
}

/** For one stop, the candidate that adds the least driving between start and destination. */
function cheapestDetour(indexes: number[], lookup: (from: number, to: number) => number | null, destination: number): number {
  let best = indexes[0]!;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const index of indexes) {
    const there = lookup(0, index);
    const onward = lookup(index, destination);
    if (there === null || onward === null) continue;
    if (there + onward < bestCost) {
      best = index;
      bestCost = there + onward;
    }
  }
  return best;
}

function placeAt(groups: Place[][], flatIndex: number): Place {
  return groups.flat()[flatIndex]!;
}

function midpoint(a: LatLng, b: LatLng): LatLng {
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
