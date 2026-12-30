import type { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import { existing } from '../../common/utils/http.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import { evaluateAvailability } from '../availability/availability.service.js';
import { bookInTransaction } from './appointments.service.js';
import type { rescheduleAppointmentInput } from './appointments.validation.js';

export const rescheduleView = {
  id: true,
  appointmentId: true,
  version: true,
  actorId: true,
  createdAt: true,
  previousStaffId: true,
  previousRoomId: true,
  previousStartsAt: true,
  previousEndsAt: true,
  nextStaffId: true,
  nextRoomId: true,
  nextStartsAt: true,
  nextEndsAt: true,
} satisfies Prisma.AppointmentRescheduleSelect;

export function rescheduleEvent(
  move: Prisma.AppointmentRescheduleGetPayload<{
    select: typeof rescheduleView;
  }>,
) {
  return {
    id: move.id,
    appointmentId: move.appointmentId,
    type: 'APPOINTMENT_RESCHEDULED' as const,
    version: move.version,
    actorId: move.actorId,
    at: move.createdAt,
    previous: {
      staffId: move.previousStaffId,
      roomId: move.previousRoomId,
      startsAt: move.previousStartsAt,
      endsAt: move.previousEndsAt,
    },
    next: {
      staffId: move.nextStaffId,
      roomId: move.nextRoomId,
      startsAt: move.nextStartsAt,
      endsAt: move.nextEndsAt,
    },
  };
}

export function rescheduleAppointment(
  db: PrismaClient,
  appointmentId: string,
  input: z.infer<typeof rescheduleAppointmentInput>,
  idempotencyKey: string,
  branchIds: readonly string[] | undefined,
  by: ReturnType<typeof actor>,
) {
  return bookInTransaction(db, async (tx) => {
    const current = existing(
      await tx.appointment.findFirst({
        where: {
          id: appointmentId,
          request: { branchId: branchIds ? { in: [...branchIds] } : undefined },
        },
        select: {
          version: true,
          status: true,
          staffId: true,
          roomId: true,
          startsAt: true,
          endsAt: true,
          request: {
            select: {
              branchId: true,
              serviceId: true,
              variantId: true,
              variantName: true,
              durationMinutes: true,
              partySize: true,
            },
          },
        },
      }),
    );
    const { version, staffId, roomId, startsAt } = input;
    const replay = await tx.appointmentReschedule.findUnique({
      where: {
        appointmentId_idempotencyKey: { appointmentId, idempotencyKey },
      },
      select: rescheduleView,
    });
    if (replay) {
      if (
        replay.version !== version + 1 ||
        replay.nextStaffId !== staffId ||
        replay.nextRoomId !== roomId ||
        replay.nextStartsAt.getTime() !== startsAt.getTime()
      )
        throw new HttpError('CONFLICT');
      return { event: rescheduleEvent(replay), created: false };
    }

    if (current.version !== version || current.status !== 'ALLOCATED')
      throw new HttpError('CONFLICT');
    if (
      current.staffId === staffId &&
      current.roomId === roomId &&
      current.startsAt.getTime() === startsAt.getTime()
    )
      throw new HttpError('INVALID_REQUEST');
    const {
      branchId,
      serviceId,
      variantId,
      variantName,
      durationMinutes,
      partySize,
    } = current.request;
    if (variantName !== null && variantId === null)
      throw new HttpError('CONFLICT');

    const availability = await evaluateAvailability(
      tx,
      {
        branchId,
        serviceId,
        variantId: variantId ?? undefined,
        startsAt,
        staffId,
        roomId,
        partySize,
      },
      true,
      appointmentId,
    );
    if (
      !availability.available ||
      availability.durationMinutes !== durationMinutes
    )
      throw new HttpError('CONFLICT');

    const endsAt = availability.endsAt;
    // A parameterized update exposes the PostgreSQL exclusion SQLSTATE if a concurrent booking wins.
    const changed = await tx.$executeRaw`
        UPDATE "Appointment" SET "staffId" = ${staffId}, "roomId" = ${roomId},
          "startsAt" = ${startsAt}, "endsAt" = ${endsAt}, "version" = "version" + 1
        WHERE "id" = ${appointmentId} AND "version" = ${version} AND "status" = 'ALLOCATED'`;
    if (changed !== 1) return null;

    const move = await tx.appointmentReschedule.create({
      data: {
        appointmentId,
        version: version + 1,
        idempotencyKey,
        actorId: by.adminId,
        previousStaffId: current.staffId,
        previousRoomId: current.roomId,
        previousStartsAt: current.startsAt,
        previousEndsAt: current.endsAt,
        nextStaffId: staffId,
        nextRoomId: roomId,
        nextStartsAt: startsAt,
        nextEndsAt: endsAt,
      },
      select: rescheduleView,
    });
    await audit(tx, by, 'APPOINTMENT_RESCHEDULE', 'Appointment', appointmentId);
    return { event: rescheduleEvent(move), created: true };
  });
}
