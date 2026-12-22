import { useEffect, useRef, useState } from "react";
import type { LatLng } from "@wayfinder/contracts";
import { DriveTracker, SimulatedDrive, type DriveState } from "./drive.ts";
import { pathMeters } from "./path.ts";

export interface DrivePlan {
  path: readonly LatLng[];
  stops: readonly LatLng[];
  destination: LatLng;
}

const TICK_MS = 500;
/** The simulated drive covers any route in about 45 seconds. */
const SIMULATED_FIXES = 90;

/** Live tracking of one plan. Positions stay in this browser tab: none is stored or sent on its own. */
export function useDrive(plan: DrivePlan | null, source: "device" | "simulated", running: boolean) {
  const [state, setState] = useState<DriveState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const tracker = useRef<DriveTracker | null>(null);
  const simulation = useRef<SimulatedDrive | null>(null);

  useEffect(() => {
    tracker.current = plan ? new DriveTracker(plan.path, plan.stops, plan.destination) : null;
    simulation.current = plan ? new SimulatedDrive(plan.path, Math.max(20, pathMeters(plan.path) / SIMULATED_FIXES)) : null;
    setState(tracker.current?.current() ?? null);
    setProblem(null);
  }, [plan]);

  useEffect(() => {
    if (!plan || !running) return;
    if (source === "simulated") {
      const timer = setInterval(() => {
        if (tracker.current && simulation.current) setState(tracker.current.observe(simulation.current.next()));
      }, TICK_MS);
      return () => clearInterval(timer);
    }
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        setProblem(null);
        if (tracker.current) {
          setState(tracker.current.observe({ position: { lat: coords.latitude, lng: coords.longitude }, accuracyMeters: coords.accuracy }));
        }
      },
      () => setProblem("Your position isn't coming through. The plan stays on screen and tracking resumes when it's back."),
      { enableHighAccuracy: true, maximumAge: 2_000, timeout: 15_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [plan, source, running]);

  return { state, problem, takeWrongTurn: () => simulation.current?.takeWrongTurn() };
}
