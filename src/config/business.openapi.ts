import { z } from 'zod';
import { apiBasePath } from '../common/constants/api.js';
import {
  createAccountInput,
  updateAccountInput,
} from '../modules/auth/accounts.routes.js';
import { loginInput } from '../modules/auth/auth.service.js';
import {
  branchInput,
  branchUpdate,
} from '../modules/branches/branches.validation.js';
import {
  categoryInput,
  createCategoryInput,
  serviceArchive,
  serviceInput,
  servicePublication,
  serviceUpdate,
} from '../modules/catalogue/catalogue.validation.js';
import { collections } from '../modules/cms/cms.routes.js';
import {
  createContentInput,
  editContentInput,
  publicationInput,
} from '../modules/cms/cms.validation.js';
import { noteInput } from '../modules/enquiries/enquiries.routes.js';
import {
  intakeInput,
  triageInput,
} from '../modules/enquiries/enquiries.service.js';
import { mediaInput } from '../modules/media/media.routes.js';

type Method = 'get' | 'post' | 'put' | 'patch';
interface OperationOptions {
  body?: z.ZodType;
  created?: boolean;
  noContent?: boolean;
  page?: boolean;
  filters?: Record<string, readonly string[] | null>;
  permission?: string;
  idempotent?: boolean;
}

const error = (description: string) => ({
  description,
  content: {
    'application/json': { schema: { $ref: '#/components/schemas/Error' } },
  },
});

const standardSuccess = {
  description: 'Successful response',
  content: {
    'application/json': { schema: { $ref: '#/components/schemas/Success' } },
  },
};
const paginated = {
  description: 'Paginated results',
  content: {
    'application/json': { schema: { $ref: '#/components/schemas/Page' } },
  },
};

const businessPaths: Record<string, Partial<Record<Method, object>>> = {};

function endpoint(
  method: Method,
  path: string,
  summary: string,
  options: OperationOptions = {},
) {
  const parameters: object[] = [];
  for (const match of path.matchAll(/\{(\w+)\}/g)) {
    parameters.push({
      in: 'path',
      name: match[1],
      required: true,
      schema: { type: 'string' },
    });
  }

  if (options.page) {
    parameters.push(
      {
        in: 'query',
        name: 'page',
        schema: { type: 'integer', minimum: 1, maximum: 1000, default: 1 },
      },
      {
        in: 'query',
        name: 'limit',
        schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
      },
      {
        in: 'query',
        name: 'order',
        schema: { type: 'string', enum: ['asc', 'desc'], default: 'asc' },
      },
    );
  }
  for (const [name, values] of Object.entries(options.filters ?? {})) {
    parameters.push({
      in: 'query',
      name,
      schema: { type: 'string', enum: values ?? undefined },
    });
  }
  if (options.permission && method !== 'get') {
    parameters.push({
      in: 'header',
      name: 'X-CSRF-Token',
      required: true,
      schema: { type: 'string' },
    });
  }
  if (options.idempotent) {
    parameters.push({
      in: 'header',
      name: 'Idempotency-Key',
      schema: { type: 'string', format: 'uuid' },
    });
  }

  const responses: Record<string, object> = {
    '400': error('Invalid request data'),
    '404': error('Record not found'),
    '503': error('Backend storage is unavailable'),
  };
  if (options.permission) {
    responses['401'] = error('Session missing, invalid, or expired');
    responses['403'] = error(
      'Insufficient permissions, origin rejected, or CSRF token invalid',
    );
  }
  if (options.body)
    responses['409'] = error('Duplicate, stale version, or conflicting record');
  if (options.idempotent || path.endsWith('/auth/login'))
    responses['429'] = error('Request limit exceeded');
  if (path.endsWith('/auth/login')) {
    responses['401'] = error('Invalid credentials');
    responses['403'] = error('Origin rejected');
  }

  if (options.noContent) responses['204'] = { description: 'Session revoked' };
  else if (options.created) responses['201'] = standardSuccess;
  else responses['200'] = options.page ? paginated : standardSuccess;
  if (options.idempotent)
    responses['200'] = {
      ...standardSuccess,
      description: 'Previously accepted submission',
    };

  const key = apiBasePath + path;
  (businessPaths[key] ??= {})[method] = {
    summary,
    description: options.permission
      ? `Requires ${options.permission}.`
      : undefined,
    tags: [path.startsWith('/public/') ? 'Public' : 'Administration'],
    security: options.permission ? [{ AdminSession: [] }] : undefined,
    parameters,
    requestBody: options.body
      ? {
          required: true,
          content: {
            'application/json': {
              schema: z.toJSONSchema(options.body, {
                io: 'input',
                target: 'openapi-3.0',
                unrepresentable: 'any',
              }),
            },
          },
        }
      : undefined,
    responses,
  };
}

for (const collection of Object.keys(collections)) {
  endpoint('get', `/public/${collection}`, `List published ${collection}`, {
    page: true,
  });
  endpoint(
    'get',
    `/public/${collection}/{slug}`,
    `Read published ${collection} content`,
  );
}
endpoint(
  'post',
  '/public/contact',
  'Submit a general enquiry, complaint or feedback',
  { body: intakeInput, created: true, idempotent: true },
);
endpoint('get', '/public/branches', 'List active branches', { page: true });
endpoint('get', '/public/branches/{slug}', 'Read an active branch');
const serviceFilters = {
  category: null,
  branch: null,
  featured: ['true', 'false'],
  search: null,
};
endpoint('get', '/public/services', 'List published services', {
  page: true,
  filters: serviceFilters,
});
endpoint(
  'get',
  '/public/services/categories',
  'List categories with published services',
  { page: true },
);
endpoint('get', '/public/services/{slug}', 'Read a published service');

endpoint(
  'post',
  '/admin/auth/login',
  'Start an admin session and obtain a CSRF token',
  { body: loginInput },
);
endpoint(
  'get',
  '/admin/auth/session',
  'Read the current session and CSRF token',
  { permission: 'an active session' },
);
endpoint('post', '/admin/auth/logout', 'Revoke the current session', {
  permission: 'an active session',
  noContent: true,
});
endpoint('get', '/admin/accounts', 'List admin accounts', {
  permission: 'accounts',
  page: true,
});
endpoint('post', '/admin/accounts', 'Create an admin account', {
  permission: 'accounts',
  body: createAccountInput,
  created: true,
});
endpoint(
  'patch',
  '/admin/accounts/{id}',
  'Change an account role, status, branch scope, or password',
  { permission: 'accounts', body: updateAccountInput },
);
endpoint('get', '/admin/audit-logs', 'List administrative audit events', {
  permission: 'audit',
  page: true,
  filters: { actorId: null, target: null, targetId: null },
});
endpoint('get', '/admin/branches', 'List branches within the account scope', {
  permission: 'branches',
  page: true,
  filters: { status: ['DRAFT', 'ACTIVE', 'INACTIVE'] },
});
endpoint('post', '/admin/branches', 'Create a branch', {
  permission: 'global branches access',
  body: branchInput,
  created: true,
});
endpoint(
  'get',
  '/admin/branches/{id}',
  'Read a branch within the account scope',
  { permission: 'branches' },
);
endpoint(
  'put',
  '/admin/branches/{id}',
  'Replace branch details and schedules',
  { permission: 'branches', body: branchUpdate },
);
endpoint('get', '/admin/media', 'List hosted media references', {
  permission: 'media',
  page: true,
});
endpoint('post', '/admin/media', 'Register an approved HTTPS media reference', {
  permission: 'media',
  body: mediaInput,
  created: true,
});
endpoint('get', '/admin/services', 'List services', {
  permission: 'catalogue',
  page: true,
  filters: { ...serviceFilters, status: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] },
});
endpoint('post', '/admin/services', 'Create a draft service', {
  permission: 'catalogue',
  body: serviceInput,
  created: true,
});
endpoint('get', '/admin/services/categories', 'List service categories', {
  permission: 'catalogue',
  page: true,
});
endpoint(
  'post',
  '/admin/services/categories',
  'Create a category or subcategory',
  { permission: 'catalogue', body: createCategoryInput, created: true },
);
endpoint(
  'put',
  '/admin/services/categories/{id}',
  'Update category labels and order',
  { permission: 'catalogue', body: categoryInput },
);
endpoint(
  'get',
  '/admin/services/{id}',
  'Read a service and its configurations',
  { permission: 'catalogue' },
);
endpoint(
  'put',
  '/admin/services/{id}',
  'Replace service details and configuration',
  { permission: 'catalogue', body: serviceUpdate },
);
endpoint(
  'post',
  '/admin/services/{id}/publication',
  'Publish or unpublish a service',
  { permission: 'catalogue', body: servicePublication },
);
endpoint(
  'post',
  '/admin/services/{id}/archive',
  'Archive a service without deleting its identity',
  { permission: 'catalogue', body: serviceArchive },
);
endpoint('get', '/admin/cms', 'List content and latest draft revisions', {
  permission: 'cms',
  page: true,
  filters: {
    kind: Object.values(collections),
    publication: ['published', 'draft'],
  },
});
endpoint('post', '/admin/cms', 'Create a draft content record', {
  permission: 'cms',
  body: createContentInput,
  created: true,
});
endpoint('get', '/admin/cms/{id}', 'Read administrative content details', {
  permission: 'cms',
});
endpoint(
  'get',
  '/admin/cms/{id}/revisions',
  'List immutable content revisions',
  { permission: 'cms', page: true },
);
endpoint(
  'put',
  '/admin/cms/{id}/draft',
  'Create a new draft revision using its current version',
  { permission: 'cms', body: editContentInput },
);
endpoint(
  'post',
  '/admin/cms/{id}/publication',
  'Publish the latest draft or withdraw the public revision',
  { permission: 'cms', body: publicationInput },
);
endpoint('get', '/admin/enquiries', 'List and filter support enquiries', {
  permission: 'enquiries',
  page: true,
  filters: {
    kind: ['GENERAL', 'COMPLAINT', 'FEEDBACK'],
    status: ['NEW', 'IN_PROGRESS', 'RESOLVED'],
    branchId: null,
    assignedId: null,
  },
});
endpoint('get', '/admin/enquiries/{id}', 'Read an enquiry', {
  permission: 'enquiries',
});
endpoint(
  'patch',
  '/admin/enquiries/{id}',
  'Assign an enquiry or change its status',
  { permission: 'enquiries', body: triageInput },
);
endpoint('get', '/admin/enquiries/{id}/notes', 'List internal enquiry notes', {
  permission: 'enquiries',
  page: true,
});
endpoint(
  'post',
  '/admin/enquiries/{id}/notes',
  'Add an internal enquiry note',
  { permission: 'enquiries', body: noteInput, created: true },
);

export { businessPaths };

export const businessComponents = {
  securitySchemes: {
    AdminSession: {
      type: 'apiKey',
      in: 'cookie',
      name: '__Host-yoyo_admin',
      description:
        'Production admin session cookie. Development uses yoyo_admin.',
    },
  },
  schemas: {
    Success: {
      type: 'object',
      required: ['success', 'data'],
      properties: {
        success: { type: 'boolean', enum: [true] },
        data: { type: 'object' },
      },
    },
    Page: {
      type: 'object',
      required: ['success', 'data', 'pagination'],
      properties: {
        success: { type: 'boolean', enum: [true] },
        data: { type: 'array', items: { type: 'object' } },
        pagination: {
          type: 'object',
          required: ['page', 'limit', 'total'],
          properties: {
            page: { type: 'integer' },
            limit: { type: 'integer' },
            total: { type: 'integer' },
          },
        },
      },
    },
    Error: {
      type: 'object',
      required: ['success', 'error'],
      properties: {
        success: { type: 'boolean', enum: [false] },
        error: {
          type: 'object',
          required: ['code', 'message'],
          properties: {
            code: { type: 'string' },
            message: { type: 'string' },
          },
        },
      },
    },
  },
};
