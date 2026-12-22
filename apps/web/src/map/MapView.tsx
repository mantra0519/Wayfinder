import { AttributionControl, Map as MapLibre, Marker, setWorkerUrl, type GeoJSONSource, type PaddingOptions } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { LatLng } from "@wayfinder/contracts";
import { pathMeters, pathUpTo } from "../lib/path.ts";
import { reducedMotion } from "../lib/motion.ts";
import { NIGHT_MAP, PLAIN_CHART } from "./style.ts";

setWorkerUrl(workerUrl);

export interface MapPin {
  id: string;
  kind: "start" | "stop" | "destination";
  position: LatLng;
  name: string;
  label: string;
  done?: boolean;
}

export interface MapViewProps {
  /** null while the server's maps provider is not known yet. */
  basemap: "night" | "plain" | null;
  center: LatLng;
  pins: MapPin[];
  route: readonly LatLng[] | null;
  vehicle: { position: LatLng; heading: number; progress: number } | null;
  padding: PaddingOptions;
  /** When set, a tap on the map picks a point. */
  onPick: ((point: LatLng) => void) | null;
}

const DRAW_MS = 1100;
const GLIDE_MS = 480;
const toLine = (path: readonly LatLng[]): Parameters<GeoJSONSource["setData"]>[0] => ({
  type: "Feature",
  properties: {},
  geometry: { type: "LineString", coordinates: path.length > 1 ? path.map((p) => [p.lng, p.lat]) : [] },
});

export function MapView({ basemap, center, pins, route, vehicle, padding, onPick }: MapViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [resized, setResized] = useState(0); // counts up, so the route is framed again for the new size
  const pick = useRef(onPick);
  pick.current = onPick;
  const following = vehicle !== null;

  useEffect(() => {
    if (!box.current || !basemap) return;
    let made: MapLibre;
    try {
      made = new MapLibre({
        container: box.current,
        style: basemap === "night" ? NIGHT_MAP : PLAIN_CHART,
        center: [center.lng, center.lat],
        zoom: 12.4,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      });
    } catch {
      setFailed(true); // no WebGL: the plan still works as text
      return;
    }
    made.touchZoomRotate.disableRotation();
    made.addControl(new AttributionControl(basemap === "plain" ? { compact: false, customAttribution: "Google Maps" } : { compact: true }), "top-right");
    made.on("click", (e) => pick.current?.({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
    made.on("resize", () => setResized((n) => n + 1));
    made.on("load", () => {
      const empty = toLine([]);
      made.addSource("route", { type: "geojson", data: empty });
      made.addSource("driven", { type: "geojson", data: empty });
      const layout = { "line-cap": "round", "line-join": "round" } as const;
      made.addLayer({ id: "route-edge", type: "line", source: "route", layout, paint: { "line-color": "#14130E", "line-width": 13 } });
      made.addLayer({ id: "route", type: "line", source: "route", layout, paint: { "line-color": "#CDF03C", "line-width": 6 } });
      made.addLayer({ id: "driven", type: "line", source: "driven", layout, paint: { "line-color": "#6E7A35", "line-width": 6 } });
      setReady(true);
    });
    map.current = made;
    return () => {
      setReady(false);
      map.current = null;
      made.remove();
    };
    // The map is made once per basemap; later moves go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemap]);

  // Pins. The element carries the name, so a screen reader hears it too.
  useEffect(() => {
    if (!ready || !map.current) return;
    const made = pins.map((pin) => {
      const el = document.createElement("div");
      el.className = `pin pin-${pin.kind}${pin.done ? " pin-done" : ""}`;
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", pin.name);
      const face = document.createElement("span");
      face.textContent = pin.label;
      el.append(face);
      return new Marker({ element: el }).setLngLat([pin.position.lng, pin.position.lat]).addTo(map.current!);
    });
    return () => made.forEach((m) => m.remove());
  }, [ready, pins]);

  // A new route draws itself from the start, and the camera frames it.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const source = m.getSource<GeoJSONSource>("route")!;
    m.getSource<GeoJSONSource>("driven")!.setData(toLine([]));
    if (!route || route.length < 2) {
      source.setData(toLine([]));
      return;
    }
    if (reducedMotion()) {
      source.setData(toLine(route));
      return;
    }
    const total = pathMeters(route);
    const began = performance.now();
    let frame = requestAnimationFrame(function draw(now) {
      const t = Math.min(1, Math.max(0, (now - began) / DRAW_MS));
      source.setData(toLine(pathUpTo(route, total * (1 - (1 - t) ** 3))));
      if (t < 1) frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, route]);

  const { top = 0, right = 0, bottom = 0, left = 0 } = padding;
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || following) return;
    const points = [...pins.map((p) => p.position), ...(route ?? [])];
    const animate = { duration: reducedMotion() ? 0 : 900 };
    const pad = { top, right, bottom, left };
    if (points.length < 2) {
      const at = points[0] ?? center;
      m.easeTo({ center: [at.lng, at.lat], zoom: 12.4, padding: pad, ...animate });
      return;
    }
    const lngs = points.map((p) => p.lng);
    const lats = points.map((p) => p.lat);
    // fitBounds adds its padding to the camera's own, so that is cleared first.
    m.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
    m.fitBounds([Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)], { padding: pad, maxZoom: 15, ...animate });
  }, [ready, pins, route, following, center, resized, top, right, bottom, left]);

  // The vehicle: one marker that is moved, not remade, so it glides.
  const car = useRef<Marker | null>(null);
  useEffect(() => {
    if (!ready || !map.current || !following) return;
    const el = document.createElement("div");
    el.className = "vehicle";
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", "Your position");
    el.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3 27 28 16 22 5 28Z"/></svg>';
    car.current = new Marker({ element: el, rotationAlignment: "map" }).setLngLat([0, 0]).addTo(map.current);
    return () => {
      car.current?.remove();
      car.current = null;
    };
  }, [ready, following]);
  // Marker, driven part of the line and camera move together in one frame loop, so nothing jitters.
  const shown = useRef<{ position: LatLng; progress: number } | null>(null);
  useEffect(() => {
    if (!following) shown.current = null;
  }, [following]);
  useEffect(() => {
    const m = map.current;
    if (!vehicle || !car.current || !m || !route) return;
    const from = shown.current ?? vehicle;
    const step = shown.current && !reducedMotion() ? GLIDE_MS : 0;
    const zoomFrom = m.getZoom();
    const began = performance.now();
    car.current.setRotation(vehicle.heading);
    let frame = requestAnimationFrame(function glide(now) {
      const t = step === 0 ? 1 : Math.min(1, Math.max(0, (now - began) / step));
      const mix = (a: number, b: number) => a + (b - a) * t;
      const position = { lat: mix(from.position.lat, vehicle.position.lat), lng: mix(from.position.lng, vehicle.position.lng) };
      const progress = mix(from.progress, vehicle.progress);
      shown.current = { position, progress };
      car.current?.setLngLat([position.lng, position.lat]);
      m.getSource<GeoJSONSource>("driven")?.setData(toLine(progress > 1 ? pathUpTo(route, progress) : []));
      m.jumpTo({ center: [position.lng, position.lat], zoom: mix(zoomFrom, 14), padding: { top, right, bottom, left } });
      if (t < 1) frame = requestAnimationFrame(glide);
    });
    return () => cancelAnimationFrame(frame);
  }, [vehicle, ready, route, top, right, bottom, left]);

  return (
    <div className={onPick ? "map map-picking" : "map"}>
      <div ref={box} className="map-canvas" />
      {failed && <p className="map-failed">This browser can't draw the map. Planning still works.</p>}
    </div>
  );
}
