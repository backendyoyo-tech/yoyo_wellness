import { z } from 'zod';
import {
  distinct,
  id,
  pageQuery,
  slug,
  title,
  version,
} from '../../common/utils/http.js';
import {
  operationalStatus,
  timeWindowFields,
  validTimeWindow,
} from '../../common/utils/scheduling.js';

export const roomCategoryInput = z.strictObject({ slug, name: title });
const cleaningStatus = z.enum(['READY', 'NEEDS_CLEANING', 'CLEANING']);
const capacity = z.number().int().positive().max(2_147_483_647);
const equipmentInput = z
  .array(z.strictObject({ code: slug, quantity: capacity }))
  .max(100)
  .refine((entries) => distinct(entries, ({ code }) => code));
const roomFields = {
  categoryId: id,
  slug,
  name: title,
  capacity,
  status: operationalStatus,
  cleaningStatus,
  equipment: equipmentInput.default([]),
};

export const roomInput = z.strictObject({
  branchId: id,
  ...roomFields,
  status: operationalStatus.default('ACTIVE'),
});
export const roomUpdate = z.strictObject({ ...roomFields, version });
export const roomFilters = pageQuery
  .extend({
    branchId: id.optional(),
    categoryId: id.optional(),
    status: operationalStatus.optional(),
    cleaningStatus: cleaningStatus.optional(),
  })
  .strict();
export const roomBlockInput = z
  .strictObject({
    ...timeWindowFields,
    kind: z.enum(['MAINTENANCE', 'CLEANING', 'OTHER']),
  })
  .refine(validTimeWindow);
