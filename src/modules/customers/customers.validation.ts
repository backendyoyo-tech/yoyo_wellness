import { z } from 'zod';
import {
  email,
  pageQuery,
  phone,
  slug,
  title,
  version,
} from '../../common/utils/http.js';
import {
  CustomerConsentAction,
  CustomerStatus,
} from '../../generated/prisma/client.js';

export const customerInput = z.strictObject({
  displayName: title,
  email: email.nullable().default(null),
  phone: phone.nullable().default(null),
  status: z.enum(CustomerStatus).default('ACTIVE'),
});

export const customerUpdate = customerInput.extend({
  status: z.enum(CustomerStatus),
  version,
});

export const customerFilters = pageQuery
  .extend({
    status: z.enum(CustomerStatus).optional(),
    search: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const consentInput = z.strictObject({
  version,
  purpose: slug,
  policyVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/),
  action: z.enum(CustomerConsentAction),
});

export const consentFilters = pageQuery
  .extend({ purpose: slug.optional() })
  .strict();
