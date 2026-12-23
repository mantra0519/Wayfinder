import { useState } from "react";
import type { StopCategory } from "@wayfinder/contracts";
import type { Active } from "../App.tsx";
import type { DriveState } from "../lib/drive.ts";
import { STOP_KINDS } from "../lib/manual.ts";
import { Disruptions, StopList } from "./AnswerViews.tsx";

interface Props {
  active: Active;
  drive: DriveState | null;
  running: boolean;
  busy: boolean;
  problem: string | null;
  simulated: boolean;
  onRun: (running: boolean) => void;
  onAdd: (category: StopCategory) => void;
  onDrop: (position: number) => void;
  onFromHere: () => void;
  onWrongTurn: () => void;
  onEnd: () => void;
}

export function DriveView(p: Props) {
  const { proposal, timeZone, trip } = p.active;
  const [adding, setAdding] = useState(false);
  const visited = p.drive?.visitedStops ?? 0;
  const arrived = p.drive?.arrived ?? false;
  const next = proposal.stops[visited]?.place.name ?? proposal.destination.name;
  const started = p.running || (p.drive?.progress ?? 0) > 0;
  const title = arrived ? "You've arrived" : p.drive?.offRoute ? "You're off the route" : started ? `Next: ${next}` : "Trip saved";
  return (
    <>
      <h1 className="title" tabIndex={-1} aria-live="polite">{title}</h1>
      {p.simulated && <p className="lead">{started ? "Simulated drive, sped up" : "Your start isn't live, so the drive is simulated"}</p>}
      <div className="stack">
        {p.problem && <p className="notice warn" role="alert">{p.problem}</p>}
        {!arrived && p.drive?.offRoute && <button type="button" className="go" disabled={p.busy} onClick={p.onFromHere}>Get a new route from here</button>}
        <div className="row">
          {arrived ? (
            <button type="button" className="go" onClick={p.onEnd}>Plan another trip</button>
          ) : (
            <>
              <button type="button" className={started ? "plain" : "go"} onClick={() => p.onRun(!p.running)}>{p.running ? "Pause" : started ? "Resume" : p.simulated ? "Start simulated drive" : "Start driving"}</button>
              <button type="button" className="plain" disabled={p.busy} onClick={p.onEnd}>{started ? "End" : "Plan another trip"}</button>
            </>
          )}
        </div>
        <Disruptions proposal={proposal} timeZone={timeZone} />
      </div>
      <StopList proposal={proposal} timeZone={timeZone} visited={visited} arrived={arrived} start={p.active.start} busy={p.busy} {...(arrived ? {} : { onDrop: p.onDrop })} />
      {!arrived && (
        <div className="stack">
          {adding ? (
            <fieldset disabled={p.busy}>
              <legend>What do you need?</legend>
              <div className="chips">
                {STOP_KINDS.map(({ category, label }) => <button key={category} type="button" className="chip" onClick={() => p.onAdd(category)}>{label}</button>)}
              </div>
              <button type="button" className="quiet" onClick={() => setAdding(false)}>Never mind</button>
            </fieldset>
          ) : (
            <div className="row">
              <button type="button" className="plain" onClick={() => setAdding(true)}>Add a stop</button>
              {started && <button type="button" className="plain" disabled={p.busy} onClick={p.onFromHere}>Update times</button>}
            </div>
          )}
          {p.simulated && p.running && !p.drive?.offRoute && (
            <details><summary>Demo controls</summary><button type="button" className="plain" onClick={p.onWrongTurn}>Take a wrong turn</button></details>
          )}
          <p className="hint">Saved as version {trip.version}. Changes are shown first and saved only when you say so.</p>
        </div>
      )}
    </>
  );
}
