import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LatLng, PlanProposal, PlanResponse, RelaxationChoice, SavedTrip, TripChange } from "@wayfinder/contracts";
import { WayfinderClient, type Health, type Where } from "./api/client.ts";
import { ClarifyView, ConflictView, ProposalView } from "./components/AnswerViews.tsx";
import { AskView, ManualView } from "./components/AskView.tsx";
import { Console, SNAP_SHARE, type Panel, type Snap } from "./components/Console.tsx";
import { Dash } from "./components/Dash.tsx";
import { DriveView } from "./components/DriveView.tsx";
import { PreferencesPanel, TripsPanel } from "./components/Panels.tsx";
import { homeStage } from "./lib/home.ts";
import { manualIntent, stopFor, type ManualTrip } from "./lib/manual.ts";
import { useMedia } from "./lib/motion.ts";
import { DEMO_START, locate, ORIGIN_NAMES, pickedOrigin, type Origin } from "./lib/origin.ts";
import { useDrive, type DrivePlan } from "./lib/useDrive.ts";
import { MapView, type MapPin } from "./map/MapView.tsx";

const TOKEN_KEY = "wayfinder.demo-session";
const client = new WayfinderClient({
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token) => (token === null ? localStorage.removeItem(TOKEN_KEY) : localStorage.setItem(TOKEN_KEY, token)),
});

/** A saved trip being driven, with the plan (and route line) it was confirmed from. */
export interface Active {
  trip: SavedTrip;
  proposal: PlanProposal;
  timeZone: string;
  start: string;
  source: "device" | "simulated";
}

/** What a change to a saved trip was, so a chosen conflict option can send it again. */
interface Edit {
  tripId: string;
  baseVersion: number;
  visitedStops: number;
  change: TripChange;
  heading: string;
  where: Where;
  start: string;
  source: Active["source"];
}

type Stage =
  | { at: "ask" }
  | { at: "manual"; message: string | null }
  | { at: "planning" }
  | { at: "answer"; response: PlanResponse; where: Where; start: string; edit: Edit | null }
  | { at: "drive" };

const placesOf = (p: PlanProposal) => p.stops.map((s) => s.place.location);

export function App() {
  const phone = useMedia("(max-width: 820px)");
  const [health, setHealth] = useState<Health | null>(null);
  const [offline, setOffline] = useState(false);
  const [stage, setStage] = useState<Stage>({ at: "ask" });
  const [panel, setPanel] = useState<Panel | null>(null);
  const [snap, setSnap] = useState<Snap>("half");
  const [text, setText] = useState("");
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [locating, setLocating] = useState(false);
  const [picking, setPicking] = useState(false);
  const [originProblem, setOriginProblem] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<Active | null>(null);
  const [running, setRunning] = useState(false);
  const request = useRef<AbortController | null>(null);

  const checkHealth = useCallback(() => {
    client.health().then(
      (h) => {
        setHealth(h);
        setOffline(false);
      },
      () => setOffline(true),
    );
  }, []);
  useEffect(checkHealth, [checkHealth]);
  useEffect(() => {
    if (!offline) return;
    const timer = setInterval(checkHealth, 4000);
    return () => clearInterval(timer);
  }, [offline, checkHealth]);

  // Where a plan for a saved trip leaves the map: the line of its route, or straight between stops.
  const drivePlan = useMemo<DrivePlan | null>(() => {
    if (!active) return null;
    const { proposal } = active;
    const path = proposal.route?.polyline;
    return path ? { path, stops: placesOf(proposal), destination: proposal.destination.location } : null;
  }, [active]);
  // The drive waits while a change to it is on screen, unless the position is the real one.
  const paused = stage.at !== "drive" && active?.source === "simulated";
  const drive = useDrive(drivePlan, active?.source ?? "simulated", running && !paused);
  const driveState = drive.state;

  /** Runs one planning request: cancellable, and on failure the user is back where they were. */
  async function plan(work: (signal: AbortSignal) => Promise<PlanResponse>, where: Where, start: string, edit: Edit | null) {
    const before: Stage = stage;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setProblem(null);
    setNotice(null);
    setPanel(null);
    setStage({ at: "planning" });
    try {
      const response = await work(controller.signal);
      if (request.current !== controller) return;
      if (response.outcome.kind === "fallback") {
        if (edit) {
          setProblem(response.outcome.message);
          setStage(before);
        } else setStage({ at: "manual", message: response.outcome.message });
        return;
      }
      setStage({ at: "answer", response, where, start, edit });
      if (phone) setSnap("half");
    } catch (error) {
      if (request.current !== controller) return;
      if (!controller.signal.aborted) setProblem(error instanceof Error ? error.message : "Something went wrong. Try again.");
      setStage(before);
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  const where = origin ? { origin: origin.position, timeZone: origin.timeZone } : null;
  const startName = origin ? ORIGIN_NAMES[origin.kind].name : "Start";
  const planText = (words: string) => where && void plan((signal) => client.plan(words, where, signal), where, startName, null);
  const planManual = (form: ManualTrip) =>
    where && void plan((signal) => client.replan(manualIntent(form, where.timeZone, new Date()), where, {}, signal), where, startName, null);

  function changeTrip(change: TripChange, heading: string, from?: { trip: SavedTrip; origin: Origin }, option?: RelaxationChoice[]) {
    const here: Where | null = from
      ? { origin: from.origin.position, timeZone: from.origin.timeZone }
      : active && driveState
        ? { origin: driveState.position, timeZone: active.timeZone }
        : null;
    const trip = from?.trip ?? active?.trip;
    if (!here || !trip) return;
    const source = from ? (from.origin.kind === "device" ? "device" : "simulated") : active!.source;
    const started = !from && (driveState?.progress ?? 0) > 0;
    sendEdit({
      tripId: trip.id, baseVersion: trip.version, visitedStops: from ? 0 : (driveState?.visitedStops ?? 0), change, heading, where: here,
      start: from ? ORIGIN_NAMES[from.origin.kind].name : started ? "Where you are" : active!.start, source,
    }, option);
  }
  function sendEdit(edit: Edit, option?: RelaxationChoice[]) {
    const { tripId, baseVersion, visitedStops, change } = edit;
    void plan((signal) => client.changeTrip(tripId, { baseVersion, visitedStops, change, ...(option ? { option } : {}) }, edit.where, signal), edit.where, edit.start, edit);
  }

  // Leaving the route asks for a new one at once. It is still only a proposal until the user accepts it.
  const offRoute = driveState?.offRoute ?? false;
  const askedFor = useRef(false);
  useEffect(() => {
    if (!offRoute) askedFor.current = false;
    else if (!askedFor.current && stage.at === "drive") {
      askedFor.current = true;
      changeTrip({ kind: "from_here" }, "New route from here");
    }
    // Only the moment of leaving the route matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offRoute, stage.at]);

  async function confirm(response: PlanResponse, answer: Extract<Stage, { at: "answer" }>) {
    if (response.outcome.kind !== "proposal" || !response.proposalId) return;
    setBusy(true);
    setProblem(null);
    try {
      const trip = await client.confirm(response.proposalId);
      setActive({
        trip, proposal: response.outcome.proposal, timeZone: answer.where.timeZone, start: answer.start,
        source: answer.edit?.source ?? (origin?.kind === "device" ? "device" : "simulated"),
      });
      if (!answer.edit || answer.edit.tripId !== active?.trip.id) setRunning(false);
      setStage({ at: "drive" });
      setText("");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Something went wrong. Try again.");
    }
    setBusy(false);
  }

  function endDrive() {
    setRunning(false);
    setActive(null);
    setProblem(null);
    setStage({ at: "ask" });
  }

  /** The Wayfinder button: closes whatever is open and shows "Where to?", or the drive under way. */
  function goHome() {
    request.current?.abort();
    request.current = null;
    setPanel(null);
    setProblem(null);
    setNotice(null);
    if (homeStage(active && { running, progress: driveState?.progress ?? 0, arrived: driveState?.arrived ?? false }) === "drive") setStage({ at: "drive" });
    else endDrive();
    if (phone) setSnap("half");
  }

  /** Nothing of the deleted user stays on screen. The next plan or save starts a new demo user. */
  function forgetUser() {
    request.current?.abort();
    request.current = null;
    endDrive();
    setText("");
    setOrigin(null);
    setPanel(null);
    setNotice("Your account and everything in it was deleted.");
  }

  const originProps = {
    origin, locating, picking, problem: originProblem,
    onLocate: () => {
      setLocating(true);
      setOriginProblem(null);
      locate().then(setOrigin, (e: Error) => setOriginProblem(e.message)).finally(() => setLocating(false));
    },
    onDemo: () => {
      setPicking(false);
      setOriginProblem(null);
      setOrigin(DEMO_START);
    },
    onPickToggle: () => {
      setPicking(!picking);
      if (phone) setSnap(picking ? "half" : "peek");
    },
    onClear: () => setOrigin(null),
  };

  // What the map shows: the plan on screen, or the trip being driven, or just the start.
  const answer = stage.at === "answer" ? stage : null;
  const answered = answer?.response.outcome.kind === "proposal" ? answer.response.outcome.proposal : null;
  const shown = answered ?? (stage.at !== "ask" && stage.at !== "manual" ? (active?.proposal ?? null) : null);
  const shownStart = answer && answered ? answer.where.origin : shown ? (shown.route?.polyline[0] ?? null) : (origin?.position ?? null);
  const visited = shown === active?.proposal ? (driveState?.visitedStops ?? 0) : 0;
  const startLat = shownStart?.lat;
  const startLng = shownStart?.lng;
  const pins = useMemo<MapPin[]>(() => {
    const start: MapPin[] = startLat === undefined || startLng === undefined ? [] : [{ id: "start", kind: "start", position: { lat: startLat, lng: startLng }, name: "Start", label: "" }];
    if (!shown) return start;
    return [
      ...start,
      ...shown.stops.map((s, i): MapPin => ({ id: s.place.providerPlaceId, kind: "stop", position: s.place.location, name: s.place.name, label: String(i + 1), done: i < visited })),
      { id: "destination", kind: "destination", position: shown.destination.location, name: shown.destination.name, label: "" },
    ];
  }, [shown, startLat, startLng, visited]);

  const timeZone = answer?.where.timeZone ?? active?.timeZone ?? origin?.timeZone ?? DEMO_START.timeZone;
  const following = stage.at === "drive" && driveState !== null && (running || driveState.progress > 0);
  const vehicle = useMemo(() => (following && driveState ? { position: driveState.position, heading: driveState.heading, progress: driveState.progress } : null), [following, driveState]);
  const height = useWindowHeight();
  const top = phone && shown ? 200 : 60;
  const bottom = phone ? Math.min(SNAP_SHARE[snap], SNAP_SHARE.half) * height + 40 : shown ? 180 : 60;
  const left = phone ? 40 : 480;
  const padding = useMemo(() => ({ top, bottom, left, right: phone ? 40 : 80 }), [top, bottom, left, phone]);

  const maps = health?.providers.maps;
  const viewKey = panel ?? (stage.at === "answer" ? (stage.response.proposalId ?? stage.response.outcome.kind) : stage.at === "drive" ? `drive-${active?.trip.version}` : stage.at);

  function view() {
    if (panel === "trips") {
      return (
        <TripsPanel
          client={client} timeZone={timeZone} canOpen={origin !== null} busy={busy}
          onOpen={(trip) => origin && changeTrip({ kind: "from_here" }, "Drive again", { trip, origin })}
          onDeleted={(id) => id === active?.trip.id && endDrive()}
        />
      );
    }
    if (panel === "preferences") return <PreferencesPanel client={client} onAccountDeleted={forgetUser} />;
    switch (stage.at) {
      case "ask":
        return <AskView {...originProps} text={text} onText={setText} onPlan={() => planText(text)} onManual={() => setStage({ at: "manual", message: null })} />;
      case "manual":
        return <ManualView {...originProps} words={stage.message ? text : ""} message={stage.message} timeZone={timeZone} onPlan={planManual} onBack={() => setStage({ at: "ask" })} />;
      case "planning":
        return (
          <>
            <h1 className="title" tabIndex={-1} aria-live="polite">Planning your route</h1>
            <div className="lane" aria-hidden="true" />
            <button type="button" className="plain" onClick={() => request.current?.abort()}>Cancel</button>
          </>
        );
      case "answer": {
        const { response, where: from, start, edit } = stage;
        const { outcome } = response;
        const back = () => {
          setProblem(null);
          setStage(active ? { at: "drive" } : { at: "ask" });
        };
        if (outcome.kind === "proposal") {
          return <ProposalView response={response} outcome={outcome} timeZone={from.timeZone} start={start} editing={edit !== null} heading={edit?.heading ?? null} busy={busy} onConfirm={() => void confirm(response, stage)} onDiscard={back} />;
        }
        if (outcome.kind === "conflict") {
          return (
            <ConflictView
              response={response} outcome={outcome} timeZone={from.timeZone} busy={busy} onBack={back}
              onOption={(changes) => (edit ? sendEdit(edit, changes) : void plan((signal) => client.replan(outcome.intent, from, { option: changes }, signal), from, start, null))}
            />
          );
        }
        if (outcome.kind === "clarify") {
          const onlyDestination = outcome.questions.length === 1 && outcome.questions[0]!.field === "destination";
          const onAnswer = (answers: string[]) => {
            if (onlyDestination) {
              const intent = { ...outcome.intent, destination: { text: answers[0]! }, clarifications: [] };
              void plan((signal) => client.replan(intent, from, {}, signal), from, start, null);
            } else {
              const words = `${text.trim()}. ${answers.join(". ")}`.slice(0, 500);
              setText(words);
              void plan((signal) => client.plan(words, from, signal), from, start, null);
            }
          };
          return (
            <ClarifyView
              outcome={outcome} busy={busy} onBack={back}
              onPlace={(id) => void plan((signal) => client.replan(outcome.intent, from, { destinationPlaceId: id }, signal), from, start, null)}
              onAnswer={edit || (!onlyDestination && !text.trim()) ? null : onAnswer}
            />
          );
        }
        return null;
      }
      case "drive":
        return active && (
          <DriveView
            active={active} drive={driveState} running={running} busy={busy} problem={drive.problem} simulated={active.source === "simulated"}
            onRun={(on) => {
              setRunning(on);
              if (phone) setSnap(on ? "peek" : "half"); // the map matters most while moving
            }}
            onAdd={(category) => changeTrip({ kind: "add_stop", stop: stopFor(category) }, "With the new stop")}
            onDrop={(position) => changeTrip({ kind: "drop_stop", position }, "Without that stop")}
            onFromHere={() => changeTrip({ kind: "from_here" }, "New route from here")}
            onWrongTurn={drive.takeWrongTurn} onEnd={endDrive}
          />
        );
    }
  }

  return (
    <div className={shown ? "app has-dash" : "app"}>
      <MapView
        basemap={maps === undefined ? (offline ? "night" : null) : maps === "google" ? "plain" : "night"}
        center={DEMO_START.position} pins={pins} route={shown?.route?.polyline ?? null} vehicle={vehicle} padding={padding}
        onPick={picking ? (point: LatLng) => {
          setOrigin(pickedOrigin(point));
          setOriginProblem(null);
          setPicking(false);
          if (phone) setSnap("half");
        } : null}
      />
      {picking && <p className="flag" role="status">Tap the map where you start</p>}
      {!picking && maps === "google" && <p className="flag">Route chart, no street map</p>}
      <Console phone={phone} snap={snap} onSnap={setSnap} panel={panel} onPanel={(next) => { setPanel(next); if (phone) setSnap(next ? "full" : "half"); }} onHome={goHome} busy={busy} viewKey={viewKey}>
        {offline && <p className="notice bad" role="alert" style={{ marginBottom: 16 }}>Can't reach the server. Trying again every few seconds.</p>}
        {problem && <p className="notice bad" role="alert" style={{ marginBottom: 16 }}>{problem}</p>}
        {notice && !panel && <p className="notice" role="status" style={{ marginBottom: 16 }}>{notice}</p>}
        <div>{view()}</div>
      </Console>
      {shown && <Dash proposal={shown} timeZone={timeZone} drive={following ? driveState : null} />}
    </div>
  );
}

function useWindowHeight(): number {
  const [height, setHeight] = useState(window.innerHeight);
  useEffect(() => {
    const update = () => setHeight(window.innerHeight);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return height;
}
