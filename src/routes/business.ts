import { Router } from 'express';
import { HttpError } from '../common/errors/http-error.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createAuditRouter } from '../modules/audit/audit.routes.js';
import { createAccountsRouter } from '../modules/auth/accounts.routes.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import { createBranchRouters } from '../modules/branches/branches.routes.js';
import { createCatalogueRouters } from '../modules/catalogue/catalogue.routes.js';
import { createCmsRouters } from '../modules/cms/cms.routes.js';
import { createEnquiryRouters } from '../modules/enquiries/enquiries.routes.js';
import { createMediaRouter } from '../modules/media/media.routes.js';

interface BusinessOptions {
  prisma?: PrismaClient;
  secure: boolean;
  corsOrigins: readonly string[];
  mediaOrigins: readonly string[];
}

export function createBusinessRouter({
  prisma,
  secure,
  corsOrigins,
  mediaOrigins,
}: BusinessOptions) {
  const router = Router();
  if (!prisma) {
    router.use(['/admin', '/public'], () => {
      throw new HttpError('NOT_READY');
    });
    return router;
  }

  const admin = Router();
  const publicRouter = Router();
  const auth = createAuthRouter(prisma, secure, corsOrigins);
  const branches = createBranchRouters(prisma);
  const catalogue = createCatalogueRouters(prisma);
  const cms = createCmsRouters(prisma);
  const enquiries = createEnquiryRouters(prisma);

  admin.use((_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  admin.use('/auth', auth.router);
  admin.use(auth.protection);
  admin.use('/accounts', createAccountsRouter(prisma));
  admin.use('/audit-logs', createAuditRouter(prisma));
  admin.use('/branches', branches.admin);
  admin.use('/cms', cms.admin);
  admin.use('/services', catalogue.admin);
  admin.use('/media', createMediaRouter(prisma, mediaOrigins));
  admin.use('/enquiries', enquiries.admin);

  publicRouter.use('/branches', branches.publicRouter);
  publicRouter.use('/services', catalogue.publicRouter);
  publicRouter.use('/contact', enquiries.publicRouter);
  publicRouter.use(cms.publicRouter);

  router.use('/admin', admin);
  router.use('/public', publicRouter);
  return router;
}
