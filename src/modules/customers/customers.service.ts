import type { z } from 'zod';
import { existing, requireChanged } from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import type {
  consentInput,
  customerInput,
  customerUpdate,
} from './customers.validation.js';

export const customerView = {
  id: true,
  displayName: true,
  email: true,
  phone: true,
  emailVerifiedAt: true,
  phoneVerifiedAt: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function createCustomer(
  db: PrismaClient,
  input: z.infer<typeof customerInput>,
  by: ReturnType<typeof actor>,
) {
  return db.$transaction(async (tx) => {
    const profile = await tx.customer.create({
      data: input,
      select: customerView,
    });
    await audit(tx, by, 'CUSTOMER_CREATE', 'Customer', profile.id);
    return profile;
  });
}

export function updateCustomer(
  db: PrismaClient,
  id: string,
  { version, ...input }: z.infer<typeof customerUpdate>,
  by: ReturnType<typeof actor>,
) {
  return db.$transaction(async (tx) => {
    const current = existing(
      await tx.customer.findUnique({
        where: { id },
        select: { email: true, phone: true },
      }),
    );
    const updated = await tx.customer.updateMany({
      where: { id, version },
      data: {
        ...input,
        emailVerifiedAt: input.email === current.email ? undefined : null,
        phoneVerifiedAt: input.phone === current.phone ? undefined : null,
        version: { increment: 1 },
      },
    });
    requireChanged(updated.count);
    await audit(tx, by, 'CUSTOMER_UPDATE', 'Customer', id);
    return tx.customer.findUniqueOrThrow({
      where: { id },
      select: customerView,
    });
  });
}

export function recordCustomerConsent(
  db: PrismaClient,
  id: string,
  { version, ...input }: z.infer<typeof consentInput>,
  by: ReturnType<typeof actor>,
) {
  return db.$transaction(async (tx) => {
    existing(
      await tx.customer.findUnique({ where: { id }, select: { id: true } }),
    );
    const updated = await tx.customer.updateMany({
      where: { id, version },
      data: { version: { increment: 1 } },
    });
    requireChanged(updated.count);
    const event = await tx.customerConsentEvent.create({
      data: {
        ...input,
        customerId: id,
        sequence: version + 1,
        recordedById: by.adminId,
      },
    });
    await audit(tx, by, `CUSTOMER_CONSENT_${input.action}`, 'Customer', id);
    return { event, customerVersion: version + 1 };
  });
}
