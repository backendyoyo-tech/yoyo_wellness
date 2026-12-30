import { Router } from 'express';
import { z } from 'zod';
import {
  existing,
  id,
  pageQuery,
  pagination,
  parse,
  requireJson,
  requestId,
  send,
  sendPage,
} from '../../common/utils/http.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import {
  actor,
  authorize,
  branchScope,
  getPrincipal,
  requireBranchAccess,
} from '../auth/authorization.js';
import {
  statusChangeEvent,
  statusChangeView,
  transitionAppointment,
} from './appointments.lifecycle.js';
import {
  addAppointmentNote,
  listAppointmentNotes,
  setAppointmentCustomer,
} from './appointments.records.js';
import {
  rescheduleAppointment,
  rescheduleEvent,
  rescheduleView,
} from './appointments.rescheduling.js';
import {
  allocateAppointment,
  appointmentRequestView,
  appointmentView,
  bookWalkIn,
  submitAppointmentRequest,
} from './appointments.service.js';
import {
  allocateAppointmentInput,
  appointmentCustomerInput,
  appointmentFilters,
  appointmentNoteInput,
  appointmentRequestFilters,
  appointmentRequestInput,
  appointmentTransitionInput,
  bookWalkInInput,
  rescheduleAppointmentInput,
} from './appointments.validation.js';

export function createAppointmentRouters(
  db: PrismaClient,
  customerCrmEnabled = false,
) {
  const admin = Router();
  const publicRouter = Router();

  publicRouter.post(
    '/requests',
    rateLimit(12, 60_000),
    async (request, response) => {
      requireJson(request);
      const key = parse(
        z.uuid().optional(),
        request.get('Idempotency-Key'),
      )?.toLowerCase();
      const receipt = await submitAppointmentRequest(
        db,
        parse(appointmentRequestInput, request.body),
        key,
        requestId(response),
      );
      send(
        response,
        { accepted: true, id: receipt.id },
        receipt.created ? 201 : 200,
      );
    },
  );

  admin.use(authorize('appointments'));
  admin.get('/requests', async (request, response) => {
    const query = parse(appointmentRequestFilters, request.query);
    if (query.branchId) requireBranchAccess(response, query.branchId);
    const scope = branchScope(getPrincipal(response));
    const where: Prisma.AppointmentRequestWhereInput = {
      branchId: query.branchId ?? (scope ? { in: scope } : undefined),
      appointment:
        query.state === 'REQUESTED'
          ? null
          : query.state === 'ALLOCATED'
            ? { isNot: null }
            : undefined,
    };
    const [items, total] = await db.$transaction([
      db.appointmentRequest.findMany({
        where,
        ...pagination(query),
        select: appointmentRequestView,
        orderBy: [{ createdAt: query.order }, { id: 'asc' }],
      }),
      db.appointmentRequest.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  admin.get('/requests/:id', async (request, response) => {
    const scope = branchScope(getPrincipal(response));
    const result = existing(
      await db.appointmentRequest.findFirst({
        where: {
          id: parse(id, request.params.id),
          branchId: scope ? { in: scope } : undefined,
        },
        select: appointmentRequestView,
      }),
    );
    send(response, result);
  });
  admin.post('/requests/:id/book', async (request, response) => {
    const result = await allocateAppointment(
      db,
      parse(id, request.params.id),
      parse(allocateAppointmentInput, request.body),
      branchScope(getPrincipal(response)),
      actor(response),
    );
    send(response, result.appointment, result.created ? 201 : 200);
  });
  admin.post('/walk-ins', async (request, response) => {
    requireJson(request);
    const input = parse(bookWalkInInput, request.body);
    requireBranchAccess(response, input.branchId);
    const key = parse(z.uuid(), request.get('Idempotency-Key')).toLowerCase();
    const result = await bookWalkIn(db, input, key, actor(response));
    send(response, result.appointment, result.created ? 201 : 200);
  });
  admin.post('/:id/reschedule', async (request, response) => {
    requireJson(request);
    const result = await rescheduleAppointment(
      db,
      parse(id, request.params.id),
      parse(rescheduleAppointmentInput, request.body),
      parse(z.uuid(), request.get('Idempotency-Key')).toLowerCase(),
      branchScope(getPrincipal(response)),
      actor(response),
    );
    send(response, result.event, result.created ? 201 : 200);
  });
  admin.post('/:id/transitions', async (request, response) => {
    requireJson(request);
    const result = await transitionAppointment(
      db,
      parse(id, request.params.id),
      parse(appointmentTransitionInput, request.body),
      parse(z.uuid(), request.get('Idempotency-Key')).toLowerCase(),
      branchScope(getPrincipal(response)),
      actor(response),
    );
    send(response, result.event, result.created ? 201 : 200);
  });
  admin.get('/:id/notes', async (request, response) => {
    const query = parse(pageQuery.strict(), request.query);
    const { items, total } = await listAppointmentNotes(
      db,
      parse(id, request.params.id),
      branchScope(getPrincipal(response)),
      query,
    );
    sendPage(response, items, total, query);
  });
  admin.post('/:id/notes', async (request, response) => {
    requireJson(request);
    const { body } = parse(appointmentNoteInput, request.body);
    const result = await addAppointmentNote(
      db,
      parse(id, request.params.id),
      body,
      parse(z.uuid(), request.get('Idempotency-Key')).toLowerCase(),
      branchScope(getPrincipal(response)),
      actor(response),
    );
    send(response, result.note, result.created ? 201 : 200);
  });
  if (customerCrmEnabled) {
    admin.put(
      '/:id/customer',
      authorize('customers'),
      async (request, response) => {
        requireJson(request);
        const result = await setAppointmentCustomer(
          db,
          parse(id, request.params.id),
          parse(appointmentCustomerInput, request.body),
          branchScope(getPrincipal(response)),
          actor(response),
        );
        send(response, result);
      },
    );
  }
  admin.get('/', async (request, response) => {
    const query = parse(appointmentFilters, request.query);
    if (query.branchId) requireBranchAccess(response, query.branchId);
    const scope = branchScope(getPrincipal(response));
    const where: Prisma.AppointmentWhereInput = {
      startsAt: { gte: query.startsFrom, lt: query.startsBefore },
      status: query.status,
      request: {
        branchId: query.branchId ?? (scope ? { in: scope } : undefined),
        source: query.source,
      },
    };
    const [items, total] = await db.$transaction([
      db.appointment.findMany({
        where,
        ...pagination(query),
        select: appointmentView,
        orderBy: [{ startsAt: query.order }, { id: 'asc' }],
      }),
      db.appointment.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  admin.get('/:id/history', async (request, response) => {
    const scope = branchScope(getPrincipal(response));
    const [record] = await db.$transaction(
      [
        db.appointment.findFirst({
          where: {
            id: parse(id, request.params.id),
            request: { branchId: scope ? { in: scope } : undefined },
          },
          select: {
            id: true,
            createdAt: true,
            createdById: true,
            version: true,
            status: true,
            staffId: true,
            roomId: true,
            startsAt: true,
            endsAt: true,
            request: { select: { source: true, createdAt: true } },
            reschedules: {
              select: rescheduleView,
              orderBy: { version: 'asc' },
            },
            statusChanges: { select: statusChangeView },
            customerChanges: {
              select: {
                id: true,
                actorId: true,
                version: true,
                createdAt: true,
              },
            },
          },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const appointment = existing(record);
    const { source } = appointment.request;
    const moves = appointment.reschedules.map(rescheduleEvent);
    const changes = [
      ...moves,
      ...appointment.statusChanges.map(statusChangeEvent),
      ...appointment.customerChanges.map(({ createdAt, ...change }) => ({
        ...change,
        type: 'APPOINTMENT_CUSTOMER_CHANGED',
        at: createdAt,
      })),
    ].sort((first, second) => first.version - second.version);
    const allocation = {
      at: appointment.createdAt,
      actorId: appointment.createdById,
      version: 1,
      status: 'ALLOCATED',
      allocation: moves[0]?.previous ?? {
        staffId: appointment.staffId,
        roomId: appointment.roomId,
        startsAt: appointment.startsAt,
        endsAt: appointment.endsAt,
      },
    };
    const events =
      source === 'WALK_IN'
        ? [{ type: 'WALK_IN_ALLOCATED', ...allocation }]
        : [
            {
              type: 'REQUEST_SUBMITTED',
              at: appointment.request.createdAt,
              actorId: null,
            },
            { type: 'APPOINTMENT_ALLOCATED', ...allocation },
          ];
    send(response, {
      appointmentId: appointment.id,
      source,
      version: appointment.version,
      status: appointment.status,
      events: [...events, ...changes],
    });
  });
  admin.get('/:id', async (request, response) => {
    const scope = branchScope(getPrincipal(response));
    const result = existing(
      await db.appointment.findFirst({
        where: {
          id: parse(id, request.params.id),
          request: { branchId: scope ? { in: scope } : undefined },
        },
        select: appointmentView,
      }),
    );
    send(response, result);
  });
  return { admin, publicRouter };
}
