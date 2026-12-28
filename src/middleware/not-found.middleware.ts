import type { RequestHandler } from 'express';
import { HttpError } from '../common/errors/http-error.js';

export const notFoundMiddleware: RequestHandler = (
  _request,
  _response,
  next,
) => {
  next(new HttpError('NOT_FOUND'));
};
