import type { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import { existing } from '../../common/utils/http.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { AppointmentStatus } from '../../generated/prisma/enums.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import { bookInTransaction } from './appointments.service.js';
import type { appointmentTransitionInput } from './appointments.validation.js';

const allowedTransitions: Record<
  AppointmentStatus,
  readonly AppointmentStatus[]
> = {
  ALLOCATED: ['CHECKED_IN', 'NO_SHOW'],
  CHECKED_IN: ['IN_PROGRESS'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  NO_SHOW: [],
};

export const statusChangeView = {
  id: true,
  appointmentId: true,
  version: true,
  actorId: true,
  createdAt: true,
  previousStatus: true,
  nextStatus: true,
} satisfies Prisma.AppointmentStatusChangeSelect;

export function statusChangeEvent(
  change: Prisma.AppointmentStatusChangeGetPayload<{
    select: typeof statusChangeView;
  }>,
) {
  const { createdAt, ...event } = change;
  return {
    ...event,
    type: 'APPOINTMENT_STATUS_CHANGED' as const,
    at: createdAt,
  };
}

export function transitionAppointment(
  db: PrismaClient,
  appointmentId: string,
  { version, status }: z.infer<typeof appointmentTransitionInput>,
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
        select: { version: true, status: true },
      }),
    );

    const replay = await tx.appointmentStatusChange.findUnique({
      where: {
        appointmentId_idempotencyKey: { appointmentId, idempotencyKey },
      },
      select: statusChangeView,
    });
    if (replay) {
      if (replay.nextStatus !== status || replay.version !== version + 1)
        throw new HttpError('CONFLICT');
      return { event: statusChangeEvent(replay), created: false };
    }

    if (
      current.version !== version ||
      !allowedTransitions[current.status].includes(status)
    )
      throw new HttpError('CONFLICT');

    const changed = await tx.appointment.updateMany({
      where: { id: appointmentId, version, status: current.status },
      data: { status, version: { increment: 1 } },
    });
    if (changed.count !== 1) return null;

    const change = await tx.appointmentStatusChange.create({
      data: {
        appointmentId,
        version: version + 1,
        idempotencyKey,
        actorId: by.adminId,
        previousStatus: current.status,
        nextStatus: status,
      },
      select: statusChangeView,
    });
    await audit(
      tx,
      by,
      'APPOINTMENT_STATUS_CHANGE',
      'Appointment',
      appointmentId,
    );
    return { event: statusChangeEvent(change), created: true };
  });
}
