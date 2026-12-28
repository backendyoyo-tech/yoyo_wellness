import type { Prisma } from '../../generated/prisma/client.js';

const media = {
  select: { id: true, kind: true, url: true, altText: true },
} as const;
const teaser = { title: true, description: true, coverMedia: media } as const;

const publicRevision = {
  ...teaser,
  seoTitle: true,
  seoDescription: true,
  sortOrder: true,
  sections: {
    orderBy: { position: 'asc' },
    select: {
      key: true,
      heading: true,
      body: true,
      ctaLabel: true,
      ctaUrl: true,
      media,
      services: {
        where: { service: { status: 'PUBLISHED' } },
        orderBy: { position: 'asc' },
        select: {
          service: {
            select: { id: true, slug: true, name: true, description: true },
          },
        },
      },
      content: {
        where: { content: { publishedRevisionId: { not: null } } },
        orderBy: { position: 'asc' },
        select: {
          content: {
            select: {
              id: true,
              slug: true,
              kind: true,
              publishedRevision: { select: teaser },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.CmsRevisionSelect;

export const publicContent = {
  id: true,
  kind: true,
  slug: true,
  publishedAt: true,
  publishedRevision: { select: publicRevision },
} satisfies Prisma.CmsContentSelect;

export const adminRevision = {
  coverMedia: media,
  sections: {
    orderBy: { position: 'asc' },
    include: {
      media,
      services: { orderBy: { position: 'asc' } },
      content: { orderBy: { position: 'asc' } },
    },
  },
} satisfies Prisma.CmsRevisionInclude;

export const adminContent = {
  revisions: { take: 1, orderBy: { number: 'desc' }, include: adminRevision },
} satisfies Prisma.CmsContentInclude;
