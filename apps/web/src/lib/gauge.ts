import type { PlanProposal } from "@wayfinder/contracts";

export interface GaugeModel {
  /** Everything is a fraction of the scale, 0 at the left end and 1 at the right. */
  arrival: number;
  range: { from: number; to: number } | null;
  deadline: number | null;
  ticks: { at: number; iso: string }[];
  risk: "none" | "tight" | "late";
}

// Compared by the minute, the way the times are shown.
const minuteOf = (t: number) => Math.floor(t / 60_000);

/** The arrival scale: where the estimate, its range and the deadline sit against each other. */
export function gaugeModel(p: Pick<PlanProposal, "arriveAt" | "arrivalRange" | "deadline">): GaugeModel {
  const arrive = Date.parse(p.arriveAt);
  const early = p.arrivalRange ? Date.parse(p.arrivalRange.earliest) : arrive;
  const late = p.arrivalRange ? Date.parse(p.arrivalRange.latest) : arrive;
  const deadline = p.deadline ? Date.parse(p.deadline.at) : null;
  const minute = 60_000;

  // A deadline hours away would squash the range into a dot, so the scale stops short of it.
  const reach = Math.max((late - early) * 4, 30 * minute);
  const deadlineShown = deadline !== null && Math.abs(deadline - arrive) <= reach ? deadline : null;
  const low = Math.min(early, deadlineShown ?? early) - 3 * minute;
  const high = Math.max(late, deadlineShown ?? late) + 3 * minute;
  const at = (t: number) => (t - low) / (high - low);

  const step = [1, 2, 5, 10, 15, 30, 60].find((m) => (high - low) / (m * minute) <= 7) ?? 120;
  const ticks: GaugeModel["ticks"] = [];
  for (let t = Math.ceil(low / (step * minute)) * step * minute; t <= high; t += step * minute) {
    // A label at the very edge would hang off the scale.
    if (at(t) >= 0.04 && at(t) <= 0.96) ticks.push({ at: at(t), iso: new Date(t).toISOString() });
  }
  return {
    arrival: at(arrive),
    range: p.arrivalRange ? { from: at(early), to: at(late) } : null,
    deadline: deadlineShown === null ? null : at(deadlineShown),
    ticks,
    risk: deadline === null ? "none" : minuteOf(arrive) > minuteOf(deadline) ? "late" : minuteOf(late) > minuteOf(deadline) ? "tight" : "none",
  };
}
