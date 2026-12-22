import { useState, type CSSProperties } from "react";
import type { PlanOutcome, PlanProposal, PlanResponse, RelaxationChoice } from "@wayfinder/contracts";
import { clock, minutesBetween } from "../lib/time.ts";

type Outcome<K extends PlanOutcome["kind"]> = Extract<PlanOutcome, { kind: K }>;

export function StopList({ proposal, timeZone, visited = 0, arrived = false, start, onDrop, busy }: {
  proposal: PlanProposal; timeZone: string; visited?: number; arrived?: boolean; start: string; onDrop?: (position: number, name: string) => void; busy?: boolean;
}) {
  const at = (n: number) => ({ "--n": n }) as CSSProperties;
  return (
    <ol className="stops" aria-label="Stops">
      <li className={`stop first${visited > 0 ? " done" : ""}`} style={at(0)}>
        <span className="mark" aria-hidden="true" />
        <div><b>{start}</b></div>
        <time dateTime={proposal.departAt}>{clock(proposal.departAt, timeZone)}</time>
      </li>
      {proposal.stops.map((stop, i) => {
        const done = i < visited;
        const stay = minutesBetween(stop.arriveAt, stop.leaveAt);
        return (
          <li key={stop.place.providerPlaceId} className={done ? "stop done" : "stop"} style={at(i + 1)}>
            <span className="mark" aria-hidden="true">{i + 1}</span>
            <div>
              <b>{stop.place.name}</b>
              <small>{done ? "Done" : `${stay} min there`}{stop.place.accessibleParking ? ", accessible parking" : ""}</small>
            </div>
            <time dateTime={stop.arriveAt}>{clock(stop.arriveAt, timeZone)}</time>
            {onDrop && !done && <button type="button" className="quiet drop" disabled={busy} onClick={() => onDrop(i + 1, stop.place.name)}>Skip this stop</button>}
          </li>
        );
      })}
      <li className={arrived ? "stop last done" : "stop last"} style={at(proposal.stops.length + 1)}>
        <span className="mark" aria-hidden="true">●</span>
        <div>
          <b>{proposal.destination.name}</b>
          <small>{arrived ? "You're here" : (proposal.destination.address ?? "Destination")}</small>
        </div>
        <time dateTime={proposal.arriveAt}>{clock(proposal.arriveAt, timeZone)}</time>
      </li>
    </ol>
  );
}

export function Disruptions({ proposal, timeZone }: { proposal: PlanProposal; timeZone: string }) {
  return proposal.disruptions.map((d) => (
    <div key={d.id} className="notice warn">
      <b>{d.delayMinutes} min added</b>
      <span>{d.title}. {d.source === "simulated" ? "Simulated report" : "Reported"}, {clock(d.reportedAt, timeZone)}.</span>
    </div>
  ));
}

const TOOL_NAMES: Record<string, string> = {
  geocode_place: "Find the destination",
  search_nearby_places: "Find places for a stop",
  estimate_stop_duration: "Estimate time at a stop",
  compute_route: "Get the route",
  compute_route_matrix: "Compare driving times",
  get_disruptions: "Check for disruptions",
};

export function HowPlanned({ response }: { response: PlanResponse }) {
  const { trace } = response.outcome;
  const { calls, costUsd } = response.usage;
  return (
    <details>
      <summary>How this was planned</summary>
      <table className="trace">
        <tbody>
          {trace.map((t, i) => (
            <tr key={i}>
              <td className={t.status === "ok" ? "" : "failed"}>{TOOL_NAMES[t.tool] ?? t.tool}{t.status === "ok" ? "" : ` (${t.status})`}{t.attempts > 1 ? `, ${t.attempts} tries` : ""}</td>
              <td>{Math.round(t.latencyMs)} ms</td>
            </tr>
          ))}
          <tr><td>AI model calls</td><td>{calls}{calls > 0 ? `, $${costUsd.toFixed(5)}` : ""}</td></tr>
        </tbody>
      </table>
    </details>
  );
}

export function ProposalView({ response, outcome, timeZone, start, editing, heading, busy, onConfirm, onDiscard }: {
  response: PlanResponse; outcome: Outcome<"proposal">; timeZone: string; start: string; editing: boolean; heading: string | null; busy: boolean; onConfirm: () => void; onDiscard: () => void;
}) {
  const { proposal } = outcome;
  const shown = new Set(proposal.disruptions.map((d) => d.title));
  // Disruptions have their own box, so their note is not repeated below.
  // The list above already shows the order and the arrival time.
  const reasons = proposal.explanation.filter((line) => !/^(Stops in this order|Arrives at)/.test(line));
  const notes = proposal.notes.filter((n) => ![...shown].some((title) => n.startsWith(title)));
  return (
    <>
      <h1 className="title" tabIndex={-1}>{heading ?? proposal.destination.name}</h1>
      {proposal.dataSource === "simulated" && <p className="lead">Simulated places and driving times</p>}
      <StopList proposal={proposal} timeZone={timeZone} start={start} />
      <div className="stack">
        <Disruptions proposal={proposal} timeZone={timeZone} />
        <div className="row">
          <button type="button" className="go" onClick={onConfirm} disabled={busy}>{busy ? "Saving" : editing ? "Update trip" : "Save trip"}</button>
          <button type="button" className="plain" onClick={onDiscard} disabled={busy}>{editing ? "Keep current plan" : "Discard"}</button>
        </div>
        {notes.length + reasons.length > 0 && (
          <ul className="notes">{[...reasons, ...notes].map((n) => <li key={n}>{n}</li>)}</ul>
        )}
        <HowPlanned response={response} />
      </div>
    </>
  );
}

export function ClarifyView({ outcome, busy, onPlace, onAnswer, onBack }: {
  outcome: Outcome<"clarify">; busy: boolean; onPlace: (id: string) => void; onAnswer: ((answers: string[]) => void) | null; onBack: () => void;
}) {
  const [answers, setAnswers] = useState<string[]>(() => outcome.questions.map(() => ""));
  const options = outcome.questions.find((q) => q.options.length > 0);
  return (
    <>
      <h1 className="title" tabIndex={-1}>{options ? options.question : outcome.questions.length === 1 ? outcome.questions[0]!.question : "A few details first"}</h1>
      {options ? (
        <div className="stack">
          <div className="options">
            {options.options.map((o) => (
              <button key={o.providerPlaceId} type="button" className="option" disabled={busy} onClick={() => onPlace(o.providerPlaceId)}>
                <span><b>{o.name}</b>{o.address && <small>{o.address}</small>}</span>
              </button>
            ))}
          </div>
          <div><button type="button" className="plain" onClick={onBack}>None of these</button></div>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            onAnswer?.(answers.map((a) => a.trim()));
          }}
        >
          {onAnswer && outcome.questions.map((q, i) => (
            <label key={q.question} className="field">
              <span className={outcome.questions.length === 1 ? "sr" : ""}>{q.question}</span>
              <input type="text" required maxLength={150} value={answers[i]} onChange={(e) => setAnswers(answers.map((a, n) => (n === i ? e.target.value : a)))} />
            </label>
          ))}
          <div className="row">
            {onAnswer && <button className="go" disabled={busy}>Continue</button>}
            <button type="button" className="plain" onClick={onBack}>Back</button>
          </div>
        </form>
      )}
    </>
  );
}

function choiceText(choice: RelaxationChoice, timeZone: string): string {
  switch (choice.kind) {
    case "drop_stop": return `skip ${choice.label}`;
    case "extend_deadline": return `arrive by ${clock(choice.to, timeZone)} instead`;
    case "allow_reorder": return "let the stops change order";
    case "raise_detour_cap": return `allow a ${choice.toMinutes} min detour`;
  }
}

export function ConflictView({ response, outcome, timeZone, busy, onOption, onBack }: {
  response: PlanResponse; outcome: Outcome<"conflict">; timeZone: string; busy: boolean; onOption: (changes: RelaxationChoice[]) => void; onBack: () => void;
}) {
  // The options are buttons here, so the solver's text list of the same options is left out.
  const why = outcome.explanation.filter((line) => !/^Option \d+:/.test(line) && line !== "No plan meets every requirement.");
  return (
    <>
      <h1 className="title" tabIndex={-1}>That doesn't fit. What can give?</h1>
      <div className="stack">
        {why.length > 0 && <div className="notice warn">{why.map((line) => <span key={line}>{line}</span>)}</div>}
        {outcome.options.length > 0 ? (
          <div className="options">
            {outcome.options.map((option) => {
              const text = option.changes.map((c) => choiceText(c, timeZone)).join(" and ");
              return (
                <button key={text} type="button" className="option" disabled={busy} onClick={() => onOption(option.changes)}>
                  <span><b>{text[0]!.toUpperCase() + text.slice(1)}</b><small>New arrival time</small></span>
                  <time dateTime={option.arriveAt}>{clock(option.arriveAt, timeZone)}</time>
                </button>
              );
            })}
          </div>
        ) : (
          <p>No single change makes it work. Try a later time or fewer stops.</p>
        )}
        <div><button type="button" className="plain" onClick={onBack}>Back</button></div>
        <HowPlanned response={response} />
      </div>
    </>
  );
}
