import { z } from 'zod';
import { distinct, id, slug, title, version } from '../../common/utils/http.js';

const amount = z.number().int().min(0).max(2_147_483_647);
const currency = z.string().regex(/^[A-Z]{3}$/);
const duration = z.number().int().min(1).max(1440);
const imageIds = z
  .array(id)
  .max(30)
  .refine((entries) => distinct(entries, (entry) => entry));
const option = z.strictObject({
  name: title,
  durationMinutes: duration,
  priceMinor: amount.nullable().default(null),
});
const options = z
  .array(option)
  .max(50)
  .refine((entries) => distinct(entries, ({ name }) => name.toLowerCase()));
const branches = z
  .array(
    z
      .strictObject({
        branchId: id,
        priceMinor: amount.nullable().default(null),
        currency: currency.nullable().default(null),
      })
      .refine(
        (branch) => (branch.priceMinor === null) === (branch.currency === null),
      ),
  )
  .max(100)
  .refine((entries) => distinct(entries, ({ branchId }) => branchId));
const requirements = z
  .array(
    z.strictObject({
      code: slug,
      quantity: z.number().int().min(1).max(100),
    }),
  )
  .max(30)
  .refine((entries) => distinct(entries, ({ code }) => code));

export const categoryInput = z.strictObject({
  slug,
  name: title,
  sortOrder: z.number().int().min(0).max(100_000).default(0),
});

export const createCategoryInput = categoryInput.extend({
  parentId: id.optional(),
});

const serviceData = z.strictObject({
  slug,
  name: title,
  categoryId: id,
  description: z.string().trim().min(1).max(2000),
  details: z.string().trim().max(10_000).nullable().default(null),
  bookingCta: z.string().trim().max(120).nullable().default(null),
  durationMinutes: duration,
  pricing: z.enum(['ON_REQUEST', 'FIXED', 'FROM']),
  priceMinor: amount.nullable().default(null),
  currency: currency.nullable().default(null),
  featured: z.boolean().default(false),
  variants: options.default([]),
  addOns: options.default([]),
  imageIds: imageIds.default([]),
  relatedIds: imageIds.default([]),
  branches: branches.default([]),
  requirements: requirements.default([]),
});

const validPrice = (item: z.infer<typeof serviceData>) =>
  item.pricing === 'ON_REQUEST'
    ? item.priceMinor === null &&
      item.currency === null &&
      [...item.variants, ...item.addOns].every(
        (entry) => entry.priceMinor === null,
      )
    : item.priceMinor !== null && item.currency !== null;

export const serviceInput = serviceData.refine(validPrice);
export const serviceUpdate = serviceData.extend({ version }).refine(validPrice);
export const servicePublication = z.strictObject({
  version,
  published: z.boolean(),
});
export const serviceArchive = z.strictObject({ version });
