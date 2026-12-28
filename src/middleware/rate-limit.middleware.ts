import type { RequestHandler } from 'express';
import { HttpError } from '../common/errors/http-error.js';

export function rateLimit(limit: number, windowMs: number): RequestHandler {
  const counters = new Map<string, number>();
  let resetAt = Date.now() + windowMs;

  return (request, response, next) => {
    const now = Date.now();
    if (now >= resetAt) {
      counters.clear();
      resetAt = now + windowMs;
    }
    const key = request.ip ?? 'unknown';
    const count = counters.get(key) ?? 0;
    if (count >= limit || (count === 0 && counters.size >= 10_000)) {
      response.setHeader('Retry-After', Math.ceil((resetAt - now) / 1000));
      throw new HttpError('RATE_LIMITED');
    }
    counters.set(key, count + 1);
    next();
  };
}
