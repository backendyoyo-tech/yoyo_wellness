import { Router } from 'express';
import { parse, send } from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { authorize, requireBranchAccess } from '../auth/authorization.js';
import { checkAvailability } from './availability.service.js';
import { availabilityQuery } from './availability.validation.js';

export function createAvailabilityRouter(
  db: PrismaClient,
  appointmentsEnabled = false,
) {
  const router = Router();
  router.get('/check', authorize('availability'), async (request, response) => {
    const query = parse(availabilityQuery, request.query);
    requireBranchAccess(response, query.branchId);
    send(response, await checkAvailability(db, query, appointmentsEnabled));
  });
  return router;
}
