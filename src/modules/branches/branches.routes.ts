import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import {
  existing,
  id,
  pageQuery,
  pagination,
  parse,
  send,
  sendPage,
  slug,
} from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import {
  actor,
  authorize,
  branchScope,
  getPrincipal,
} from '../auth/authorization.js';
import {
  adminBranch,
  createBranch,
  publicBranch,
  updateBranch,
} from './branches.service.js';
import { branchInput, branchUpdate } from './branches.validation.js';

const adminQuery = pageQuery
  .extend({ status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE']).optional() })
  .strict();

export function createBranchRouters(db: PrismaClient) {
  const admin = Router();
  const publicRouter = Router();
  admin.use(authorize('branches'));

  publicRouter.get('/', async (request, response) => {
    const query = parse(pageQuery.strict(), request.query);
    const where = { status: 'ACTIVE' } as const;
    const [items, total] = await db.$transaction([
      db.branch.findMany({
        where,
        select: publicBranch,
        ...pagination(query),
        orderBy: [{ name: query.order }, { id: 'asc' }],
      }),
      db.branch.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  publicRouter.get('/:slug', async (request, response) => {
    send(
      response,
      existing(
        await db.branch.findUnique({
          where: { slug: parse(slug, request.params.slug), status: 'ACTIVE' },
          select: publicBranch,
        }),
      ),
    );
  });

  admin.get('/', async (request, response) => {
    const query = parse(adminQuery, request.query);
    const allowed = branchScope(getPrincipal(response));
    const where = {
      id: allowed ? { in: allowed } : undefined,
      status: query.status,
    };
    const [items, total] = await db.$transaction([
      db.branch.findMany({
        where,
        select: adminBranch,
        ...pagination(query),
        orderBy: [{ name: query.order }, { id: 'asc' }],
      }),
      db.branch.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  admin.get('/:id', async (request, response) => {
    const branchId = parse(id, request.params.id);
    const allowed = branchScope(getPrincipal(response));
    if (allowed && !allowed.includes(branchId))
      throw new HttpError('NOT_FOUND');
    send(
      response,
      existing(
        await db.branch.findUnique({
          where: { id: branchId },
          select: adminBranch,
        }),
      ),
    );
  });
  admin.post('/', async (request, response) => {
    if (branchScope(getPrincipal(response))) throw new HttpError('FORBIDDEN');
    send(
      response,
      await createBranch(db, parse(branchInput, request.body), actor(response)),
      201,
    );
  });
  admin.put('/:id', async (request, response) => {
    const branchId = parse(id, request.params.id);
    const allowed = branchScope(getPrincipal(response));
    if (allowed && !allowed.includes(branchId))
      throw new HttpError('NOT_FOUND');
    send(
      response,
      await updateBranch(
        db,
        branchId,
        parse(branchUpdate, request.body),
        actor(response),
      ),
    );
  });

  return { admin, publicRouter };
}
