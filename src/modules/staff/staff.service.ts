import type { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import { existing, requireChanged } from '../../common/utils/http.js';
import { overlappingWindow } from '../../common/utils/scheduling.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import type {
  scheduleInput,
  staffInput,
  staffUpdate,
  timeOffInput,
} from './staff.validation.js';

type Actor = ReturnType<typeof actor>;

export const staffRelations = {
  services: { orderBy: { serviceId: 'asc' }, select: { serviceId: true } },
  schedules: {
    orderBy: { branchId: 'asc' },
    select: { branchId: true, active: true, version: true },
  },
} satisfies Prisma.StaffMemberInclude;

export const scheduleRelations = {
  staff: {
    select: { id: true, displayName: true, jobTitle: true, status: true },
  },
  branch: { select: { id: true, timeZone: true } },
  shifts: {
    orderBy: [{ day: 'asc' }, { startMinute: 'asc' }],
    include: { breaks: { orderBy: { startMinute: 'asc' } } },
  },
} satisfies Prisma.StaffBranchScheduleInclude;

const skillRecords = (serviceIds: string[]) =>
  serviceIds.map((serviceId) => ({ serviceId }));

export function createStaff(
  db: PrismaClient,
  { serviceIds, ...input }: z.infer<typeof staffInput>,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    const staff = await tx.staffMember.create({
      data: { ...input, services: { create: skillRecords(serviceIds) } },
      include: staffRelations,
    });
    await audit(tx, by, 'STAFF_CREATE', 'StaffMember', staff.id);
    return staff;
  });
}

async function changeStaffVersion(
  tx: Prisma.TransactionClient,
  id: string,
  version: number,
  update: {
    displayName?: string;
    jobTitle?: string | null;
    status?: z.infer<typeof staffInput>['status'];
  } = {},
) {
  existing(
    await tx.staffMember.findUnique({ where: { id }, select: { id: true } }),
  );
  const result = await tx.staffMember.updateMany({
    where: { id, version },
    data: { ...update, version: { increment: 1 } },
  });
  requireChanged(result.count);
}

export function updateStaff(
  db: PrismaClient,
  id: string,
  { version, serviceIds, ...input }: z.infer<typeof staffUpdate>,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    await changeStaffVersion(tx, id, version, input);
    await tx.staffService.deleteMany({ where: { staffId: id } });
    await tx.staffService.createMany({
      data: skillRecords(serviceIds).map((item) => ({ ...item, staffId: id })),
    });
    await audit(tx, by, 'STAFF_UPDATE', 'StaffMember', id);
    return tx.staffMember.findUniqueOrThrow({
      where: { id },
      include: staffRelations,
    });
  });
}

export function assignStaff(
  db: PrismaClient,
  staffId: string,
  branchId: string,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    const record = await tx.staffBranchSchedule.create({
      data: { staffId, branchId },
      include: scheduleRelations,
    });
    await audit(tx, by, 'STAFF_BRANCH_ASSIGN', 'StaffMember', staffId);
    return record;
  });
}

export function replaceSchedule(
  db: PrismaClient,
  staffId: string,
  branchId: string,
  input: z.infer<typeof scheduleInput>,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    const assignment = { staffId, branchId };
    existing(
      await tx.staffBranchSchedule.findUnique({
        where: { staffId_branchId: assignment },
        select: { staffId: true },
      }),
    );
    const result = await tx.staffBranchSchedule.updateMany({
      where: { ...assignment, version: input.version },
      data: { active: input.active, version: { increment: 1 } },
    });
    requireChanged(result.count);
    await tx.staffShift.deleteMany({ where: assignment });
    const schedule = await tx.staffBranchSchedule.update({
      where: { staffId_branchId: assignment },
      data: {
        shifts: {
          create: input.shifts.map(({ breaks, ...shift }) => ({
            ...shift,
            breaks: { create: breaks },
          })),
        },
      },
      include: scheduleRelations,
    });
    await audit(tx, by, 'STAFF_SCHEDULE_UPDATE', 'StaffMember', staffId);
    return schedule;
  });
}

export function recordTimeOff(
  db: PrismaClient,
  staffId: string,
  { version, ...window }: z.infer<typeof timeOffInput>,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    await changeStaffVersion(tx, staffId, version);
    const overlap = await tx.staffTimeOff.findFirst({
      where: { staffId, ...overlappingWindow(window) },
      select: { id: true },
    });
    if (overlap) throw new HttpError('CONFLICT');
    const timeOff = await tx.staffTimeOff.create({
      data: { staffId, ...window },
    });
    await audit(tx, by, 'STAFF_TIME_OFF_ADD', 'StaffMember', staffId);
    return { timeOff, staffVersion: version + 1 };
  });
}

export function cancelTimeOff(
  db: PrismaClient,
  staffId: string,
  id: string,
  version: number,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    await changeStaffVersion(tx, staffId, version);
    const result = await tx.staffTimeOff.updateMany({
      where: { id, staffId, cancelledAt: null },
      data: { cancelledAt: new Date() },
    });
    requireChanged(result.count);
    await audit(tx, by, 'STAFF_TIME_OFF_CANCEL', 'StaffMember', staffId);
    const timeOff = await tx.staffTimeOff.findUniqueOrThrow({ where: { id } });
    return { timeOff, staffVersion: version + 1 };
  });
}
