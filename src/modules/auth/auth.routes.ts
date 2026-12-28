import { Router } from 'express';
import {
  parse,
  requestId,
  requireJson,
  send,
} from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import { audit } from '../audit/audit.service.js';
import { actor, getPrincipal } from './authorization.js';
import { authenticate, trustOrigin } from './auth.middleware.js';
import {
  csrfToken,
  login,
  loginInput,
  sessionDigest,
  sessionLifetime,
} from './auth.service.js';

export function createAuthRouter(
  db: PrismaClient,
  secure: boolean,
  origins: readonly string[],
) {
  const router = Router();
  const cookieName = secure ? '__Host-yoyo_admin' : 'yoyo_admin';
  const cookie = {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/',
  } as const;
  const protection = authenticate(db, cookieName, origins);

  router.post('/login', rateLimit(30, 60_000), async (request, response) => {
    trustOrigin(request, origins);
    requireJson(request);
    const { token, admin, expiresAt } = await login(
      db,
      parse(loginInput, request.body),
      requestId(response),
    );
    response.cookie(cookieName, token, { ...cookie, maxAge: sessionLifetime });
    send(response, { admin, expiresAt, csrfToken: csrfToken(token) });
  });

  router.get('/session', protection, (_request, response) => {
    const { token, expiresAt } = response.locals.session as {
      token: string;
      expiresAt: Date;
    };
    send(response, {
      admin: getPrincipal(response),
      expiresAt,
      csrfToken: csrfToken(token),
    });
  });

  router.post('/logout', protection, async (_request, response) => {
    const { token } = response.locals.session as { token: string };
    await db.$transaction(async (tx) => {
      await tx.adminSession.deleteMany({
        where: { digest: sessionDigest(token) },
      });
      await audit(
        tx,
        actor(response),
        'AUTH_LOGOUT',
        'AdminAccount',
        getPrincipal(response).id,
      );
    });
    response.clearCookie(cookieName, cookie);
    response.status(204).end();
  });

  return { router, protection };
}
