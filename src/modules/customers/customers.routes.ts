import { Router } from 'express';
import {
  existing,
  id,
  pagination,
  parse,
  send,
  sendPage,
} from '../../common/utils/http.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { appointmentView } from '../appointments/appointments.service.js';
import { appointmentFilters } from '../appointments/appointments.validation.js';
import {
  actor,
  authorize,
  branchScope,
  getPrincipal,
  requireBranchAccess,
} from '../auth/authorization.js';
import {
  createCustomer,
  customerView,
  recordCustomerConsent,
  updateCustomer,
} from './customers.service.js';
import {
  consentFilters,
  consentInput,
  customerFilters,
  customerInput,
  customerUpdate,
} from './customers.validation.js';

export function createCustomersRouter(
  db: PrismaClient,
  appointmentsEnabled = false,
) {
  const router = Router();
  if (appointmentsEnabled) {
    router.get(
      '/:id/appointments',
      authorize('appointments'),
      async (request, response) => {
        const customerId = parse(id, request.params.id);
        const query = parse(appointmentFilters, request.query);
        if (query.branchId) requireBranchAccess(response, query.branchId);
        const scope = branchScope(getPrincipal(response));
        const where: Prisma.AppointmentWhereInput = {
          customerId,
          status: query.status,
          startsAt: { gte: query.startsFrom, lt: query.startsBefore },
          request: {
            branchId: query.branchId ?? (scope ? { in: scope } : undefined),
            source: query.source,
          },
        };
        const { items, total } = await db.$transaction(
          async (tx) => {
            existing(
              await tx.customer.findFirst({
                where: {
                  id: customerId,
                  appointments: scope
                    ? { some: { request: { branchId: { in: scope } } } }
                    : undefined,
                },
                select: { id: true },
              }),
            );
            const items = await tx.appointment.findMany({
              where,
              ...pagination(query),
              select: appointmentView,
              orderBy: [{ startsAt: query.order }, { id: 'asc' }],
            });
            return { items, total: await tx.appointment.count({ where }) };
          },
          { isolationLevel: 'RepeatableRead' },
        );
        sendPage(response, items, total, query);
      },
    );
  }
  router.use(authorize('customers'));

  router.get('/', async (request, response) => {
    const query = parse(customerFilters, request.query);
    const where: Prisma.CustomerWhereInput = { status: query.status };
    if (query.search) {
      const text = { contains: query.search, mode: 'insensitive' } as const;
      where.OR = [{ displayName: text }, { email: text }, { phone: text }];
    }
    const [items, total] = await db.$transaction([
      db.customer.findMany({
        where,
        ...pagination(query),
        select: customerView,
        orderBy: [{ displayName: query.order }, { id: 'asc' }],
      }),
      db.customer.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });

  router.post('/', async (request, response) => {
    const customer = await createCustomer(
      db,
      parse(customerInput, request.body),
      actor(response),
    );
    send(response, customer, 201);
  });

  router.get('/:id', async (request, response) => {
    const customerId = parse(id, request.params.id);
    const customer = existing(
      await db.customer.findUnique({
        where: { id: customerId },
        select: customerView,
      }),
    );
    send(response, customer);
  });

  router.put('/:id', async (request, response) => {
    const customer = await updateCustomer(
      db,
      parse(id, request.params.id),
      parse(customerUpdate, request.body),
      actor(response),
    );
    send(response, customer);
  });

  router.get('/:id/consents', async (request, response) => {
    const customerId = parse(id, request.params.id);
    const query = parse(consentFilters, request.query);
    existing(
      await db.customer.findUnique({
        where: { id: customerId },
        select: { id: true },
      }),
    );
    const where = { customerId, purpose: query.purpose };
    const [items, total] = await db.$transaction([
      db.customerConsentEvent.findMany({
        where,
        ...pagination(query),
        orderBy: { sequence: query.order },
      }),
      db.customerConsentEvent.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });

  router.post('/:id/consents', async (request, response) => {
    const result = await recordCustomerConsent(
      db,
      parse(id, request.params.id),
      parse(consentInput, request.body),
      actor(response),
    );
    send(response, result, 201);
  });
  return router;
}
