import type { Request, RequestHandler } from 'express';
import { HttpError } from '../../common/errors/http-error.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { principalSelect, sessionDigest, verifyCsrf } from './auth.service.js';

export function trustOrigin(request: Request, origins: readonly string[]) {
  const origin = request.get('Origin');
  if (origin !== undefined && !origins.includes(origin))
    throw new HttpError('FORBIDDEN');
  if (request.get('Sec-Fetch-Site') === 'cross-site' && !origin)
    throw new HttpError('FORBIDDEN');
}

function readSessionToken(request: Request, cookieName: string) {
  const prefix = `${cookieName}=`;
  const cookies =
    request.headers.cookie?.split(';').map((cookie) => cookie.trim()) ?? [];
  const candidates = cookies.filter((cookie) => cookie.startsWith(prefix));
  const token =
    candidates.length === 1 ? candidates[0]?.slice(prefix.length) : undefined;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new HttpError('UNAUTHENTICATED');
  return token;
}

export function authenticate(
  db: PrismaClient,
  cookieName: string,
  origins: readonly string[],
): RequestHandler {
  return async (request, response, next) => {
    const token = readSessionToken(request, cookieName);
    const session = await db.adminSession.findUnique({
      where: { digest: sessionDigest(token) },
      select: { expiresAt: true, admin: { select: principalSelect } },
    });
    if (
      !session ||
      session.expiresAt <= new Date() ||
      session.admin.status !== 'ACTIVE'
    ) {
      throw new HttpError('UNAUTHENTICATED');
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      trustOrigin(request, origins);
      if (!verifyCsrf(token, request.get('X-CSRF-Token')))
        throw new HttpError('FORBIDDEN');
    }
    response.locals.admin = {
      id: session.admin.id,
      displayName: session.admin.displayName,
      role: session.admin.role,
      branches: session.admin.branches,
    };
    response.locals.session = { token, expiresAt: session.expiresAt };
    next();
  };
}
