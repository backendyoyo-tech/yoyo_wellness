import { Router } from 'express';
import {
  existing,
  id,
  pageQuery,
  pagination,
  parse,
  send,
  sendPage,
} from '../../common/utils/http.js';
import { versionInput } from '../../common/utils/scheduling.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import {
  actor,
  authorize,
  requireBranchAccess,
} from '../auth/authorization.js';
import {
  assignStaff,
  cancelTimeOff,
  createStaff,
  recordTimeOff,
  replaceSchedule,
  scheduleRelations,
  staffRelations,
  updateStaff,
} from './staff.service.js';
import {
  scheduleInput,
  staffAssignmentInput,
  staffFilters,
  staffInput,
  staffUpdate,
  timeOffInput,
} from './staff.validation.js';

export function createStaffRouter(db: PrismaClient) {
  const router = Router();
  const registryPermission = authorize('staff');
  const schedulePermission = authorize('schedules');

  router.get('/', registryPermission, async (request, response) => {
    const query = parse(staffFilters, request.query);
    const where: Prisma.StaffMemberWhereInput = {
      status: query.status,
      displayName: query.search
        ? { contains: query.search, mode: 'insensitive' }
        : undefined,
    };
    const [items, total] = await db.$transaction([
      db.staffMember.findMany({
        where,
        ...pagination(query),
        include: staffRelations,
        orderBy: [{ displayName: query.order }, { id: 'asc' }],
      }),
      db.staffMember.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  router.post('/', registryPermission, async (request, response) => {
    send(
      response,
      await createStaff(db, parse(staffInput, request.body), actor(response)),
      201,
    );
  });

  router.get(
    '/branches/:branchId',
    schedulePermission,
    async (request, response) => {
      const branchId = parse(id, request.params.branchId);
      requireBranchAccess(response, branchId);
      existing(
        await db.branch.findUnique({
          where: { id: branchId },
          select: { id: true },
        }),
      );
      const query = parse(pageQuery.strict(), request.query);
      const where = { branchId };
      const [items, total] = await db.$transaction([
        db.staffBranchSchedule.findMany({
          where,
          ...pagination(query),
          orderBy: [
            { staff: { displayName: query.order } },
            { staffId: 'asc' },
          ],
          select: {
            branchId: true,
            active: true,
            version: true,
            staff: scheduleRelations.staff,
          },
        }),
        db.staffBranchSchedule.count({ where }),
      ]);
      sendPage(response, items, total, query);
    },
  );
  router.get('/:id', registryPermission, async (request, response) => {
    const staff = existing(
      await db.staffMember.findUnique({
        where: { id: parse(id, request.params.id) },
        include: staffRelations,
      }),
    );
    send(response, staff);
  });
  router.put('/:id', registryPermission, async (request, response) => {
    send(
      response,
      await updateStaff(
        db,
        parse(id, request.params.id),
        parse(staffUpdate, request.body),
        actor(response),
      ),
    );
  });
  router.post(
    '/:id/branches',
    registryPermission,
    async (request, response) => {
      const { branchId } = parse(staffAssignmentInput, request.body);
      send(
        response,
        await assignStaff(
          db,
          parse(id, request.params.id),
          branchId,
          actor(response),
        ),
        201,
      );
    },
  );
  router.get(
    '/:id/branches/:branchId',
    schedulePermission,
    async (request, response) => {
      const branchId = parse(id, request.params.branchId);
      requireBranchAccess(response, branchId);
      const staffId = parse(id, request.params.id);
      const schedule = existing(
        await db.staffBranchSchedule.findUnique({
          where: { staffId_branchId: { staffId, branchId } },
          include: scheduleRelations,
        }),
      );
      send(response, schedule);
    },
  );
  router.put(
    '/:id/branches/:branchId',
    schedulePermission,
    async (request, response) => {
      const branchId = parse(id, request.params.branchId);
      requireBranchAccess(response, branchId);
      send(
        response,
        await replaceSchedule(
          db,
          parse(id, request.params.id),
          branchId,
          parse(scheduleInput, request.body),
          actor(response),
        ),
      );
    },
  );
  router.get('/:id/time-off', registryPermission, async (request, response) => {
    const staffId = parse(id, request.params.id);
    existing(
      await db.staffMember.findUnique({
        where: { id: staffId },
        select: { id: true },
      }),
    );
    const query = parse(pageQuery.strict(), request.query);
    const where = { staffId };
    const [items, total] = await db.$transaction([
      db.staffTimeOff.findMany({
        where,
        ...pagination(query),
        orderBy: [{ startsAt: query.order }, { id: 'asc' }],
      }),
      db.staffTimeOff.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  router.post(
    '/:id/time-off',
    registryPermission,
    async (request, response) => {
      send(
        response,
        await recordTimeOff(
          db,
          parse(id, request.params.id),
          parse(timeOffInput, request.body),
          actor(response),
        ),
        201,
      );
    },
  );
  router.post(
    '/:id/time-off/:entryId/cancel',
    registryPermission,
    async (request, response) => {
      const { version } = parse(versionInput, request.body);
      send(
        response,
        await cancelTimeOff(
          db,
          parse(id, request.params.id),
          parse(id, request.params.entryId),
          version,
          actor(response),
        ),
      );
    },
  );
  return router;
}
