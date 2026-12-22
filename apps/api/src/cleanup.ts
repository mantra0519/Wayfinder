import type { TripStore } from "@wayfinder/db";
import type { Logger } from "@wayfinder/observability";

export const CLEANUP_EVERY_MS = 60 * 60_000;

/**
 * Removes expired proposals, sessions and confirm keys now and then every hour. A failure is logged
 * and tried again next time; it never stops the API. Returns a function that stops it.
 */
export function startCleanup(store: Pick<TripStore, "deleteExpired">, logger: Logger, everyMs = CLEANUP_EVERY_MS): () => void {
  const run = async () => {
    try {
      const removed = await store.deleteExpired();
      if (removed.proposals + removed.sessions + removed.keys > 0) {
        logger.info({ proposals: removed.proposals, endedSignIns: removed.sessions, confirmKeys: removed.keys }, "expired data removed");
      }
    } catch (error) {
      logger.warn({ reason: error instanceof Error ? error.message : "unknown" }, "could not remove expired data; will try again");
    }
  };
  void run();
  const timer = setInterval(() => void run(), everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
