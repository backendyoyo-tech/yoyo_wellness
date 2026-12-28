import { Router } from 'express';
import { z } from 'zod';
import {
  pageQuery,
  pagination,
  parse,
  send,
  sendPage,
} from '../../common/utils/http.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import { actor, authorize } from '../auth/authorization.js';
import { createHostedMediaStorage } from './media.storage.js';

export const mediaInput = z.strictObject({
  url: z.url({ protocol: /^https$/ }).max(2048),
  kind: z.enum(['IMAGE', 'VIDEO']),
  altText: z.string().trim().max(300),
});

export function createMediaRouter(
  db: PrismaClient,
  origins: readonly string[],
) {
  const router = Router();
  const storage = createHostedMediaStorage(origins);
  router.use(authorize('media'));
  router.get('/', async (request, response) => {
    const query = parse(pageQuery.strict(), request.query);
    const [items, total] = await db.$transaction([
      db.mediaAsset.findMany({
        ...pagination(query),
        orderBy: [{ createdAt: query.order }, { id: 'asc' }],
      }),
      db.mediaAsset.count(),
    ]);
    sendPage(response, items, total, query);
  });
  router.post('/', async (request, response) => {
    const data = parse(mediaInput, request.body);
    const url = storage.register(data.url);
    const media = await db.$transaction(async (tx) => {
      const asset = await tx.mediaAsset.create({ data: { ...data, url } });
      await audit(
        tx,
        actor(response),
        'MEDIA_REGISTER',
        'MediaAsset',
        asset.id,
      );
      return asset;
    });
    send(response, media, 201);
  });
  return router;
}
