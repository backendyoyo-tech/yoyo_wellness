import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { RequestHandler } from 'express';

export const requestLogger: RequestHandler = (request, response, next) => {
  const requestId = randomUUID();
  const startedAt = performance.now();
  response.setHeader('X-Request-Id', requestId);

  response.once('close', () => {
    console.info(
      JSON.stringify({
        event: 'http_request',
        requestId,
        method: request.method,
        status: response.headersSent ? response.statusCode : null,
        durationMs: Math.round(performance.now() - startedAt),
        completed: response.writableFinished,
      }),
    );
  });

  next();
};
