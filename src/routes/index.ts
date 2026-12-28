import { Router } from 'express';
import { apiName, apiVersion } from '../common/constants/api.js';

export const apiRouter = Router();

apiRouter.get('/', (_request, response) => {
  response.json({
    success: true,
    data: { name: apiName, version: apiVersion },
  });
});
