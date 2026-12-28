import type { z } from 'zod';
import { requireChanged } from '../../common/utils/http.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import type { branchInput, branchUpdate } from './branches.validation.js';

const schedules = {
  hours: {
    orderBy: [{ day: 'asc' }, { startMinute: 'asc' }],
    omit: { branchId: true },
  },
  holidays: { orderBy: { date: 'asc' }, omit: { branchId: true } },
} satisfies Prisma.BranchSelect;

export const publicBranch = {
  id: true,
  slug: true,
  name: true,
  address: true,
  email: true,
  phone: true,
  timeZone: true,
  ...schedules,
} as const;

export const adminBranch = {
  ...publicBranch,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const;

function scheduleData(holidays: z.infer<typeof branchInput>['holidays']) {
  return holidays.map(({ date, label }) => ({
    date: new Date(`${date}T00:00:00.000Z`),
    label,
  }));
}

export function createBranch(
  db: PrismaClient,
  { hours, holidays, ...input }: z.infer<typeof branchInput>,
  by: ReturnType<typeof actor>,
) {
  return db.$transaction(async (tx) => {
    const branch = await tx.branch.create({
      data: {
        ...input,
        hours: { create: hours },
        holidays: { create: scheduleData(holidays) },
      },
      select: adminBranch,
    });
    await audit(tx, by, 'BRANCH_CREATE', 'Branch', branch.id);
    return branch;
  });
}

export function updateBranch(
  db: PrismaClient,
  id: string,
  { version, hours, holidays, ...input }: z.infer<typeof branchUpdate>,
  by: ReturnType<typeof actor>,
) {
  return db.$transaction(async (tx) => {
    const changed = await tx.branch.updateMany({
      where: { id, version },
      data: { ...input, version: { increment: 1 } },
    });
    requireChanged(changed.count);
    await tx.branchHour.deleteMany({ where: { branchId: id } });
    await tx.branchHoliday.deleteMany({ where: { branchId: id } });
    await tx.branchHour.createMany({
      data: hours.map((hour) => ({ ...hour, branchId: id })),
    });
    await tx.branchHoliday.createMany({
      data: scheduleData(holidays).map((holiday) => ({
        ...holiday,
        branchId: id,
      })),
    });
    await audit(tx, by, 'BRANCH_UPDATE', 'Branch', id);
    return tx.branch.findUniqueOrThrow({ where: { id }, select: adminBranch });
  });
}
