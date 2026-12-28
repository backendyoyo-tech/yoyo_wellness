import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import { email, title } from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import { hashPassword, verifyPassword } from './password.js';

export const sessionLifetime = 8 * 60 * 60 * 1000;
export const newPassword = z.string().min(14).max(128);
export const loginInput = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});
export const accountIdentity = z.strictObject({
  email,
  displayName: title,
  password: newPassword,
});

export const principalSelect = {
  id: true,
  displayName: true,
  role: true,
  status: true,
  branches: { select: { branchId: true } },
} as const;

function digest(value: string) {
  return createHash('sha256').update(value).digest('base64url');
}

export function sessionDigest(token: string) {
  return digest(`session:${token}`);
}

export function csrfToken(token: string) {
  return digest(`csrf:${token}`);
}

export function verifyCsrf(token: string, provided: string | undefined) {
  const expected = Buffer.from(csrfToken(token));
  const actual = Buffer.from(provided ?? '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function login(
  db: PrismaClient,
  input: z.infer<typeof loginInput>,
  requestId?: string,
) {
  const identifier = digest(`login:${input.email}`);
  const attempts = await db.$queryRaw<{ attempts: number }[]>`
    INSERT INTO "LoginAttempt" ("identifier", "attempts", "windowEnds")
    VALUES (${identifier}, 1, CURRENT_TIMESTAMP + interval '15 minutes')
    ON CONFLICT ("identifier") DO UPDATE
    SET "attempts" = CASE WHEN "LoginAttempt"."windowEnds" <= CURRENT_TIMESTAMP THEN 1
      ELSE LEAST("LoginAttempt"."attempts" + 1, 6) END,
      "windowEnds" = CASE WHEN "LoginAttempt"."windowEnds" <= CURRENT_TIMESTAMP
        THEN EXCLUDED."windowEnds" ELSE "LoginAttempt"."windowEnds" END
    RETURNING "attempts"`;

  if ((attempts[0]?.attempts ?? 6) > 5) throw new HttpError('RATE_LIMITED');
  const admin = await db.adminAccount.findUnique({
    where: { email: input.email },
    select: { ...principalSelect, passwordHash: true },
  });
  const validPassword = await verifyPassword(
    input.password,
    admin?.passwordHash,
  );

  if (!validPassword || !admin || admin.status !== 'ACTIVE') {
    await audit(
      db,
      { requestId },
      'AUTH_LOGIN_FAILED',
      'AdminAccount',
      admin?.id,
    );
    throw new HttpError('UNAUTHENTICATED');
  }

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + sessionLifetime);
  await db.$transaction(async (tx) => {
    await tx.adminSession.deleteMany({
      where: { adminId: admin.id, expiresAt: { lte: new Date() } },
    });
    await tx.adminSession.create({
      data: { digest: sessionDigest(token), adminId: admin.id, expiresAt },
    });
    await tx.loginAttempt.deleteMany({ where: { identifier } });
    await audit(
      tx,
      { adminId: admin.id, requestId },
      'AUTH_LOGIN',
      'AdminAccount',
      admin.id,
    );
  });
  const { id, displayName, role, branches } = admin;
  return { token, expiresAt, admin: { id, displayName, role, branches } };
}

export async function bootstrapAdmin(
  db: PrismaClient,
  input: z.infer<typeof accountIdentity>,
) {
  const passwordHash = await hashPassword(input.password);
  return db.$transaction(
    async (tx) => {
      if (await tx.adminAccount.count()) throw new HttpError('CONFLICT');
      const admin = await tx.adminAccount.create({
        data: {
          email: input.email,
          displayName: input.displayName,
          role: 'SUPER_ADMIN',
          passwordHash,
        },
        select: { id: true },
      });
      await audit(
        tx,
        { adminId: admin.id },
        'ADMIN_BOOTSTRAP',
        'AdminAccount',
        admin.id,
      );
      return admin;
    },
    { isolationLevel: 'Serializable' },
  );
}
