import type { RequestHandler } from "express";
import { ApiError } from "../errors.ts";

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

/**
 * Fixed-window limit per signed-in user, in memory. Planning can call a paid model, so this caps
 * what one user can spend. One API instance is assumed; several would share a store such as Redis.
 */
export function rateLimitPerUser(options: RateLimitOptions): RequestHandler {
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  return (_req, res, next) => {
    const key = String(res.locals.userId ?? "anonymous");
    const t = now();
    let window = windows.get(key);
    if (!window || t - window.start >= options.windowMs) {
      window = { start: t, count: 0 };
      windows.set(key, window);
    }
    window.count++;
    if (window.count > options.limit) {
      const retryAfterSeconds = Math.ceil((window.start + options.windowMs - t) / 1000);
      res.setHeader("retry-after", String(retryAfterSeconds));
      return next(new ApiError("rate_limited", `Too many planning requests. Try again in ${retryAfterSeconds} s.`));
    }
    if (windows.size > 10_000) {
      for (const [k, w] of windows) if (t - w.start >= options.windowMs) windows.delete(k);
    }
    next();
  };
}
