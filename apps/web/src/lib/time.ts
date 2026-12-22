/** Every time on screen is shown in the trip's time zone, not the browser's. */
export function clock(iso: string, timeZone: string): string {
  // Same 12-hour form as the explanations the API writes. The space is a plain one everywhere.
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s/g, " ");
}

export function zoneName(timeZone: string, at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, timeZoneName: "long" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? timeZone;
}

export function dayAndTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s/g, " ");
}

export function minutesBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
}

export function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

export function distance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`;
}

/** Minutes the zone is ahead of UTC at that moment (St. John's in winter: -210). */
function offsetMinutes(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    }).formatToParts(at).map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  const local = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return Math.round((local - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** "17:30" typed in a form: the next time the clock in that zone shows it, as ISO with its offset. */
export function nextTime(hhmm: string, timeZone: string, now: Date): string {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) throw new Error("expected HH:MM");
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  const localNow = new Date(now.getTime() + offsetMinutes(now, timeZone) * 60_000);
  for (const addDays of [0, 1]) {
    const wall = Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate() + addDays, hour, minute);
    // The offset can differ on the target day (clock change), so it is read there, not now.
    const offset = offsetMinutes(new Date(wall - offsetMinutes(now, timeZone) * 60_000), timeZone);
    if (wall - offset * 60_000 > now.getTime()) return withOffset(wall, offset);
  }
  throw new Error("unreachable: tomorrow is always later than now");
}

function withOffset(wall: number, offset: number): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const size = Math.abs(offset);
  return `${new Date(wall).toISOString().slice(0, 19)}${offset < 0 ? "-" : "+"}${two(Math.floor(size / 60))}:${two(size % 60)}`;
}
