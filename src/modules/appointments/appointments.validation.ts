import { z } from 'zod';
import {
  email,
  id,
  pageQuery,
  phone,
  title,
  version,
} from '../../common/utils/http.js';
import { AppointmentStatus } from '../../generated/prisma/enums.js';
import { availabilityQuery } from '../availability/availability.validation.js';

const requestDetails = availabilityQuery
  .omit({ staffId: true, roomId: true })
  .extend({ partySize: z.number().int().min(1).max(2_147_483_647) });

const contactDetails = {
  contactName: title,
  email: email.nullable().default(null),
  phone: phone.nullable().default(null),
};

export const appointmentRequestInput = requestDetails
  .extend({ preferredStaffId: id.optional(), ...contactDetails })
  .refine((input) => input.email !== null || input.phone !== null);

export const allocateAppointmentInput = z.strictObject({
  staffId: id,
  roomId: id,
});

export const rescheduleAppointmentInput = allocateAppointmentInput.extend({
  version,
  startsAt: availabilityQuery.shape.startsAt,
});

export const appointmentStatuses = Object.values(AppointmentStatus);
const appointmentStatus = z.enum(AppointmentStatus);
export const appointmentTransitionInput = z.strictObject({
  version,
  status: appointmentStatus.exclude(['ALLOCATED']),
});

export const appointmentNoteInput = z.strictObject({
  body: z.string().trim().min(1).max(4000),
});

export const appointmentCustomerInput = z.strictObject({
  customerId: id.nullable(),
  version,
});

export const bookWalkInInput = requestDetails.extend({
  ...contactDetails,
  ...allocateAppointmentInput.shape,
});
export const appointmentSources = ['PUBLIC_REQUEST', 'WALK_IN'] as const;
export const appointmentRequestFilters = pageQuery
  .extend({
    branchId: id.optional(),
    state: z.enum(['REQUESTED', 'ALLOCATED']).optional(),
  })
  .strict();
export const appointmentFilters = pageQuery
  .extend({
    branchId: id.optional(),
    source: z.enum(appointmentSources).optional(),
    status: appointmentStatus.optional(),
    startsFrom: availabilityQuery.shape.startsAt.optional(),
    startsBefore: availabilityQuery.shape.startsAt.optional(),
  })
  .strict()
  .refine(
    ({ startsFrom, startsBefore }) =>
      !startsFrom || !startsBefore || startsFrom < startsBefore,
  );
