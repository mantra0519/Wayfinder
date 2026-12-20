export type FailureKind =
  | "timeout"
  | "rate_limited"
  | "unavailable"
  | "invalid_request"
  | "invalid_response"
  | "unauthorized"
  | "circuit_open";

const RETRYABLE: ReadonlySet<FailureKind> = new Set(["timeout", "rate_limited", "unavailable"]);

export class DependencyError extends Error {
  constructor(
    readonly dependency: string,
    readonly kind: FailureKind,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "DependencyError";
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

export function failureKindForStatus(status: number): FailureKind {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 429) return "rate_limited";
  if (status === 408 || status === 504) return "timeout";
  if (status >= 500) return "unavailable";
  return "invalid_request";
}
