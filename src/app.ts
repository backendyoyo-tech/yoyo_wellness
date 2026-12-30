import express from 'express';
import { apiBasePath } from './common/constants/api.js';
import { createCors } from './config/cors.js';
import { mountSwagger } from './config/swagger.js';
import { errorMiddleware } from './middleware/error.middleware.js';
import { notFoundMiddleware } from './middleware/not-found.middleware.js';
import { requestLogger } from './middleware/request-logger.middleware.js';
import { applySecurityMiddleware } from './middleware/security.middleware.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { createBusinessRouter } from './routes/business.js';
import { createHealthRouter } from './routes/health.routes.js';
import { apiRouter } from './routes/index.js';

interface AppOptions {
  environment: 'development' | 'test' | 'production';
  corsOrigins: readonly string[];
  mediaOrigins?: readonly string[];
  customerCrmEnabled?: boolean;
  staffRoomsEnabled?: boolean;
  appointmentsEnabled?: boolean;
  prisma?: PrismaClient;
  checkReadiness: () => Promise<boolean>;
}

export function createApp(options: AppOptions) {
  const app = express();
  const isProduction = options.environment === 'production';

  app.use(requestLogger);
  applySecurityMiddleware(app, isProduction);
  app.use(createCors(options.corsOrigins));
  app.use(express.json({ limit: '100kb' }));

  app.use('/health', createHealthRouter(options.checkReadiness));
  app.use(apiBasePath, apiRouter);
  app.use(
    apiBasePath,
    createBusinessRouter({
      prisma: options.prisma,
      secure: isProduction,
      corsOrigins: options.corsOrigins,
      mediaOrigins: options.mediaOrigins ?? [],
      customerCrmEnabled: options.customerCrmEnabled,
      staffRoomsEnabled: options.staffRoomsEnabled,
      appointmentsEnabled: options.appointmentsEnabled,
    }),
  );

  if (!isProduction) {
    mountSwagger(
      app,
      options.customerCrmEnabled,
      options.staffRoomsEnabled,
      options.appointmentsEnabled,
    );
  }

  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}
