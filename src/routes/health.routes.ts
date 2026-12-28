import { Router } from 'express';
import { HttpError } from '../common/errors/http-error.js';

export function createHealthRouter(checkReadiness: () => Promise<boolean>) {
  const router = Router();

  router.use((_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/live', (_request, response) => {
    response.json({ success: true, data: { status: 'live' } });
  });

  router.get('/ready', async (_request, response) => {
    if (!(await checkReadiness())) {
      throw new HttpError('NOT_READY');
    }

    response.json({ success: true, data: { status: 'ready' } });
  });

  return router;
}
