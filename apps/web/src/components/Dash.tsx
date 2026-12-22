import type { PlanProposal } from "@wayfinder/contracts";
import type { DriveState } from "../lib/drive.ts";
import { gaugeModel } from "../lib/gauge.ts";
import { clock, distance, duration, minutesBetween } from "../lib/time.ts";

/** Digits that roll to their new value, like an odometer. Read out as plain text. */
export function RollingTime({ value }: { value: string }) {
  return (
    <span>
      <span className="sr">{value}</span>
      <span className="roll" aria-hidden="true">
        {[...value].map((c, i) =>
          /\d/.test(c) ? (
            <i key={i} style={{ transform: `translateY(-${Number(c)}em)` }}>
              {Array.from({ length: 10 }, (_, n) => <span key={n}>{n}</span>)}
            </i>
          ) : (
            <span key={i}>{c}</span>
          ),
        )}
      </span>
    </span>
  );
}

const percent = (x: number) => `${(x * 100).toFixed(2)}%`;

function Gauge({ proposal, timeZone }: { proposal: PlanProposal; timeZone: string }) {
  const g = gaugeModel(proposal);
  const time = (iso: string) => clock(iso, timeZone);
  const range = proposal.arrivalRange;
  const between = range ? `Likely between ${time(range.earliest)} and ${time(range.latest)}` : "No range for this plan";
  const deadline = proposal.deadline
    ? g.risk === "late"
      ? `. Later than your ${time(proposal.deadline.at)}`
      : g.risk === "tight"
        ? `. Could miss ${time(proposal.deadline.at)}`
        : `. Due by ${time(proposal.deadline.at)}`
    : "";
  return (
    <figure className={g.risk === "none" ? "gauge" : "gauge risk"}>
      <div className="scale" aria-hidden="true">
        {g.ticks.map((t) => (
          <div key={t.iso} className="tick" style={{ left: percent(t.at) }}>
            <span>{time(t.iso).split(" ")[0]}</span>
          </div>
        ))}
        {g.range && <div className="band" style={{ left: percent(g.range.from), width: percent(g.range.to - g.range.from) }} />}
        {g.deadline !== null && <div className="limit" style={{ left: percent(g.deadline) }} />}
        <div className="needle" style={{ left: percent(g.arrival) }} />
      </div>
      <figcaption>{between}{deadline}</figcaption>
    </figure>
  );
}

export function Dash({ proposal, timeZone, drive }: { proposal: PlanProposal; timeZone: string; drive: DriveState | null }) {
  const total = proposal.route?.distanceMeters;
  // The line drawn on the map can be simpler than the road, so what is left is taken as a share of the road distance.
  const share = drive ? drive.remainingMeters / Math.max(1, drive.remainingMeters + drive.progress) : 1;
  const [arrive, half] = clock(proposal.arriveAt, timeZone).split(" ");
  return (
    <section className="dash" aria-label="Arrival">
      <div>
        <p className="dash-label">Arrive</p>
        <p className="dash-time"><RollingTime value={arrive!} /><small>{half}</small></p>
      </div>
      <Gauge proposal={proposal} timeZone={timeZone} />
      <p className="dash-side">
        <b>{total === undefined ? "No route line" : distance(total * share)}</b>
        {drive ? "to go" : `${duration(minutesBetween(proposal.departAt, proposal.arriveAt))}${proposal.stops.length > 0 ? " with stops" : ""}`}
      </p>
    </section>
  );
}
