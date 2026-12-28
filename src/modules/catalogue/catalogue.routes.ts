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
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import { actor, authorize } from '../auth/authorization.js';
import { adminService, publicService } from './catalogue.repository.js';
import {
  changeStatus,
  createService,
  updateService,
} from './catalogue.service.js';
import {
  categoryInput,
  createCategoryInput,
  serviceArchive,
  serviceInput,
  servicePublication,
  serviceUpdate,
} from './catalogue.validation.js';

const queryInput = pageQuery.extend({
  category: slug.optional(),
  branch: slug.optional(),
  featured: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

const adminQuery = queryInput
  .extend({ status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional() })
  .strict();
type Query = z.infer<typeof queryInput>;

function catalogueFilter(
  query: Query,
  publicOnly: boolean,
): Prisma.ServiceWhereInput {
  return {
    status: publicOnly ? 'PUBLISHED' : undefined,
    featured: query.featured,
    category: query.category
      ? { OR: [{ slug: query.category }, { parent: { slug: query.category } }] }
      : undefined,
    branches: query.branch
      ? {
          some: {
            branch: {
              slug: query.branch,
              status: publicOnly ? 'ACTIVE' : undefined,
            },
          },
        }
      : undefined,
    OR: query.search
      ? [
          { name: { contains: query.search, mode: 'insensitive' } },
          { description: { contains: query.search, mode: 'insensitive' } },
        ]
      : undefined,
  };
}

export function createCatalogueRouters(db: PrismaClient) {
  const admin = Router();
  const publicRouter = Router();
  admin.use(authorize('catalogue'));

  publicRouter.get('/categories', async (request, response) => {
    const query = parse(pageQuery.strict(), request.query);
    const published = { some: { status: 'PUBLISHED' } } as const;
    const where = {
      OR: [
        { services: published },
        { children: { some: { services: published } } },
      ],
    };
    const [items, total] = await db.$transaction([
      db.serviceCategory.findMany({
        where,
        ...pagination(query),
        orderBy: [{ sortOrder: query.order }, { name: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          slug: true,
          name: true,
          parentId: true,
          sortOrder: true,
        },
      }),
      db.serviceCategory.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  publicRouter.get('/', async (request, response) => {
    const query = parse(queryInput.strict(), request.query);
    const where = catalogueFilter(query, true);
    const [items, total] = await db.$transaction([
      db.service.findMany({
        where,
        ...pagination(query),
        select: publicService,
        orderBy: [{ name: query.order }, { id: 'asc' }],
      }),
      db.service.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  publicRouter.get('/:slug', async (request, response) => {
    send(
      response,
      existing(
        await db.service.findUnique({
          where: {
            slug: parse(slug, request.params.slug),
            status: 'PUBLISHED',
          },
          select: publicService,
        }),
      ),
    );
  });

  admin.get('/categories', async (request, response) => {
    const query = parse(pageQuery.strict(), request.query);
    const [items, total] = await db.$transaction([
      db.serviceCategory.findMany({
        ...pagination(query),
        orderBy: [{ sortOrder: query.order }, { name: 'asc' }, { id: 'asc' }],
      }),
      db.serviceCategory.count(),
    ]);
    sendPage(response, items, total, query);
  });
  admin.post('/categories', async (request, response) => {
    const data = parse(createCategoryInput, request.body);
    const category = await db.$transaction(async (tx) => {
      if (
        data.parentId &&
        !(await tx.serviceCategory.findFirst({
          where: { id: data.parentId, parentId: null },
        }))
      ) {
        throw new HttpError('INVALID_REQUEST');
      }
      const created = await tx.serviceCategory.create({ data });
      await audit(
        tx,
        actor(response),
        'CATEGORY_CREATE',
        'ServiceCategory',
        created.id,
      );
      return created;
    });
    send(response, category, 201);
  });
  admin.put('/categories/:id', async (request, response) => {
    const categoryId = parse(id, request.params.id);
    const data = parse(categoryInput, request.body);
    const category = await db.$transaction(async (tx) => {
      const updated = await tx.serviceCategory.update({
        where: { id: categoryId },
        data,
      });
      await audit(
        tx,
        actor(response),
        'CATEGORY_UPDATE',
        'ServiceCategory',
        categoryId,
      );
      return updated;
    });
    send(response, category);
  });
  admin.get('/', async (request, response) => {
    const query = parse(adminQuery, request.query);
    const where = { ...catalogueFilter(query, false), status: query.status };
    const [items, total] = await db.$transaction([
      db.service.findMany({
        where,
        ...pagination(query),
        include: adminService,
        orderBy: [{ name: query.order }, { id: 'asc' }],
      }),
      db.service.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  admin.get('/:id', async (request, response) => {
    send(
      response,
      existing(
        await db.service.findUnique({
          where: { id: parse(id, request.params.id) },
          include: adminService,
        }),
      ),
    );
  });
  admin.post('/', async (request, response) => {
    send(
      response,
      await createService(
        db,
        parse(serviceInput, request.body),
        actor(response),
      ),
      201,
    );
  });
  admin.put('/:id', async (request, response) => {
    send(
      response,
      await updateService(
        db,
        parse(id, request.params.id),
        parse(serviceUpdate, request.body),
        actor(response),
      ),
    );
  });
  admin.post('/:id/publication', async (request, response) => {
    const { version, published } = parse(servicePublication, request.body);
    send(
      response,
      await changeStatus(
        db,
        parse(id, request.params.id),
        version,
        published ? 'PUBLISHED' : 'DRAFT',
        actor(response),
      ),
    );
  });
  admin.post('/:id/archive', async (request, response) => {
    const { version } = parse(serviceArchive, request.body);
    send(
      response,
      await changeStatus(
        db,
        parse(id, request.params.id),
        version,
        'ARCHIVED',
        actor(response),
      ),
    );
  });
  return { admin, publicRouter };
}
