import type { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import { requireChanged } from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import { adminContent } from './cms.repository.js';
import type {
  createContentInput,
  draftInput,
  editContentInput,
  publicationInput,
} from './cms.validation.js';

function revisionData(
  { sections, ...revision }: z.infer<typeof draftInput>,
  number: number,
) {
  return {
    ...revision,
    number,
    sections: {
      create: sections.map(
        ({ serviceIds, contentIds, ...section }, position) => ({
          ...section,
          position,
          services: {
            create: serviceIds.map((serviceId, position) => ({
              serviceId,
              position,
            })),
          },
          content: {
            create: contentIds.map((contentId, position) => ({
              contentId,
              position,
            })),
          },
        }),
      ),
    },
  };
}

export function createContent(
  db: PrismaClient,
  { kind, slug, ...draft }: z.infer<typeof createContentInput>,
  by: ReturnType<typeof actor>,
) {
  return db.$transaction(async (tx) => {
    const content = await tx.cmsContent.create({
      data: { kind, slug, revisions: { create: revisionData(draft, 1) } },
      include: adminContent,
    });
    await audit(tx, by, 'CMS_CREATE', 'CmsContent', content.id);
    return content;
  });
}

export function editContent(
  db: PrismaClient,
  id: string,
  { version, ...draft }: z.infer<typeof editContentInput>,
  by: ReturnType<typeof actor>,
) {
  if (draft.sections.some((section) => section.contentIds.includes(id)))
    throw new HttpError('INVALID_REQUEST');
  return db.$transaction(async (tx) => {
    const change = await tx.cmsContent.updateMany({
      where: { id, version },
      data: { version: { increment: 1 } },
    });
    requireChanged(change.count);
    await tx.cmsRevision.create({
      data: { contentId: id, ...revisionData(draft, version + 1) },
    });
    await audit(tx, by, 'CMS_EDIT', 'CmsContent', id);
    return tx.cmsContent.findUniqueOrThrow({
      where: { id },
      include: adminContent,
    });
  });
}

export function publishContent(
  db: PrismaClient,
  id: string,
  { version, published }: z.infer<typeof publicationInput>,
  by: ReturnType<typeof actor>,
) {
  return db.$transaction(async (tx) => {
    const change = await tx.cmsContent.updateMany({
      where: { id, version },
      data: { version: { increment: 1 } },
    });
    requireChanged(change.count);
    const revision = published
      ? await tx.cmsRevision.findFirstOrThrow({
          where: { contentId: id },
          orderBy: { number: 'desc' },
          select: { id: true },
        })
      : null;
    const content = await tx.cmsContent.update({
      where: { id },
      data: {
        publishedRevisionId: revision?.id ?? null,
        publishedAt: published ? new Date() : null,
      },
      include: adminContent,
    });
    await audit(
      tx,
      by,
      published ? 'CMS_PUBLISH' : 'CMS_UNPUBLISH',
      'CmsContent',
      id,
    );
    return content;
  });
}
