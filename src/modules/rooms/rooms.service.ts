import type { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import { existing, requireChanged } from '../../common/utils/http.js';
import { overlappingWindow } from '../../common/utils/scheduling.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import type { actor } from '../auth/authorization.js';
import type {
  roomBlockInput,
  roomInput,
  roomUpdate,
} from './rooms.validation.js';

type Actor = ReturnType<typeof actor>;

export const roomRelations = {
  category: { select: { id: true, slug: true, name: true } },
  equipment: { orderBy: { code: 'asc' } },
} satisfies Prisma.RoomInclude;

export function createRoom(
  db: PrismaClient,
  { equipment, ...input }: z.infer<typeof roomInput>,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    const room = await tx.room.create({
      data: { ...input, equipment: { create: equipment } },
      include: roomRelations,
    });
    await audit(tx, by, 'ROOM_CREATE', 'Room', room.id);
    return room;
  });
}

async function changeRoomVersion(
  tx: Prisma.TransactionClient,
  id: string,
  version: number,
  update: Prisma.RoomUncheckedUpdateManyInput = {},
) {
  const result = await tx.room.updateMany({
    where: { id, version },
    data: { ...update, version: { increment: 1 } },
  });
  requireChanged(result.count);
}

export function updateRoom(
  db: PrismaClient,
  id: string,
  { version, equipment, ...input }: z.infer<typeof roomUpdate>,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    await changeRoomVersion(tx, id, version, input);
    await tx.roomEquipment.deleteMany({ where: { roomId: id } });
    await tx.roomEquipment.createMany({
      data: equipment.map((item) => ({ ...item, roomId: id })),
    });
    await audit(tx, by, 'ROOM_UPDATE', 'Room', id);
    return tx.room.findUniqueOrThrow({ where: { id }, include: roomRelations });
  });
}

export function createRoomBlock(
  db: PrismaClient,
  roomId: string,
  { version, ...window }: z.infer<typeof roomBlockInput>,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    await changeRoomVersion(tx, roomId, version);
    const overlap = await tx.roomBlock.findFirst({
      where: { roomId, ...overlappingWindow(window) },
      select: { id: true },
    });
    if (overlap) throw new HttpError('CONFLICT');
    const block = await tx.roomBlock.create({ data: { roomId, ...window } });
    await audit(tx, by, 'ROOM_BLOCK_ADD', 'Room', roomId);
    return { block, roomVersion: version + 1 };
  });
}

export function cancelRoomBlock(
  db: PrismaClient,
  roomId: string,
  id: string,
  version: number,
  by: Actor,
) {
  return db.$transaction(async (tx) => {
    await changeRoomVersion(tx, roomId, version);
    const result = await tx.roomBlock.updateMany({
      where: { id, roomId, cancelledAt: null },
      data: { cancelledAt: new Date() },
    });
    requireChanged(result.count);
    await audit(tx, by, 'ROOM_BLOCK_CANCEL', 'Room', roomId);
    return {
      block: await tx.roomBlock.findUniqueOrThrow({ where: { id } }),
      roomVersion: version + 1,
    };
  });
}

export async function scopedRoom(
  db: PrismaClient,
  id: string,
  allowed: string[] | undefined,
) {
  return existing(
    await db.room.findFirst({
      where: { id, branchId: allowed ? { in: allowed } : undefined },
      include: roomRelations,
    }),
  );
}
