import { Router } from 'express';
import { z } from 'zod';
import {
  existing,
  id,
  pageQuery,
  pagination,
  parse,
  requireJson,
  send,
  sendPage,
} from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import { audit } from '../audit/audit.service.js';
import { actor, authorize, getPrincipal } from '../auth/authorization.js';
import {
  enquiryDetails,
  intakeInput,
  submitEnquiry,
  triageEnquiry,
  triageInput,
} from './enquiries.service.js';

const filters = pageQuery
  .extend({
    kind: z.enum(['GENERAL', 'COMPLAINT', 'FEEDBACK']).optional(),
    status: z.enum(['NEW', 'IN_PROGRESS', 'RESOLVED']).optional(),
    branchId: id.optional(),
    assignedId: id.optional(),
  })
  .strict();

export const noteInput = z.strictObject({
  body: z.string().trim().min(1).max(4000),
});

export function createEnquiryRouters(db: PrismaClient) {
  const publicRouter = Router();
  const admin = Router();
  publicRouter.post('/', rateLimit(12, 60_000), async (request, response) => {
    requireJson(request);
    const key = parse(z.uuid().optional(), request.get('Idempotency-Key'));
    const created = await submitEnquiry(
      db,
      parse(intakeInput, request.body),
      key,
    );
    send(response, { accepted: true }, created ? 201 : 200);
  });

  admin.use(authorize('enquiries'));
  admin.get('/', async (request, response) => {
    const query = parse(filters, request.query);
    const where = {
      kind: query.kind,
      status: query.status,
      branchId: query.branchId,
      assignedId: query.assignedId,
    };
    const [items, total] = await db.$transaction([
      db.enquiry.findMany({
        where,
        select: enquiryDetails,
        ...pagination(query),
        orderBy: [{ createdAt: query.order }, { id: 'asc' }],
      }),
      db.enquiry.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  admin.get('/:id', async (request, response) => {
    send(
      response,
      existing(
        await db.enquiry.findUnique({
          where: { id: parse(id, request.params.id) },
          select: enquiryDetails,
        }),
      ),
    );
  });
  admin.patch('/:id', async (request, response) => {
    send(
      response,
      await triageEnquiry(
        db,
        parse(id, request.params.id),
        parse(triageInput, request.body),
        actor(response),
      ),
    );
  });
  admin.get('/:id/notes', async (request, response) => {
    const enquiryId = parse(id, request.params.id);
    const query = parse(pageQuery.strict(), request.query);
    existing(
      await db.enquiry.findUnique({
        where: { id: enquiryId },
        select: { id: true },
      }),
    );
    const where = { enquiryId };
    const [items, total] = await db.$transaction([
      db.enquiryNote.findMany({
        where,
        ...pagination(query),
        orderBy: [{ createdAt: query.order }, { id: 'asc' }],
      }),
      db.enquiryNote.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  admin.post('/:id/notes', async (request, response) => {
    const enquiryId = parse(id, request.params.id);
    const { body } = parse(noteInput, request.body);
    const note = await db.$transaction(async (tx) => {
      const created = await tx.enquiryNote.create({
        data: { enquiryId, authorId: getPrincipal(response).id, body },
      });
      await audit(tx, actor(response), 'ENQUIRY_NOTE', 'Enquiry', enquiryId);
      return created;
    });
    send(response, note, 201);
  });
  return { admin, publicRouter };
}
