import { z } from 'zod';
import { distinct, id, slug, title, version } from '../../common/utils/http.js';
import { ContentKind } from '../../generated/prisma/client.js';

const references = z
  .array(id)
  .max(30)
  .refine((items) => distinct(items, (item) => item));
const ctaLink = z
  .string()
  .max(2048)
  .refine((value) => {
    if (value.startsWith('/'))
      return !value.startsWith('//') && !/[\\\s]/.test(value);
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        Boolean(url.hostname) &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  });

const section = z
  .strictObject({
    key: slug,
    heading: title.nullable().default(null),
    body: z.string().trim().max(15_000).nullable().default(null),
    ctaLabel: z.string().trim().min(1).max(120).nullable().default(null),
    ctaUrl: ctaLink.nullable().default(null),
    mediaId: id.nullable().default(null),
    serviceIds: references.default([]),
    contentIds: references.default([]),
  })
  .refine((data) => (data.ctaLabel === null) === (data.ctaUrl === null));

export const draftInput = z.strictObject({
  title,
  description: z.string().trim().max(4000).nullable().default(null),
  seoTitle: z.string().trim().max(160).nullable().default(null),
  seoDescription: z.string().trim().max(400).nullable().default(null),
  sortOrder: z.number().int().min(0).max(100_000).default(0),
  coverMediaId: id.nullable().default(null),
  sections: z
    .array(section)
    .max(40)
    .refine((items) => distinct(items, ({ key }) => key))
    .default([]),
});

export const createContentInput = draftInput.extend({
  kind: z.enum(ContentKind),
  slug,
});
export const editContentInput = draftInput.extend({ version });
export const publicationInput = z.strictObject({
  version,
  published: z.boolean(),
});
