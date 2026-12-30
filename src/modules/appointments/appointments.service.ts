import { createHash } from 'node:crypto';
import type { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import { existing } from '../../common/utils/http.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import { evaluateAvailability } from '../availability/availability.service.js';
import { loadOffering } from '../availability/offering.js';
import type {
  allocateAppointmentInput,
  appointmentRequestInput,
  bookWalkInInput,
} from './appointments.validation.js';

type BookingActor = ReturnType<typeof actor>;
type Resources = z.infer<typeof allocateAppointmentInput>;

const allocationView = {
  id: true,
  requestId: true,
  customerId: true,
  staffId: true,
  roomId: true,
  startsAt: true,
  endsAt: true,
  createdById: true,
  createdAt: true,
  version: true,
  status: true,
} as const;

const requestSummary = {
  source: true,
  branchId: true,
  serviceId: true,
  variantId: true,
  variantName: true,
  partySize: true,
} satisfies Prisma.AppointmentRequestSelect;

export const appointmentView = {
  ...allocationView,
  request: { select: requestSummary },
} satisfies Prisma.AppointmentSelect;

export const appointmentRequestView = {
  ...requestSummary,
  id: true,
  preferredStaffId: true,
  startsAt: true,
  durationMinutes: true,
  contactName: true,
  email: true,
  phone: true,
  createdAt: true,
  appointment: { select: allocationView },
} satisfies Prisma.AppointmentRequestSelect;

function hashSubmission(input: object) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export function submitAppointmentRequest(
  db: PrismaClient,
  input: z.infer<typeof appointmentRequestInput>,
  submissionKey?: string,
  requestId?: string,
) {
  const submissionHash = submissionKey ? hashSubmission(input) : undefined;
  return db.$transaction(async (tx) => {
    async function findReplay(key: string) {
      const saved = await tx.appointmentRequest.findUnique({
        where: { submissionKey: key },
        select: { id: true, submissionHash: true },
      });
      if (saved && saved.submissionHash !== submissionHash)
        throw new HttpError('CONFLICT');
      return saved && { id: saved.id, created: false };
    }

    if (submissionKey) {
      const replay = await findReplay(submissionKey);
      if (replay) return replay;
    }

    const offering = await loadOffering(tx, input);
    if (offering.blockers.length) throw new HttpError('INVALID_REQUEST');
    if (input.preferredStaffId) {
      const preferred = await tx.staffBranchSchedule.findFirst({
        where: {
          staffId: input.preferredStaffId,
          branchId: input.branchId,
          active: true,
          staff: {
            status: 'ACTIVE',
            services: { some: { serviceId: input.serviceId } },
          },
        },
        select: { staffId: true },
      });
      if (!preferred) throw new HttpError('INVALID_REQUEST');
    }

    const data = {
      ...input,
      variantName: offering.variantName,
      durationMinutes: offering.durationMinutes,
      submissionKey,
      submissionHash,
    };
    const [saved] = submissionKey
      ? await tx.appointmentRequest.createManyAndReturn({
          data,
          skipDuplicates: true,
          select: { id: true },
        })
      : [await tx.appointmentRequest.create({ data, select: { id: true } })];
    if (!saved && submissionKey)
      return existing(await findReplay(submissionKey));

    const created = existing(saved ?? null);
    await audit(
      tx,
      { requestId },
      'APPOINTMENT_REQUEST_SUBMIT',
      'AppointmentRequest',
      created.id,
    );
    return { id: created.id, created: true };
  });
}

class BookingRace extends Error {}

function bookingSqlState(error: unknown) {
  const driver =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? error.meta?.driverAdapterError
      : error;
  // The adapter can surface commit failures directly and query failures inside Prisma metadata.
  return (driver as { cause?: { originalCode?: string } } | undefined)?.cause
    ?.originalCode;
}

export async function bookInTransaction<T>(
  db: PrismaClient,
  book: (tx: Prisma.TransactionClient) => Promise<T | null>,
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          const result = await book(tx);
          // Roll back any newly created request before retrying against a fresh snapshot.
          if (result === null) throw new BookingRace();
          return result;
        },
        { isolationLevel: 'Serializable', timeout: 15_000 },
      );
    } catch (error) {
      const sqlState = bookingSqlState(error);
      if (sqlState === '23P01') throw new HttpError('CONFLICT');
      if (
        !(error instanceof BookingRace) &&
        sqlState !== '40001' &&
        sqlState !== '40P01' &&
        !(
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2034'
        )
      )
        throw error;
    }
  }
  throw new HttpError('CONFLICT');
}

async function writeAllocation(
  tx: Prisma.TransactionClient,
  requestId: string,
  resources: Resources,
  window: { startsAt: Date; endsAt: Date },
  by: BookingActor,
  action: 'APPOINTMENT_ALLOCATE' | 'APPOINTMENT_WALK_IN_BOOK',
) {
  // PostgreSQL skips conflicting rows against the request key and both overlap constraints.
  const [appointment] = await tx.appointment.createManyAndReturn({
    data: {
      requestId,
      ...resources,
      startsAt: window.startsAt,
      endsAt: window.endsAt,
      createdById: by.adminId,
    },
    skipDuplicates: true,
    select: allocationView,
  });
  if (!appointment) return null;
  await audit(tx, by, action, 'Appointment', appointment.id);
  return appointment;
}

export function allocateAppointment(
  db: PrismaClient,
  requestId: string,
  input: Resources,
  branchIds: readonly string[] | undefined,
  by: BookingActor,
) {
  return bookInTransaction(db, async (tx) => {
    const request = existing(
      await tx.appointmentRequest.findFirst({
        where: {
          id: requestId,
          branchId: branchIds ? { in: [...branchIds] } : undefined,
        },
        select: {
          branchId: true,
          serviceId: true,
          variantId: true,
          variantName: true,
          startsAt: true,
          durationMinutes: true,
          partySize: true,
          appointment: {
            select: {
              ...allocationView,
              reschedules: {
                select: { previousStaffId: true, previousRoomId: true },
                orderBy: { version: 'asc' },
                take: 1,
              },
            },
          },
        },
      }),
    );
    if (request.appointment) {
      const {
        reschedules: [firstMove],
        ...appointment
      } = request.appointment;
      if (
        (firstMove?.previousStaffId ?? appointment.staffId) !== input.staffId ||
        (firstMove?.previousRoomId ?? appointment.roomId) !== input.roomId
      )
        throw new HttpError('CONFLICT');
      return { appointment, created: false };
    }
    if (request.variantName !== null && request.variantId === null)
      throw new HttpError('CONFLICT');

    const availability = await evaluateAvailability(
      tx,
      {
        branchId: request.branchId,
        serviceId: request.serviceId,
        variantId: request.variantId ?? undefined,
        startsAt: request.startsAt,
        partySize: request.partySize,
        ...input,
      },
      true,
    );
    if (
      !availability.available ||
      availability.durationMinutes !== request.durationMinutes
    )
      throw new HttpError('CONFLICT');

    const appointment = await writeAllocation(
      tx,
      requestId,
      input,
      availability,
      by,
      'APPOINTMENT_ALLOCATE',
    );
    return appointment && { appointment, created: true };
  });
}

export function bookWalkIn(
  db: PrismaClient,
  input: z.infer<typeof bookWalkInInput>,
  key: string,
  by: BookingActor,
) {
  const submissionKey = `walk-in:${input.branchId}:${key}`;
  const submissionHash = hashSubmission(input);
  const { staffId, roomId, ...details } = input;

  return bookInTransaction(db, async (tx) => {
    const replay = await tx.appointmentRequest.findUnique({
      where: { submissionKey },
      select: {
        submissionHash: true,
        appointment: { select: appointmentView },
      },
    });
    if (replay) {
      if (replay.submissionHash !== submissionHash || !replay.appointment)
        throw new HttpError('CONFLICT');
      return { appointment: replay.appointment, created: false };
    }

    const availability = await evaluateAvailability(tx, input, true);
    if (!availability.available) throw new HttpError('CONFLICT');

    const [saved] = await tx.appointmentRequest.createManyAndReturn({
      data: {
        ...details,
        source: 'WALK_IN',
        submissionKey,
        submissionHash,
        durationMinutes: availability.durationMinutes,
        variantName: availability.variantName,
      },
      skipDuplicates: true,
      select: { id: true, ...requestSummary },
    });
    if (!saved) return null;

    const { id: requestId, ...request } = saved;
    const appointment = await writeAllocation(
      tx,
      requestId,
      { staffId, roomId },
      availability,
      by,
      'APPOINTMENT_WALK_IN_BOOK',
    );
    return (
      appointment && { appointment: { ...appointment, request }, created: true }
    );
  });
}
