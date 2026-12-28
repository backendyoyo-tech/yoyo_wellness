import { createHash } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import {
  email,
  id,
  phone,
  requireChanged,
  title,
  version,
} from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';

export const intakeInput = z
  .strictObject({
    kind: z.enum(['GENERAL', 'COMPLAINT', 'FEEDBACK']),
    name: title,
    email: email.nullable().default(null),
    phone: phone.nullable().default(null),
    message: z.string().trim().min(1).max(4000),
    branchId: id.nullable().default(null),
  })
  .refine((input) => input.email !== null || input.phone !== null);

export const triageInput = z.strictObject({
  version,
  status: z.enum(['NEW', 'IN_PROGRESS', 'RESOLVED']),
  assignedId: id.nullable(),
});

export const enquiryDetails = {
  id: true,
  kind: true,
  status: true,
  name: true,
  email: true,
  phone: true,
  message: true,
  branchId: true,
  assignedId: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
} as const;

export function submitEnquiry(
  db: PrismaClient,
  input: z.infer<typeof intakeInput>,
  submissionKey: string | undefined,
) {
  const submissionHash = submissionKey
    ? createHash('sha256').update(JSON.stringify(input)).digest('hex')
    : undefined;
  return db.$transaction(async (tx) => {
    if (submissionKey) {
      const previous = await tx.enquiry.findUnique({
        where: { submissionKey },
        select: { submissionHash: true },
      });
      if (previous) {
        if (previous.submissionHash !== submissionHash)
          throw new HttpError('CONFLICT');
        return false;
      }
    }

    if (
      input.branchId &&
      !(await tx.branch.findUnique({
        where: { id: input.branchId, status: 'ACTIVE' },
        select: { id: true },
      }))
    ) {
      throw new HttpError('INVALID_REQUEST');
    }

    if (!submissionKey) {
      await tx.enquiry.create({ data: input, select: { id: true } });
      return true;
    }

    const result = await tx.enquiry.createMany({
      data: { ...input, submissionKey, submissionHash },
      skipDuplicates: true,
    });
    if (result.count === 1) return true;
    const previous = await tx.enquiry.findUniqueOrThrow({
      where: { submissionKey },
      select: { submissionHash: true },
    });
    if (previous.submissionHash !== submissionHash)
      throw new HttpError('CONFLICT');
    return false;
  });
}

export function triageEnquiry(
  db: PrismaClient,
  id: string,
  { version, assignedId, status }: z.infer<typeof triageInput>,
  by: ReturnType<typeof actor>,
) {
  return db.$transaction(async (tx) => {
    if (
      assignedId &&
      !(await tx.adminAccount.findUnique({
        where: {
          id: assignedId,
          status: 'ACTIVE',
          role: { in: ['SUPER_ADMIN', 'BUSINESS_MANAGER', 'CUSTOMER_SUPPORT'] },
        },
        select: { id: true },
      }))
    )
      throw new HttpError('INVALID_REQUEST');

    const enquiry = await tx.enquiry.findUniqueOrThrow({
      where: { id },
      select: { resolvedAt: true },
    });
    const changed = await tx.enquiry.updateMany({
      where: { id, version },
      data: {
        status,
        assignedId,
        version: { increment: 1 },
        resolvedAt:
          status === 'RESOLVED' ? (enquiry.resolvedAt ?? new Date()) : null,
      },
    });
    requireChanged(changed.count);
    await audit(tx, by, 'ENQUIRY_TRIAGE', 'Enquiry', id);
    return tx.enquiry.findUniqueOrThrow({
      where: { id },
      select: enquiryDetails,
    });
  });
}
