import type { LatLng } from "@wayfinder/contracts";

const EARTH_RADIUS_METERS = 6_371_008.8;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function toLocalMeters(origin: LatLng, point: LatLng): { x: number; y: number } {
  const x = toRadians(point.lng - origin.lng) * Math.cos(toRadians(origin.lat)) * EARTH_RADIUS_METERS;
  const y = toRadians(point.lat - origin.lat) * EARTH_RADIUS_METERS;
  return { x, y };
}

export function distanceToSegmentMeters(point: LatLng, start: LatLng, end: LatLng): number {
  const p = toLocalMeters(start, point);
  const e = toLocalMeters(start, end);
  const lengthSquared = e.x * e.x + e.y * e.y;
  if (lengthSquared === 0) return Math.hypot(p.x, p.y);
  const t = Math.max(0, Math.min(1, (p.x * e.x + p.y * e.y) / lengthSquared));
  return Math.hypot(p.x - t * e.x, p.y - t * e.y);
}

export function distanceToPolylineMeters(point: LatLng, polyline: readonly LatLng[]): number {
  if (polyline.length === 0) throw new Error("polyline must have at least one point");
  if (polyline.length === 1) return haversineMeters(point, polyline[0]!);
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < polyline.length - 1; i++) {
    best = Math.min(best, distanceToSegmentMeters(point, polyline[i]!, polyline[i + 1]!));
  }
  return best;
}
