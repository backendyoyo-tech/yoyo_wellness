import type { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import {
  existing,
  pagination,
  type pageQuery,
} from '../../common/utils/http.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import { appointmentView, bookInTransaction } from './appointments.service.js';
import type { appointmentCustomerInput } from './appointments.validation.js';

const noteView = {
  id: true,
  appointmentId: true,
  authorId: true,
  body: true,
  createdAt: true,
} satisfies Prisma.AppointmentNoteSelect;

function scopedAppointment(
  id: string,
  branchIds: readonly string[] | undefined,
) {
  return {
    id,
    request: { branchId: branchIds ? { in: [...branchIds] } : undefined },
  };
}

export function listAppointmentNotes(
  db: PrismaClient,
  appointmentId: string,
  branchIds: readonly string[] | undefined,
  query: z.infer<typeof pageQuery>,
) {
  return db.$transaction(
    async (tx) => {
      existing(
        await tx.appointment.findFirst({
          where: scopedAppointment(appointmentId, branchIds),
          select: { id: true },
        }),
      );
      const where = { appointmentId };
      const items = await tx.appointmentNote.findMany({
        where,
        ...pagination(query),
        select: noteView,
        orderBy: [{ createdAt: query.order }, { id: 'asc' }],
      });
      return { items, total: await tx.appointmentNote.count({ where }) };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

export function addAppointmentNote(
  db: PrismaClient,
  appointmentId: string,
  body: string,
  idempotencyKey: string,
  branchIds: readonly string[] | undefined,
  by: ReturnType<typeof actor>,
) {
  return bookInTransaction(db, async (tx) => {
    existing(
      await tx.appointment.findFirst({
        where: scopedAppointment(appointmentId, branchIds),
        select: { id: true },
      }),
    );
    const replay = await tx.appointmentNote.findUnique({
      where: {
        appointmentId_idempotencyKey: { appointmentId, idempotencyKey },
      },
      select: noteView,
    });
    if (replay) {
      if (replay.body !== body || replay.authorId !== by.adminId)
        throw new HttpError('CONFLICT');
      return { note: replay, created: false };
    }
    const [note] = await tx.appointmentNote.createManyAndReturn({
      data: { appointmentId, authorId: by.adminId, body, idempotencyKey },
      skipDuplicates: true,
      select: noteView,
    });
    if (!note) return null;
    await audit(tx, by, 'APPOINTMENT_NOTE_ADD', 'AppointmentNote', note.id);
    return { note, created: true };
  });
}

export function setAppointmentCustomer(
  db: PrismaClient,
  appointmentId: string,
  { customerId, version }: z.infer<typeof appointmentCustomerInput>,
  branchIds: readonly string[] | undefined,
  by: ReturnType<typeof actor>,
) {
  return bookInTransaction(db, async (tx) => {
    const current = existing(
      await tx.appointment.findFirst({
        where: scopedAppointment(appointmentId, branchIds),
        select: appointmentView,
      }),
    );
    if (current.version !== version) throw new HttpError('CONFLICT');
    if (current.customerId === customerId) return current;
    if (customerId !== null) {
      existing(
        await tx.customer.findUnique({
          where: { id: customerId },
          select: { id: true },
        }),
      );
    }
    const result = await tx.appointment.updateMany({
      where: { id: appointmentId, version },
      data: { customerId, version: { increment: 1 } },
    });
    if (result.count !== 1) return null;
    await tx.appointmentCustomerChange.create({
      data: {
        appointmentId,
        actorId: by.adminId,
        version: version + 1,
        previousCustomerId: current.customerId,
        nextCustomerId: customerId,
      },
    });
    await audit(
      tx,
      by,
      'APPOINTMENT_CUSTOMER_CHANGE',
      'Appointment',
      appointmentId,
    );
    return { ...current, customerId, version: version + 1 };
  });
}
