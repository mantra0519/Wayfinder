import { TripIntent, type StopCategory, type Strength } from "@wayfinder/contracts";
import { nextTime } from "./time.ts";

export const STOP_KINDS: { category: StopCategory; label: string; text: string }[] = [
  { category: "fuel", label: "Fuel", text: "gas station" },
  { category: "coffee", label: "Coffee", text: "coffee" },
  { category: "pharmacy", label: "Pharmacy", text: "pharmacy" },
  { category: "grocery", label: "Groceries", text: "grocery store" },
  { category: "restaurant", label: "Food", text: "restaurant" },
  { category: "ev_charging", label: "EV charging", text: "EV charging station" },
];

export interface ManualTrip {
  destination: string;
  stops: StopCategory[];
  arriveBy: string;
  strength: Strength;
}

export function stopFor(category: StopCategory) {
  const kind = STOP_KINDS.find((k) => k.category === category)!;
  return { query: { text: kind.text, category }, attributes: [] };
}

/** The manual form gives the same typed request the model would, so planning is identical. */
export function manualIntent(form: ManualTrip, timeZone: string, now: Date): TripIntent {
  return TripIntent.parse({
    destination: { text: form.destination },
    stops: form.stops.map(stopFor),
    constraints: form.arriveBy ? [{ kind: "arrive_by", at: nextTime(form.arriveBy, timeZone, now), strength: form.strength }] : [],
  });
}
