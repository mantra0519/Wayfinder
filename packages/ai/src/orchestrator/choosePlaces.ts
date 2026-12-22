import type { Place, PlaceOption, PlaceSummary, RequestedStop } from "@wayfinder/contracts";

const STOP_WORDS = new Set(["the", "a", "an", "to", "at", "near", "some", "any", "my", "station", "shop", "store"]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

export type DestinationChoice =
  | { kind: "chosen"; place: Place }
  | { kind: "ask"; options: Place[] }
  | { kind: "not_found" };

/**
 * Decides in code whether the destination is clear. A place whose name contains every word the
 * user said is a strong match. One strong match is chosen; several are offered as options; with
 * none, the provider's first result is used unless the model already said the request is
 * ambiguous. A place the user picked earlier (by id) always wins.
 */
export function chooseDestination(
  query: string,
  candidates: Place[],
  options: { modelSaysAmbiguous: boolean; chosenPlaceId?: string },
): DestinationChoice {
  if (options.chosenPlaceId) {
    const picked = candidates.find((p) => p.providerPlaceId === options.chosenPlaceId);
    return picked ? { kind: "chosen", place: picked } : { kind: "ask", options: candidates.slice(0, 3) };
  }
  if (candidates.length === 0) return { kind: "not_found" };
  const wanted = words(query);
  const strong = candidates.filter((p) => {
    const name = words(p.name);
    return wanted.length > 0 && wanted.every((w) => name.includes(w));
  });
  if (strong.length === 1) return { kind: "chosen", place: strong[0]! };
  if (strong.length > 1) return { kind: "ask", options: strong.slice(0, 3) };
  if (options.modelSaysAmbiguous && candidates.length > 1) return { kind: "ask", options: candidates.slice(0, 3) };
  return { kind: "chosen", place: candidates[0]! };
}

type Attribute = RequestedStop["attributes"][number];

/** Attributes the place data can confirm. Others (quiet, fuel type) are reported as unchecked. */
const CHECKABLE: Partial<Record<Attribute["name"], (p: Place) => boolean | null>> = {
  accessible_parking: (p) => p.accessibleParking,
  wheelchair_entrance: (p) => p.wheelchairEntrance,
  open_now: (p) => p.openNow,
};

export interface StopCandidates {
  candidates: Place[];
  /** Must attributes the data cannot confirm, so the user is told rather than misled. */
  unchecked: string[];
}

/**
 * Keeps only places that confirm every must attribute (unknown counts as not confirmed), then puts
 * places that meet more prefer attributes first. The provider's order breaks ties.
 */
export function filterStopCandidates(stop: RequestedStop, places: Place[]): StopCandidates {
  const unchecked: string[] = [];
  let kept = places;
  for (const attribute of stop.attributes) {
    const check = CHECKABLE[attribute.name];
    if (!check) {
      unchecked.push(attribute.name);
      continue;
    }
    if (attribute.strength === "must") kept = kept.filter((p) => check(p) === true);
  }
  const preferred = stop.attributes.filter((a) => a.strength === "prefer" && CHECKABLE[a.name]);
  const score = (p: Place) => preferred.filter((a) => CHECKABLE[a.name]!(p) === true).length;
  // The route step later picks the candidate with the least detour, so a preferred attribute only
  // counts if the weaker matches are left out here. If no place has it, every place stays.
  const scored = kept.map((place, index) => ({ place, index, score: score(place) }));
  const best = Math.max(0, ...scored.map((r) => r.score));
  const ranked = scored
    .filter((r) => r.score === best)
    .sort((a, b) => a.index - b.index)
    .map((r) => r.place);
  return { candidates: ranked, unchecked: [...new Set(unchecked)] };
}

export function toSummary(place: Place): PlaceSummary {
  return {
    providerPlaceId: place.providerPlaceId,
    name: place.name,
    ...(place.address ? { address: place.address } : {}),
    location: place.location,
    accessibleParking: place.accessibleParking,
    wheelchairEntrance: place.wheelchairEntrance,
    openNow: place.openNow,
    source: place.source,
  };
}

export function toOption(place: Place): PlaceOption {
  return { providerPlaceId: place.providerPlaceId, name: place.name, ...(place.address ? { address: place.address } : {}) };
}
