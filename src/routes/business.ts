import { Router } from 'express';
import { HttpError } from '../common/errors/http-error.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createAppointmentRouters } from '../modules/appointments/appointments.routes.js';
import { createAuditRouter } from '../modules/audit/audit.routes.js';
import { createAccountsRouter } from '../modules/auth/accounts.routes.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import { createAvailabilityRouter } from '../modules/availability/availability.routes.js';
import { createBranchRouters } from '../modules/branches/branches.routes.js';
import { createCatalogueRouters } from '../modules/catalogue/catalogue.routes.js';
import { createCmsRouters } from '../modules/cms/cms.routes.js';
import { createCustomersRouter } from '../modules/customers/customers.routes.js';
import { createEnquiryRouters } from '../modules/enquiries/enquiries.routes.js';
import { createMediaRouter } from '../modules/media/media.routes.js';
import { createRoomsRouter } from '../modules/rooms/rooms.routes.js';
import { createStaffRouter } from '../modules/staff/staff.routes.js';

interface BusinessOptions {
  prisma?: PrismaClient;
  secure: boolean;
  corsOrigins: readonly string[];
  mediaOrigins: readonly string[];
  customerCrmEnabled?: boolean;
  staffRoomsEnabled?: boolean;
  appointmentsEnabled?: boolean;
}

export function createBusinessRouter({
  prisma,
  secure,
  corsOrigins,
  mediaOrigins,
  customerCrmEnabled,
  staffRoomsEnabled,
  appointmentsEnabled,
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
  if (customerCrmEnabled)
    admin.use('/customers', createCustomersRouter(prisma, appointmentsEnabled));
  if (staffRoomsEnabled) {
    admin.use('/staff', createStaffRouter(prisma));
    admin.use('/rooms', createRoomsRouter(prisma));
  }
  if (staffRoomsEnabled || appointmentsEnabled) {
    admin.use(
      '/availability',
      createAvailabilityRouter(prisma, appointmentsEnabled),
    );
  }
  if (appointmentsEnabled) {
    const appointments = createAppointmentRouters(prisma, customerCrmEnabled);
    admin.use('/appointments', appointments.admin);
    publicRouter.use('/appointments', appointments.publicRouter);
  }

  publicRouter.use('/branches', branches.publicRouter);
  publicRouter.use('/services', catalogue.publicRouter);
  publicRouter.use('/contact', enquiries.publicRouter);
  publicRouter.use(cms.publicRouter);

  router.use('/admin', admin);
  router.use('/public', publicRouter);
  return router;
}
