import type { Preference, RequestedStop, TripConstraint, TripIntent } from "@wayfinder/contracts";

export interface AppliedPreferences {
  /** The intent the planner uses: the user's request plus the saved preferences it does not contradict. */
  intent: TripIntent;
  /** One plain sentence per preference that was used, for the proposal's notes. */
  used: string[];
}

/**
 * Merges saved preferences into a request, in code. What the user said in this request always
 * wins: a preference only fills a gap (no avoid rule for tolls, no detour cap, a stop without that
 * attribute). Avoid rules and the detour cap are added as "prefer", so a preference can never make
 * a trip impossible. An accessibility need is added as "must", because a stop without accessible
 * parking is no use to someone who needs it; deleting the preference removes it.
 */
export function applyPreferences(request: TripIntent, preferences: readonly Preference[]): AppliedPreferences {
  const intent: TripIntent = structuredClone(request);
  const used: string[] = [];
  const has = (test: (c: TripConstraint) => boolean) => intent.constraints.some(test);

  for (const preference of preferences) {
    switch (preference.key) {
      case "avoid_tolls":
      case "avoid_highways": {
        const feature = preference.key === "avoid_tolls" ? "tolls" : "highways";
        if (!preference.value || has((c) => c.kind === "avoid" && c.feature === feature)) break;
        if (intent.constraints.length >= 10) break;
        intent.constraints.push({ kind: "avoid", feature, strength: "prefer" });
        used.push(`Avoiding ${feature} where possible (your saved preference).`);
        break;
      }
      case "max_detour_minutes": {
        if (has((c) => c.kind === "max_detour_minutes") || intent.stops.length === 0) break;
        if (intent.constraints.length >= 10) break;
        intent.constraints.push({ kind: "max_detour_minutes", minutes: preference.value, strength: "prefer" });
        used.push(`Keeping each detour under ${preference.value} min where possible (your saved preference).`);
        break;
      }
      case "accessibility": {
        const wanted: RequestedStop["attributes"][number]["name"][] = [];
        if (preference.value.accessibleParking) wanted.push("accessible_parking");
        if (preference.value.wheelchairEntrance) wanted.push("wheelchair_entrance");
        let added = false;
        for (const stop of intent.stops) {
          for (const name of wanted) {
            if (stop.attributes.some((a) => a.name === name) || stop.attributes.length >= 6) continue;
            stop.attributes.push({ name, strength: "must" });
            added = true;
          }
        }
        if (added) {
          const words = wanted.map((n) => n.replace(/_/g, " ")).join(" and ");
          used.push(`Only stops with ${words} (your saved preference).`);
        }
        break;
      }
    }
  }
  return { intent, used };
}
