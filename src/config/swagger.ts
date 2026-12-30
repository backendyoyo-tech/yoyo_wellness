import type { Express } from 'express';
import swaggerUi from 'swagger-ui-express';
import { apiBasePath, apiName, apiVersion } from '../common/constants/api.js';
import { businessComponents, businessPaths } from './business.openapi.js';

const openApiDocument = {
  openapi: '3.0.3',
  info: { title: apiName, version: '1.0.0' },
  components: businessComponents,
  paths: {
    ...businessPaths,
    '/health/live': {
      get: {
        summary: 'Check process liveness',
        responses: {
          '200': {
            description: 'Process is running',
            content: {
              'application/json': {
                example: { success: true, data: { status: 'live' } },
              },
            },
          },
        },
      },
    },
    '/health/ready': {
      get: {
        summary: 'Check API and database readiness',
        responses: {
          '200': {
            description: 'API and database are ready',
            content: {
              'application/json': {
                example: { success: true, data: { status: 'ready' } },
              },
            },
          },
          '503': {
            description: 'Service is unavailable',
            content: {
              'application/json': {
                example: {
                  success: false,
                  error: {
                    code: 'NOT_READY',
                    message: 'Service is not ready.',
                  },
                },
              },
            },
          },
        },
      },
    },
    [apiBasePath]: {
      get: {
        summary: 'Get API information',
        responses: {
          '200': {
            description: 'API name and version',
            content: {
              'application/json': {
                example: {
                  success: true,
                  data: { name: apiName, version: apiVersion },
                },
              },
            },
          },
        },
      },
    },
  },
};

export function mountSwagger(
  app: Express,
  customerCrmEnabled = false,
  staffRoomsEnabled = false,
  appointmentsEnabled = false,
) {
  const hidden = [
    ...(customerCrmEnabled
      ? []
      : ['/admin/customers', '/admin/appointments/{id}/customer']),
    ...(staffRoomsEnabled ? [] : ['/admin/staff', '/admin/rooms']),
    ...(staffRoomsEnabled || appointmentsEnabled
      ? []
      : ['/admin/availability']),
    ...(appointmentsEnabled
      ? []
      : [
          '/admin/appointments',
          '/public/appointments',
          '/admin/customers/{id}/appointments',
        ]),
  ];
  const paths = Object.fromEntries(
    Object.entries(openApiDocument.paths).filter(
      ([path]) =>
        !hidden.some((feature) => path.startsWith(`${apiBasePath}${feature}`)),
    ),
  );
  const document = { ...openApiDocument, paths };
  app.get('/docs/openapi.json', (_request, response) => {
    response.json(document);
  });

  app.use('/docs', swaggerUi.serve);
  app.get(
    '/docs/',
    swaggerUi.setup(undefined, {
      customSiteTitle: apiName,
      swaggerOptions: { url: '/docs/openapi.json', validatorUrl: null },
    }),
  );
}
