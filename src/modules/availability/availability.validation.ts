import { z } from 'zod';
import { id } from '../../common/utils/http.js';

export const availabilityQuery = z.strictObject({
  branchId: id,
  serviceId: id,
  variantId: id.optional(),
  staffId: id.optional(),
  roomId: id.optional(),
  startsAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value)),
  partySize: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(2_147_483_647)),
});

export type AvailabilityQuery = z.infer<typeof availabilityQuery>;
