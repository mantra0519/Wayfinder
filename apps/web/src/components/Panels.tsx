import { useCallback, useEffect, useState } from "react";
import type { Preference, SavedPreference, SavedTrip } from "@wayfinder/contracts";
import type { WayfinderClient } from "../api/client.ts";
import { dayAndTime } from "../lib/time.ts";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Try again.");

export function TripsPanel({ client, timeZone, canOpen, busy, onOpen, onDeleted }: {
  client: WayfinderClient; timeZone: string; canOpen: boolean; busy: boolean; onOpen: (trip: SavedTrip) => void; onDeleted: (id: string) => void;
}) {
  const [trips, setTrips] = useState<SavedTrip[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const load = useCallback(() => {
    setProblem(null);
    client.trips().then(setTrips, (e: unknown) => setProblem(messageOf(e)));
  }, [client]);
  useEffect(load, [load]);

  async function remove(id: string) {
    setProblem(null);
    try {
      await client.deleteTrip(id);
      setTrips((all) => all?.filter((t) => t.id !== id) ?? null);
      onDeleted(id);
    } catch (e) {
      setProblem(messageOf(e));
    }
    setAsking(null);
  }

  return (
    <>
      <h2 className="title" tabIndex={-1}>Your trips</h2>
      <div className="stack">
        {problem && <div className="notice bad" role="alert"><span>{problem}</span><button type="button" className="quiet" onClick={load}>Try again</button></div>}
        {!trips && !problem && <p className="hint">Loading your trips</p>}
        {trips?.length === 0 && <p>No saved trips yet. Plan one and save it, and it shows up here.</p>}
        {trips && trips.length > 0 && !canOpen && <p className="hint">Set a start point to drive one of these again.</p>}
        {trips && trips.length > 0 && (
          <ul>
            {trips.map((trip) => {
              const places = trip.stops.filter((s) => s.role !== "origin");
              const via = places.slice(0, -1).map((s) => s.name);
              const name = places.at(-1)?.name ?? "Trip";
              return (
                <li key={trip.id} className="trip">
                  <h3>{name}</h3>
                  {via.length > 0 && <p>Via {via.join(", ")}</p>}
                  <p>Saved {dayAndTime(trip.createdAt, timeZone)}{trip.arriveBy ? `, due ${dayAndTime(trip.arriveBy, timeZone)}` : ""}</p>
                  {asking === trip.id ? (
                    <div className="row" role="group" aria-label={`Delete ${name}?`}>
                      <button type="button" className="plain danger" onClick={() => void remove(trip.id)}>Delete for good</button>
                      <button type="button" className="plain" autoFocus onClick={() => setAsking(null)}>Keep it</button>
                    </div>
                  ) : (
                    <div className="row">
                      <button type="button" className="plain" disabled={!canOpen || busy} onClick={() => onOpen(trip)}>Drive again</button>
                      <button type="button" className="quiet" onClick={() => setAsking(trip.id)}>Delete</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}

/** Everything this user has, gone in one step, after a second question. */
function DeleteAccount({ client, onDeleted }: { client: WayfinderClient; onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setProblem(null);
    try {
      await client.deleteAccount();
      onDeleted();
    } catch (e) {
      setProblem(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <section className="stack" aria-labelledby="your-data">
      <h3 id="your-data">Your data</h3>
      <p>Deleting your account removes your trips, plans and preferences for good.</p>
      {problem && <p className="notice bad" role="alert">{problem}</p>}
      {asking ? (
        <div className="row" role="group" aria-label="Delete your account?">
          <button type="button" className="plain danger" disabled={busy} onClick={() => void remove()}>Delete everything</button>
          <button type="button" className="plain" autoFocus disabled={busy} onClick={() => setAsking(false)}>Keep it</button>
        </div>
      ) : (
        <div className="row"><button type="button" className="plain danger" onClick={() => setAsking(true)}>Delete my account</button></div>
      )}
    </section>
  );
}

export function PreferencesPanel({ client, onAccountDeleted }: { client: WayfinderClient; onAccountDeleted: () => void }) {
  const [saved, setSaved] = useState<SavedPreference[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => client.preferences().then(setSaved), [client]);
  useEffect(() => {
    load().catch((e: unknown) => setProblem(messageOf(e)));
  }, [load]);

  async function change(work: () => Promise<void>, done: string) {
    setBusy(true);
    setProblem(null);
    setSaid("");
    try {
      await work();
      await load();
      setSaid(done);
    } catch (e) {
      setProblem(messageOf(e));
    }
    setBusy(false);
  }
  type ValueOf<K extends Preference["key"]> = Extract<Preference, { key: K }>["value"];
  const value = <K extends Preference["key"]>(key: K) => saved?.find((s) => s.preference.key === key)?.preference.value as ValueOf<K> | undefined;
  // Switching something off deletes it: nothing is kept that has no effect.
  const flag = (key: "avoid_tolls" | "avoid_highways", on: boolean) =>
    change(() => (on ? client.setPreference({ key, value: true }) : client.deletePreference(key)), on ? "Saved" : "Deleted");
  const access = value("accessibility") ?? { accessibleParking: false, wheelchairEntrance: false };
  const setAccess = (next: typeof access) =>
    change(
      () => (next.accessibleParking || next.wheelchairEntrance ? client.setPreference({ key: "accessibility", value: next }) : client.deletePreference("accessibility")),
      next.accessibleParking || next.wheelchairEntrance ? "Saved" : "Deleted",
    );
  const detour = value("max_detour_minutes");

  const toggle = (label: string, detail: string | null, on: boolean, set: (on: boolean) => void) => (
    <label className="toggle">
      <span>{label}{detail && <small>{detail}</small>}</span>
      <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={(e) => set(e.target.checked)} />
    </label>
  );

  return (
    <>
      <h2 className="title" tabIndex={-1}>Preferences</h2>
      <p className="lead">Used for every plan. What you ask for in a trip always wins, and nothing is learned from your drives.</p>
      <div className="stack">
        {problem && <p className="notice bad" role="alert">{problem}</p>}
        {saved && (
          <>
            <div>
              {toggle("Avoid tolls", null, value("avoid_tolls") ?? false, (on) => void flag("avoid_tolls", on))}
              {toggle("Avoid highways", null, value("avoid_highways") ?? false, (on) => void flag("avoid_highways", on))}
              {toggle("Accessible parking", "Only stops that have it", access.accessibleParking, (on) => void setAccess({ ...access, accessibleParking: on }))}
              {toggle("Wheelchair entrance", "Only stops that have it", access.wheelchairEntrance, (on) => void setAccess({ ...access, wheelchairEntrance: on }))}
            </div>
            <form
              key={detour ?? "none"}
              className="field"
              onSubmit={(e) => {
                e.preventDefault();
                const raw = new FormData(e.currentTarget).get("detour");
                if (raw) void change(() => client.setPreference({ key: "max_detour_minutes", value: Number(raw) }), "Saved");
                else if (detour !== undefined) void change(() => client.deletePreference("max_detour_minutes"), "Deleted");
              }}
            >
              <label htmlFor="detour" style={{ fontWeight: 600, fontSize: 15 }}>Longest detour for a stop, in minutes</label>
              <div className="row" style={{ flexWrap: "nowrap" }}>
                <input id="detour" name="detour" type="number" min={1} max={60} step={1} defaultValue={detour ?? ""} placeholder="No limit" />
                <button className="plain" disabled={busy}>Set</button>
              </div>
            </form>
            <div className="row" style={{ alignItems: "center" }}>
              {saved.length > 0 && <button type="button" className="plain danger" disabled={busy} onClick={() => void change(() => client.deleteAllPreferences(), "All preferences deleted")}>Delete all preferences</button>}
              <span className="hint" role="status">{said}</span>
            </div>
          </>
        )}
        <DeleteAccount client={client} onDeleted={onAccountDeleted} />
      </div>
    </>
  );
}
