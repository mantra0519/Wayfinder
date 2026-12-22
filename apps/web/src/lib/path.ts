import type { LatLng } from "@wayfinder/contracts";
import { haversineMeters } from "@wayfinder/domain";

export function pathMeters(path: readonly LatLng[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += haversineMeters(path[i - 1]!, path[i]!);
  return total;
}

/** The first `meters` of a path, ending exactly there. */
export function pathUpTo(path: readonly LatLng[], meters: number): LatLng[] {
  if (path.length === 0) return [];
  const out = [path[0]!];
  let left = meters;
  for (let i = 1; i < path.length && left > 0; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const length = haversineMeters(a, b);
    if (length > left) {
      const t = left / length;
      out.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
      return out;
    }
    out.push(b);
    left -= length;
  }
  return out;
}

export function pointAt(path: readonly LatLng[], meters: number): LatLng {
  return pathUpTo(path, meters).at(-1)!;
}

/** Degrees clockwise from north. */
export function bearing(from: LatLng, to: LatLng): number {
  const rad = Math.PI / 180;
  const dLng = (to.lng - from.lng) * rad;
  const y = Math.sin(dLng) * Math.cos(to.lat * rad);
  const x = Math.cos(from.lat * rad) * Math.sin(to.lat * rad) - Math.sin(from.lat * rad) * Math.cos(to.lat * rad) * Math.cos(dLng);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** How far along the path the closest point to `position` is, looking only ahead of `from`. */
export function progressMeters(path: readonly LatLng[], position: LatLng, from = 0): number {
  const kx = Math.cos((position.lat * Math.PI) / 180);
  let walked = 0;
  let best = { distance: Number.POSITIVE_INFINITY, along: from };
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const length = haversineMeters(a, b);
    const [ex, ey] = [(b.lng - a.lng) * kx, b.lat - a.lat];
    const squared = ex * ex + ey * ey;
    const raw = squared === 0 ? 0 : ((position.lng - a.lng) * kx * ex + (position.lat - a.lat) * ey) / squared;
    const t = Math.max(0, Math.min(1, raw));
    const along = walked + length * t;
    const distance = haversineMeters(position, { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
    if (along >= from - 1 && distance < best.distance) best = { distance, along };
    walked += length;
  }
  return Math.max(from, best.along);
}
