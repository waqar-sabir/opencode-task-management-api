import type { RequestHandler } from "express";
import { AppError } from "../errors.js";
export interface RateLimitOptions {
  readonly enabled: boolean;
  readonly max: number;
  readonly windowMs: number;
  readonly now?: () => number;
}
export function rateLimit({
  enabled,
  max,
  windowMs,
  now = Date.now,
}: RateLimitOptions): RequestHandler {
  const buckets = new Map<string, { count: number; reset: number }>();
  let nextCleanup = 0;
  return (request, response, next) => {
    if (!enabled) {
      next();
      return;
    }
    const time = now();
    if (time >= nextCleanup) {
      for (const [key, bucket] of buckets)
        if (bucket.reset <= time) buckets.delete(key);
      nextCleanup = time + windowMs;
    }
    const key = request.ip ?? request.socket.remoteAddress ?? "unknown";
    let bucket = buckets.get(key);
    if (!bucket || bucket.reset <= time) {
      bucket = { count: 0, reset: time + windowMs };
      buckets.set(key, bucket);
    }
    if (bucket.count >= max) {
      response.set(
        "Retry-After",
        String(Math.max(1, Math.ceil((bucket.reset - time) / 1000))),
      );
      next(new AppError("RATE_LIMITED", "Too many requests"));
      return;
    }
    bucket.count++;
    next();
  };
}
