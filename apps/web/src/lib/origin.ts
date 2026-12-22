import type { LatLng } from "@wayfinder/contracts";
import { haversineMeters } from "@wayfinder/domain";

export interface Origin {
  position: LatLng;
  kind: "device" | "demo" | "map";
  timeZone: string;
}

export const DEMO_START: Origin = { position: { lat: 47.565, lng: -52.71 }, kind: "demo", timeZone: "America/St_Johns" };

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function pickedOrigin(position: LatLng): Origin {
  // A point picked around the demo area keeps that area's clock, wherever the browser is.
  const nearDemo = haversineMeters(position, DEMO_START.position) < 150_000;
  return { position, kind: "map", timeZone: nearDemo ? DEMO_START.timeZone : browserZone() };
}

/** Asks for the position once, only after the user presses the button. */
export function locate(): Promise<Origin> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("This browser has no location. Pick your start on the map instead."));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ position: { lat: coords.latitude, lng: coords.longitude }, kind: "device", timeZone: browserZone() }),
      (error) =>
        reject(
          new Error(
            error.code === error.PERMISSION_DENIED
              ? "Location is off for this site. Pick your start on the map, or use the demo start."
              : "Your location could not be found. Pick your start on the map, or try again.",
          ),
        ),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}

export const ORIGIN_NAMES: Record<Origin["kind"], { name: string; detail: string }> = {
  device: { name: "Your location", detail: "From this device" },
  demo: { name: "Demo start, St. John's", detail: "Simulated position" },
  map: { name: "Point on the map", detail: "Picked by you" },
};
