import type { ErrorRequestHandler } from 'express';
import { HttpError } from '../common/errors/http-error.js';
import { Prisma } from '../generated/prisma/client.js';

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) {
    return error;
  }

  if (error instanceof Prisma.PrismaClientInitializationError)
    return new HttpError('NOT_READY');
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    switch (error.code) {
      case 'P1000':
      case 'P1001':
      case 'P1002':
      case 'P1017':
      case 'P2021':
      case 'P2022':
      case 'P2024':
        return new HttpError('NOT_READY');
      case 'P2002':
      case 'P2003':
      case 'P2014':
      case 'P2034':
        return new HttpError('CONFLICT');
      case 'P2025':
        return new HttpError('NOT_FOUND');
    }
  }

  if (typeof error === 'object' && error !== null && 'type' in error) {
    switch (error.type) {
      case 'entity.parse.failed':
      case 'request.aborted':
      case 'request.size.invalid':
        return new HttpError('INVALID_REQUEST');
      case 'entity.too.large':
        return new HttpError('PAYLOAD_TOO_LARGE');
      case 'encoding.unsupported':
      case 'charset.unsupported':
        return new HttpError('UNSUPPORTED_MEDIA_TYPE');
    }
  }

  return new HttpError('INTERNAL_ERROR');
}

export const errorMiddleware: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  next,
) => {
  if (response.headersSent) {
    next(new Error('Request failed after response headers were sent.'));
    return;
  }

  const { status, code, message } = toHttpError(error);

  if (status === 500) {
    console.error(
      JSON.stringify({
        event: 'request_error',
        requestId: response.getHeader('X-Request-Id'),
        code,
      }),
    );
  }

  response.status(status).json({ success: false, error: { code, message } });
};
