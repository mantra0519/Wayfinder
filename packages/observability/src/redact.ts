const SECRET_KEY_PATTERN = /(pass(word)?|secret|token|api[-_]?key|authorization|cookie|connection[-_]?string|database[-_]?url)/i;
const COORDINATE_KEYS = new Set(["lat", "lng", "latitude", "longitude"]);
const CONTACT_KEY_PATTERN = /^(email|phone|address)$/i;
const SECRET_VALUE_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z_-]{35}/g,
  /gsk_[0-9A-Za-z]{20,}/g,
  /sk-[0-9A-Za-z_-]{20,}/g,
  /postgres(ql)?:\/\/[^\s"']+/g,
];
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export const REDACTED = "[redacted]";
const COORDINATE_DECIMALS = 2;

export function redactString(value: string): string {
  let result = value;
  for (const pattern of SECRET_VALUE_PATTERNS) result = result.replace(pattern, REDACTED);
  return result.replace(EMAIL_PATTERN, REDACTED);
}

export function coarsenCoordinate(value: number): number {
  const factor = 10 ** COORDINATE_DECIMALS;
  return Math.round(value * factor) / factor;
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return REDACTED;
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value === null || typeof value !== "object") return value;

  const output: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (SECRET_KEY_PATTERN.test(key) || CONTACT_KEY_PATTERN.test(key)) {
      output[key] = REDACTED;
    } else if (COORDINATE_KEYS.has(key) && typeof inner === "number") {
      output[key] = coarsenCoordinate(inner);
    } else {
      output[key] = redact(inner, depth + 1);
    }
  }
  return output;
}
