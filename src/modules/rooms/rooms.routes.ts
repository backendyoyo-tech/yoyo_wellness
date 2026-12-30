import { Router } from 'express';
import {
  id,
  pageQuery,
  pagination,
  parse,
  send,
  sendPage,
} from '../../common/utils/http.js';
import { versionInput } from '../../common/utils/scheduling.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import {
  actor,
  authorize,
  branchScope,
  getPrincipal,
  requireBranchAccess,
} from '../auth/authorization.js';
import {
  cancelRoomBlock,
  createRoom,
  createRoomBlock,
  roomRelations,
  scopedRoom,
  updateRoom,
} from './rooms.service.js';
import {
  roomBlockInput,
  roomCategoryInput,
  roomFilters,
  roomInput,
  roomUpdate,
} from './rooms.validation.js';

export function createRoomsRouter(db: PrismaClient) {
  const router = Router();
  router.use(authorize('rooms'));

  router.get('/categories', async (request, response) => {
    const query = parse(pageQuery.strict(), request.query);
    const [items, total] = await db.$transaction([
      db.roomCategory.findMany({
        ...pagination(query),
        orderBy: [{ name: query.order }, { id: 'asc' }],
      }),
      db.roomCategory.count(),
    ]);
    sendPage(response, items, total, query);
  });

  router.post(
    '/categories',
    authorize('room-categories'),
    async (request, response) => {
      const input = parse(roomCategoryInput, request.body);
      const category = await db.$transaction(async (tx) => {
        const created = await tx.roomCategory.create({ data: input });
        await audit(
          tx,
          actor(response),
          'ROOM_CATEGORY_CREATE',
          'RoomCategory',
          created.id,
        );
        return created;
      });
      send(response, category, 201);
    },
  );

  router.put(
    '/categories/:id',
    authorize('room-categories'),
    async (request, response) => {
      const categoryId = parse(id, request.params.id);
      const input = parse(roomCategoryInput, request.body);
      const category = await db.$transaction(async (tx) => {
        const updated = await tx.roomCategory.update({
          where: { id: categoryId },
          data: input,
        });
        await audit(
          tx,
          actor(response),
          'ROOM_CATEGORY_UPDATE',
          'RoomCategory',
          categoryId,
        );
        return updated;
      });
      send(response, category);
    },
  );

  router.get('/', async (request, response) => {
    const query = parse(roomFilters, request.query);
    const scope = branchScope(getPrincipal(response));
    if (query.branchId) requireBranchAccess(response, query.branchId);
    const where = {
      branchId: query.branchId ?? (scope ? { in: scope } : undefined),
      categoryId: query.categoryId,
      status: query.status,
      cleaningStatus: query.cleaningStatus,
    };
    const [items, total] = await db.$transaction([
      db.room.findMany({
        where,
        ...pagination(query),
        include: roomRelations,
        orderBy: [{ name: query.order }, { id: 'asc' }],
      }),
      db.room.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  router.post('/', async (request, response) => {
    const input = parse(roomInput, request.body);
    requireBranchAccess(response, input.branchId);
    send(response, await createRoom(db, input, actor(response)), 201);
  });
  router.get('/:id', async (request, response) => {
    send(
      response,
      await scopedRoom(
        db,
        parse(id, request.params.id),
        branchScope(getPrincipal(response)),
      ),
    );
  });
  router.put('/:id', async (request, response) => {
    const room = await scopedRoom(
      db,
      parse(id, request.params.id),
      branchScope(getPrincipal(response)),
    );
    send(
      response,
      await updateRoom(
        db,
        room.id,
        parse(roomUpdate, request.body),
        actor(response),
      ),
    );
  });
  router.get('/:id/blocks', async (request, response) => {
    const room = await scopedRoom(
      db,
      parse(id, request.params.id),
      branchScope(getPrincipal(response)),
    );
    const query = parse(pageQuery.strict(), request.query);
    const where = { roomId: room.id };
    const [items, total] = await db.$transaction([
      db.roomBlock.findMany({
        where,
        ...pagination(query),
        orderBy: [{ startsAt: query.order }, { id: 'asc' }],
      }),
      db.roomBlock.count({ where }),
    ]);
    sendPage(response, items, total, query);
  });
  router.post('/:id/blocks', async (request, response) => {
    const room = await scopedRoom(
      db,
      parse(id, request.params.id),
      branchScope(getPrincipal(response)),
    );
    send(
      response,
      await createRoomBlock(
        db,
        room.id,
        parse(roomBlockInput, request.body),
        actor(response),
      ),
      201,
    );
  });
  router.post('/:id/blocks/:blockId/cancel', async (request, response) => {
    const room = await scopedRoom(
      db,
      parse(id, request.params.id),
      branchScope(getPrincipal(response)),
    );
    const { version } = parse(versionInput, request.body);
    send(
      response,
      await cancelRoomBlock(
        db,
        room.id,
        parse(id, request.params.blockId),
        version,
        actor(response),
      ),
    );
  });
  return router;
}
