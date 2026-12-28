import { Router } from 'express';
import { z } from 'zod';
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
import {
  ContentKind,
  type PrismaClient,
} from '../../generated/prisma/client.js';
import { actor, authorize } from '../auth/authorization.js';
import {
  adminContent,
  adminRevision,
  publicContent,
} from './cms.repository.js';
import { createContent, editContent, publishContent } from './cms.service.js';
import {
  createContentInput,
  editContentInput,
  publicationInput,
} from './cms.validation.js';

export const collections = {
  pages: 'PAGE',
  experiences: 'EXPERIENCE',
  therapists: 'THERAPIST',
  gallery: 'GALLERY',
  testimonials: 'TESTIMONIAL',
  faqs: 'FAQ',
  banners: 'BANNER',
  contact: 'CONTACT',
  offers: 'OFFER',
} as const satisfies Record<string, ContentKind>;

const adminFilters = pageQuery
  .extend({
    kind: z.enum(ContentKind).optional(),
    publication: z.enum(['published', 'draft']).optional(),
  })
  .strict();

export function createCmsRouters(db: PrismaClient) {
  const admin = Router();
  const publicRouter = Router();
  admin.use(authorize('cms'));

  for (const [collection, kind] of Object.entries(collections)) {
    const where = { kind, publishedRevisionId: { not: null } };
    publicRouter.get(`/${collection}`, async (request, response) => {
      const query = parse(pageQuery.strict(), request.query);
      const [items, total] = await db.$transaction([
        db.cmsContent.findMany({
          where,
          ...pagination(query),
          select: publicContent,
          orderBy: [
            { publishedRevision: { sortOrder: query.order } },
            { slug: 'asc' },
          ],
        }),
        db.cmsContent.count({ where }),
      ]);
      sendPage(response, items, total, query);
    });
    publicRouter.get(`/${collection}/:slug`, async (request, response) => {
      send(
        response,
        existing(
          await db.cmsContent.findFirst({
            where: { ...where, slug: parse(slug, request.params.slug) },
            select: publicContent,
          }),
        ),
      );
    });
  }

  admin.get('/', async (request, response) => {
    const query = parse(adminFilters, request.query);
    const where = {
      kind: query.kind,
      publishedRevisionId:
        query.publication === 'published'
          ? { not: null }
          : query.publication === 'draft'
            ? null
            : undefined,
    };
    const [items, total] = await db.$transaction([
      db.cmsContent.findMany({
        where,
        ...pagination(query),
        include: adminContent,
        orderBy: [{ updatedAt: query.order }, { id: 'asc' }],
      }),
      db.cmsContent.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  admin.get('/:id', async (request, response) => {
    send(
      response,
      existing(
        await db.cmsContent.findUnique({
          where: { id: parse(id, request.params.id) },
          include: adminContent,
        }),
      ),
    );
  });
  admin.get('/:id/revisions', async (request, response) => {
    const contentId = parse(id, request.params.id);
    const query = parse(pageQuery.strict(), request.query);
    existing(
      await db.cmsContent.findUnique({
        where: { id: contentId },
        select: { id: true },
      }),
    );
    const where = { contentId };
    const [items, total] = await db.$transaction([
      db.cmsRevision.findMany({
        where,
        ...pagination(query),
        include: adminRevision,
        orderBy: { number: query.order },
      }),
      db.cmsRevision.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  admin.post('/', async (request, response) => {
    send(
      response,
      await createContent(
        db,
        parse(createContentInput, request.body),
        actor(response),
      ),
      201,
    );
  });
  admin.put('/:id/draft', async (request, response) => {
    send(
      response,
      await editContent(
        db,
        parse(id, request.params.id),
        parse(editContentInput, request.body),
        actor(response),
      ),
    );
  });
  admin.post('/:id/publication', async (request, response) => {
    send(
      response,
      await publishContent(
        db,
        parse(id, request.params.id),
        parse(publicationInput, request.body),
        actor(response),
      ),
    );
  });
  return { admin, publicRouter };
}
