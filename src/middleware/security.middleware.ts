import type { Express } from 'express';
import helmet from 'helmet';

export function applySecurityMiddleware(app: Express, isProduction: boolean) {
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { 'upgrade-insecure-requests': isProduction ? [] : null },
      },
    }),
  );
}
