import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors/http-error.js';

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError('INVALID_REQUEST');
  return result.data;
}

export const id = z.cuid();
export const slug = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const title = z.string().trim().min(1).max(200);
export const email = z
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());
export const phone = z.string().trim().min(5).max(40);
export const version = z.number().int().min(1).max(2_147_483_646);
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  order: z.enum(['asc', 'desc']).default('asc'),
});

export function pagination(query: z.infer<typeof pageQuery>) {
  return { skip: (query.page - 1) * query.limit, take: query.limit };
}

export function sendPage(
  response: Response,
  items: unknown[],
  total: number,
  query: z.infer<typeof pageQuery>,
) {
  response.json({
    success: true,
    data: items,
    pagination: { page: query.page, limit: query.limit, total },
  });
}

export function send(response: Response, data: unknown, status = 200) {
  response.status(status).json({ success: true, data });
}

export function requestId(response: Response) {
  const value = response.getHeader('X-Request-Id');
  return typeof value === 'string' ? value : undefined;
}

export function requireJson(request: Request) {
  if (!request.is('application/json'))
    throw new HttpError('UNSUPPORTED_MEDIA_TYPE');
}

export function existing<T>(value: T | null): T {
  if (value === null) throw new HttpError('NOT_FOUND');
  return value;
}

export function requireChanged(count: number) {
  if (count !== 1) throw new HttpError('CONFLICT');
}

export function distinct<T>(items: T[], key: (item: T) => string) {
  return new Set(items.map(key)).size === items.length;
}
