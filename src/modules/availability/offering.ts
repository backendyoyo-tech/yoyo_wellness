import { existing } from '../../common/utils/http.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AvailabilityQuery } from './availability.validation.js';

export type OfferingBlocker =
  'BRANCH_INACTIVE' | 'SERVICE_UNPUBLISHED' | 'SERVICE_NOT_OFFERED';

export async function loadOffering(
  tx: Prisma.TransactionClient,
  {
    branchId,
    serviceId,
    variantId,
  }: Pick<AvailabilityQuery, 'branchId' | 'serviceId' | 'variantId'>,
) {
  const branch = existing(
    await tx.branch.findUnique({
      where: { id: branchId },
      select: {
        timeZone: true,
        status: true,
        hours: { select: { day: true, startMinute: true, endMinute: true } },
      },
    }),
  );
  const service = existing(
    await tx.service.findUnique({
      where: { id: serviceId },
      select: {
        durationMinutes: true,
        status: true,
        branches: { where: { branchId }, select: { branchId: true } },
        requirements: { select: { code: true, quantity: true } },
      },
    }),
  );
  const variant =
    variantId === undefined
      ? null
      : existing(
          await tx.serviceVariant.findUnique({
            where: { id: variantId, serviceId },
            select: { name: true, durationMinutes: true },
          }),
        );
  const blockers: OfferingBlocker[] = [];
  if (branch.status !== 'ACTIVE') blockers.push('BRANCH_INACTIVE');
  if (service.status !== 'PUBLISHED') blockers.push('SERVICE_UNPUBLISHED');
  if (service.branches.length === 0) blockers.push('SERVICE_NOT_OFFERED');
  return {
    branch,
    blockers,
    requirements: service.requirements,
    durationMinutes: variant?.durationMinutes ?? service.durationMinutes,
    variantName: variant?.name ?? null,
  };
}
