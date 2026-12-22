import { useState } from "react";
import type { Strength, StopCategory } from "@wayfinder/contracts";
import type { ManualTrip } from "../lib/manual.ts";
import { STOP_KINDS } from "../lib/manual.ts";
import { zoneName } from "../lib/time.ts";
import { ORIGIN_NAMES, type Origin } from "../lib/origin.ts";

interface OriginProps {
  origin: Origin | null;
  locating: boolean;
  picking: boolean;
  problem: string | null;
  onLocate: () => void;
  onDemo: () => void;
  onPickToggle: () => void;
  onClear: () => void;
}

function StartFrom(p: OriginProps) {
  if (p.origin) {
    const { name, detail } = ORIGIN_NAMES[p.origin.kind];
    return (
      <div className="start">
        <div><b>{name}</b><span className="hint">{detail}</span></div>
        <button type="button" className="quiet" onClick={p.onClear}>Change</button>
      </div>
    );
  }
  return (
    <fieldset>
      <legend>Where are you starting?</legend>
      <div className="chips">
        <button type="button" className="chip" onClick={p.onLocate} disabled={p.locating}>{p.locating ? "Finding you" : "My location"}</button>
        <button type="button" className="chip" aria-pressed={p.picking} onClick={p.onPickToggle}>{p.picking ? "Tap the map" : "Pick on map"}</button>
        <button type="button" className="chip" onClick={p.onDemo}>Demo start</button>
      </div>
      {p.problem && <p className="notice warn" role="alert" style={{ marginTop: 12 }}>{p.problem}</p>}
    </fieldset>
  );
}

const EXAMPLES = ["Harbourview Mall, coffee on the way", "Take me to the mall, gas first", "Westgate, stop at a pharmacy"];

export function AskView({ text, onText, onPlan, onManual, ...origin }: OriginProps & { text: string; onText: (t: string) => void; onPlan: () => void; onManual: () => void }) {
  return (
    <>
      <h1 className="title" tabIndex={-1}>Where to?</h1>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onPlan();
        }}
      >
        <label>
          <span className="sr">Your trip, in your own words</span>
          <textarea
            value={text}
            maxLength={500}
            required
            placeholder="The mall by 5, and I need gas on the way"
            onChange={(e) => onText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </label>
        <StartFrom {...origin} />
        <div className="row">
          <button className="go" disabled={!origin.origin}>{origin.origin ? "Plan trip" : "Set a start first"}</button>
          <button type="button" className="plain" onClick={onManual}>Use a form</button>
        </div>
      </form>
      {!text && (
        <div style={{ marginTop: 18 }}>
          {EXAMPLES.map((example) => <button key={example} type="button" className="example" onClick={() => onText(example)}>{example}</button>)}
        </div>
      )}
    </>
  );
}

export function ManualView({ words, message, timeZone, onPlan, onBack, ...origin }: OriginProps & { words: string; message: string | null; timeZone: string; onPlan: (trip: ManualTrip) => void; onBack: () => void }) {
  const [destination, setDestination] = useState("");
  const [stops, setStops] = useState<StopCategory[]>([]);
  const [arriveBy, setArriveBy] = useState("");
  const [strength, setStrength] = useState<Strength>("must");
  return (
    <>
      <h1 className="title" tabIndex={-1}>{message ? "Enter the trip yourself" : "Plan with a form"}</h1>
      {message && <p className="notice warn" role="alert" style={{ marginTop: 14 }}>{message}</p>}
      {words && <p className="lead">You wrote: {words}</p>}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onPlan({ destination, stops, arriveBy, strength });
        }}
      >
        <label className="field">
          <span>Destination</span>
          <input type="text" required maxLength={200} pattern=".*\S.*" title="Enter a place name or address" value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Harbourview Mall" />
        </label>
        <fieldset>
          <legend>Stops on the way</legend>
          <div className="chips">
            {STOP_KINDS.map(({ category, label }) => (
              <label key={category} className="chip">
                <input
                  type="checkbox"
                  checked={stops.includes(category)}
                  disabled={stops.length >= 5 && !stops.includes(category)}
                  onChange={(e) => setStops(e.target.checked ? [...stops, category] : stops.filter((s) => s !== category))}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="field">
          <span>Arrive by</span>
          <input type="time" value={arriveBy} onChange={(e) => setArriveBy(e.target.value)} />
          <small>Optional. {zoneName(timeZone, new Date())}.</small>
        </label>
        {arriveBy && (
          <fieldset>
            <legend>How firm is that time?</legend>
            <div className="chips">
              {([["must", "I must make it"], ["prefer", "I'd like to"]] as const).map(([value, label]) => (
                <label key={value} className="chip">
                  <input type="radio" name="strength" checked={strength === value} onChange={() => setStrength(value)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <StartFrom {...origin} />
        <div className="row">
          <button className="go" disabled={!origin.origin}>{origin.origin ? "Plan trip" : "Set a start first"}</button>
          <button type="button" className="plain" onClick={onBack}>Back</button>
        </div>
      </form>
    </>
  );
}
