import { overlappingWindow } from '../../common/utils/scheduling.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { AvailabilityQuery } from './availability.validation.js';
import {
  branchLocalSpans,
  coversSpans,
  minuteMs,
  workingIntervals,
} from './local-window.js';
import { loadOffering, type OfferingBlocker } from './offering.js';

type Blocker =
  | OfferingBlocker
  | 'BRANCH_HOLIDAY'
  | 'OUTSIDE_BRANCH_HOURS'
  | 'NO_ELIGIBLE_STAFF'
  | 'NO_ELIGIBLE_ROOM';

export async function evaluateAvailability(
  tx: Prisma.TransactionClient,
  query: AvailabilityQuery,
  includeAppointments: boolean,
  movingAppointmentId?: string,
) {
  const {
    branchId,
    serviceId,
    variantId,
    startsAt,
    partySize,
    staffId,
    roomId,
  } = query;
  const offering = await loadOffering(tx, query);
  const { branch, durationMinutes } = offering;
  const endsAt = new Date(startsAt.getTime() + durationMinutes * minuteMs);
  const window = { startsAt, endsAt };
  const blockers: Blocker[] = [...offering.blockers];
  const eligibleStaffIds: string[] = [];
  const eligibleRoomIds: string[] = [];
  const result = {
    branchId,
    serviceId,
    variantId: variantId ?? null,
    variantName: offering.variantName,
    partySize,
    timeZone: branch.timeZone,
    ...window,
    durationMinutes,
    blockers,
    eligibleStaffIds,
    eligibleRoomIds,
  };

  if (blockers.length) return { ...result, available: false };

  const localSpans = branchLocalSpans(startsAt, endsAt, branch.timeZone);
  const dates = [...new Set(localSpans.map(({ date }) => date))].map(
    (date) => new Date(date + 'T00:00:00Z'),
  );
  const holiday = await tx.branchHoliday.findFirst({
    where: { branchId, date: { in: dates } },
    select: { date: true },
  });
  if (holiday) blockers.push('BRANCH_HOLIDAY');
  if (!coversSpans(branch.hours, localSpans))
    blockers.push('OUTSIDE_BRANCH_HOURS');
  if (blockers.length) return { ...result, available: false };

  const overlap = overlappingWindow(window);
  const appointmentOverlap = {
    id: movingAppointmentId ? { not: movingAppointmentId } : undefined,
    startsAt: overlap.startsAt,
    endsAt: overlap.endsAt,
  };
  const relevantDays = [...new Set(localSpans.map(({ day }) => day))];
  const staff = await tx.staffBranchSchedule.findMany({
    where: {
      branchId,
      staffId,
      active: true,
      staff: {
        status: 'ACTIVE',
        services: { some: { serviceId } },
        timeOff: { none: overlap },
        ...(includeAppointments
          ? { appointments: { none: appointmentOverlap } }
          : {}),
      },
    },
    select: {
      staffId: true,
      shifts: {
        where: { day: { in: relevantDays } },
        select: {
          day: true,
          startMinute: true,
          endMinute: true,
          breaks: { select: { startMinute: true, endMinute: true } },
        },
      },
    },
    orderBy: { staffId: 'asc' },
  });
  for (const candidate of staff) {
    if (coversSpans(workingIntervals(candidate.shifts), localSpans))
      eligibleStaffIds.push(candidate.staffId);
  }
  if (eligibleStaffIds.length === 0) blockers.push('NO_ELIGIBLE_STAFF');

  const rooms = await tx.room.findMany({
    where: {
      branchId,
      id: roomId,
      status: 'ACTIVE',
      cleaningStatus: 'READY',
      capacity: { gte: partySize },
      blocks: { none: overlap },
      ...(includeAppointments
        ? { appointments: { none: appointmentOverlap } }
        : {}),
    },
    select: {
      id: true,
      equipment: { select: { code: true, quantity: true } },
    },
    orderBy: { id: 'asc' },
  });
  for (const room of rooms) {
    const quantities = new Map(
      room.equipment.map(({ code, quantity }) => [code, quantity]),
    );
    if (
      offering.requirements.every(
        ({ code, quantity }) => (quantities.get(code) ?? 0) >= quantity,
      )
    ) {
      eligibleRoomIds.push(room.id);
    }
  }
  if (eligibleRoomIds.length === 0) blockers.push('NO_ELIGIBLE_ROOM');
  return { ...result, available: blockers.length === 0 };
}

export function checkAvailability(
  db: PrismaClient,
  query: AvailabilityQuery,
  includeAppointments = false,
) {
  return db.$transaction(
    (tx) => evaluateAvailability(tx, query, includeAppointments),
    { isolationLevel: 'RepeatableRead', timeout: 15_000 },
  );
}
