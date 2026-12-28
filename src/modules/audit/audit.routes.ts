import { Router } from 'express';
import { z } from 'zod';
import {
  id,
  pageQuery,
  pagination,
  parse,
  sendPage,
} from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { authorize } from '../auth/authorization.js';

const filters = pageQuery
  .extend({
    actorId: id.optional(),
    target: z.string().min(1).max(50).optional(),
    targetId: id.optional(),
  })
  .strict();

export function createAuditRouter(db: PrismaClient) {
  const router = Router();
  router.use(authorize('audit'));
  router.get('/', async (request, response) => {
    const query = parse(filters, request.query);
    const where = {
      actorId: query.actorId,
      target: query.target,
      targetId: query.targetId,
    };
    const [items, total] = await db.$transaction([
      db.auditEvent.findMany({
        where,
        ...pagination(query),
        orderBy: [{ createdAt: query.order }, { id: 'asc' }],
      }),
      db.auditEvent.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  return router;
}
