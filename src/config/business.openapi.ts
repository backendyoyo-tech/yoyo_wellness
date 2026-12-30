import { z } from 'zod';
import { apiBasePath } from '../common/constants/api.js';
import { versionInput } from '../common/utils/scheduling.js';
import {
  allocateAppointmentInput,
  appointmentCustomerInput,
  appointmentNoteInput,
  appointmentRequestInput,
  appointmentSources,
  appointmentStatuses,
  appointmentTransitionInput,
  bookWalkInInput,
  rescheduleAppointmentInput,
} from '../modules/appointments/appointments.validation.js';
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
  consentInput,
  customerInput,
  customerUpdate,
} from '../modules/customers/customers.validation.js';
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
import {
  roomBlockInput,
  roomCategoryInput,
  roomInput,
  roomUpdate,
} from '../modules/rooms/rooms.validation.js';
import {
  scheduleInput,
  staffAssignmentInput,
  staffInput,
  staffUpdate,
  timeOffInput,
} from '../modules/staff/staff.validation.js';

type Method = 'get' | 'post' | 'put' | 'patch';
interface OperationOptions {
  body?: z.ZodType;
  created?: boolean;
  noContent?: boolean;
  page?: boolean;
  filters?: Record<string, readonly string[] | null>;
  queryParameters?: Array<{
    name: string;
    required?: boolean;
    description?: string;
    schema: object;
  }>;
  permission?: string;
  idempotent?: true | 'required';
  replayDescription?: string;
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
  const parameters: object[] = (options.queryParameters ?? []).map(
    (parameter) => ({ ...parameter, in: 'query' }),
  );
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
      required: options.idempotent === 'required',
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
  if (options.idempotent === true || path.endsWith('/auth/login'))
    responses['429'] = error('Request limit exceeded');
  if (path.endsWith('/auth/login')) {
    responses['401'] = error('Invalid credentials');
    responses['403'] = error('Origin rejected');
  }

  if (options.noContent) responses['204'] = { description: 'Session revoked' };
  else if (options.created) responses['201'] = standardSuccess;
  else responses['200'] = options.page ? paginated : standardSuccess;
  if (options.idempotent || options.replayDescription)
    responses['200'] = {
      ...standardSuccess,
      description:
        options.replayDescription ?? 'Previously accepted submission',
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

endpoint('get', '/admin/customers', 'List and search customer profiles', {
  permission: 'customers',
  page: true,
  filters: { status: ['ACTIVE', 'INACTIVE'], search: null },
});
endpoint('post', '/admin/customers', 'Register a customer profile', {
  permission: 'customers',
  body: customerInput,
  created: true,
});
endpoint('get', '/admin/customers/{id}', 'Read a customer profile', {
  permission: 'customers',
});
endpoint(
  'put',
  '/admin/customers/{id}',
  'Replace a customer profile at the supplied version',
  {
    permission: 'customers',
    body: customerUpdate,
  },
);
endpoint(
  'get',
  '/admin/customers/{id}/consents',
  'List ordered consent events',
  {
    permission: 'customers',
    page: true,
    filters: { purpose: null },
  },
);
endpoint(
  'post',
  '/admin/customers/{id}/consents',
  'Record a consent grant or withdrawal',
  {
    permission: 'customers',
    body: consentInput,
    created: true,
  },
);

endpoint('get', '/admin/staff', 'List staff profiles', {
  permission: 'staff',
  page: true,
  filters: { status: ['ACTIVE', 'INACTIVE'], search: null },
});
endpoint(
  'post',
  '/admin/staff',
  'Create a staff profile and service qualifications',
  {
    permission: 'staff',
    body: staffInput,
    created: true,
  },
);
endpoint(
  'get',
  '/admin/staff/branches/{branchId}',
  'List staff assigned to a branch',
  { permission: 'schedules', page: true },
);
endpoint('get', '/admin/staff/{id}', 'Read a staff profile and assignments', {
  permission: 'staff',
});
endpoint(
  'put',
  '/admin/staff/{id}',
  'Update a staff profile and service qualifications',
  { permission: 'staff', body: staffUpdate },
);
endpoint(
  'post',
  '/admin/staff/{id}/branches',
  'Assign a staff member to a branch',
  { permission: 'staff', body: staffAssignmentInput, created: true },
);
endpoint(
  'get',
  '/admin/staff/{id}/branches/{branchId}',
  'Read recurring branch hours and breaks',
  { permission: 'schedules' },
);
endpoint(
  'put',
  '/admin/staff/{id}/branches/{branchId}',
  'Replace a versioned branch schedule',
  { permission: 'schedules', body: scheduleInput },
);
endpoint(
  'get',
  '/admin/staff/{id}/time-off',
  'List staff time off and cancellation history',
  { permission: 'staff', page: true },
);
endpoint(
  'post',
  '/admin/staff/{id}/time-off',
  'Record a staff time-off window',
  { permission: 'staff', body: timeOffInput, created: true },
);
endpoint(
  'post',
  '/admin/staff/{id}/time-off/{entryId}/cancel',
  'Cancel a staff time-off window',
  { permission: 'staff', body: versionInput },
);

endpoint('get', '/admin/rooms', 'List rooms within the account branch scope', {
  permission: 'rooms',
  page: true,
  filters: {
    branchId: null,
    categoryId: null,
    status: ['ACTIVE', 'INACTIVE'],
    cleaningStatus: ['READY', 'NEEDS_CLEANING', 'CLEANING'],
  },
});
endpoint('post', '/admin/rooms', 'Create a room and equipment configuration', {
  permission: 'rooms',
  body: roomInput,
  created: true,
});
endpoint('get', '/admin/rooms/categories', 'List room categories', {
  permission: 'rooms',
  page: true,
});
endpoint('post', '/admin/rooms/categories', 'Create a room category', {
  permission: 'room-categories',
  body: roomCategoryInput,
  created: true,
});
endpoint('put', '/admin/rooms/categories/{id}', 'Update a room category', {
  permission: 'room-categories',
  body: roomCategoryInput,
});
endpoint('get', '/admin/rooms/{id}', 'Read a room in its assigned branch', {
  permission: 'rooms',
});
endpoint(
  'put',
  '/admin/rooms/{id}',
  'Update room capacity, status, cleaning, and equipment',
  { permission: 'rooms', body: roomUpdate },
);
endpoint(
  'get',
  '/admin/rooms/{id}/blocks',
  'List room blocks and cancellation history',
  { permission: 'rooms', page: true },
);
endpoint(
  'post',
  '/admin/rooms/{id}/blocks',
  'Record a room unavailability window',
  { permission: 'rooms', body: roomBlockInput, created: true },
);
endpoint(
  'post',
  '/admin/rooms/{id}/blocks/{blockId}/cancel',
  'Cancel a room block',
  { permission: 'rooms', body: versionInput },
);

endpoint(
  'get',
  '/admin/availability/check',
  'Check operational availability at a specified instant',
  {
    permission: 'availability',
    queryParameters: [
      { name: 'branchId', required: true, schema: { type: 'string' } },
      { name: 'serviceId', required: true, schema: { type: 'string' } },
      {
        name: 'startsAt',
        required: true,
        description: 'ISO timestamp with an explicit UTC offset or Z.',
        schema: { type: 'string', format: 'date-time' },
      },
      {
        name: 'partySize',
        required: true,
        description: 'Minimum room capacity for this check.',
        schema: { type: 'integer', minimum: 1 },
      },
      {
        name: 'variantId',
        description:
          'Use the recorded duration of a variant of the requested service.',
        schema: { type: 'string' },
      },
      {
        name: 'staffId',
        description: 'Restrict the check to this staff member.',
        schema: { type: 'string' },
      },
      {
        name: 'roomId',
        description: 'Restrict the check to this room.',
        schema: { type: 'string' },
      },
    ],
  },
);

endpoint(
  'post',
  '/public/appointments/requests',
  'Submit an appointment request',
  {
    body: appointmentRequestInput,
    created: true,
    idempotent: true,
  },
);
endpoint(
  'get',
  '/admin/appointments/requests',
  'List appointment requests in authorized branches',
  {
    permission: 'appointments',
    page: true,
    filters: { branchId: null, state: ['REQUESTED', 'ALLOCATED'] },
  },
);
endpoint(
  'get',
  '/admin/appointments/requests/{id}',
  'Read an appointment request',
  { permission: 'appointments' },
);
endpoint(
  'post',
  '/admin/appointments/requests/{id}/book',
  'Allocate a specific staff member and room for the requested interval',
  {
    permission: 'appointments',
    body: allocateAppointmentInput,
    created: true,
    replayDescription:
      'The same staff and room were already allocated for this request',
  },
);
const appointmentListOptions: OperationOptions = {
  permission: 'appointments',
  page: true,
  filters: {
    branchId: null,
    source: appointmentSources,
    status: appointmentStatuses,
  },
  queryParameters: [
    {
      name: 'startsFrom',
      description: 'Include appointments starting at or after this instant',
      schema: { type: 'string', format: 'date-time' },
    },
    {
      name: 'startsBefore',
      description: 'Include appointments starting before this instant',
      schema: { type: 'string', format: 'date-time' },
    },
  ],
};
endpoint(
  'get',
  '/admin/appointments',
  'List allocated appointments in authorized branches',
  appointmentListOptions,
);
endpoint(
  'get',
  '/admin/customers/{id}/appointments',
  'List linked customer bookings in authorized branches',
  appointmentListOptions,
);
endpoint(
  'post',
  '/admin/appointments/walk-ins',
  'Record and allocate a walk-in atomically',
  {
    permission: 'appointments',
    body: bookWalkInInput,
    created: true,
    idempotent: 'required',
    replayDescription:
      'Existing walk-in allocation for the matching branch, key, and payload',
  },
);
endpoint('get', '/admin/appointments/{id}', 'Read an allocated appointment', {
  permission: 'appointments',
});
endpoint(
  'get',
  '/admin/appointments/{id}/notes',
  'List internal appointment notes',
  { permission: 'appointments', page: true },
);
endpoint(
  'post',
  '/admin/appointments/{id}/notes',
  'Append an internal appointment note',
  {
    permission: 'appointments',
    body: appointmentNoteInput,
    created: true,
    idempotent: 'required',
    replayDescription:
      'Existing note for the matching appointment, author, key, and body',
  },
);
endpoint(
  'put',
  '/admin/appointments/{id}/customer',
  'Set or clear the appointment customer link',
  {
    permission: 'appointments and customers',
    body: appointmentCustomerInput,
  },
);
endpoint(
  'post',
  '/admin/appointments/{id}/reschedule',
  'Move an appointment and preserve both allocations in history',
  {
    permission: 'appointments',
    body: rescheduleAppointmentInput,
    created: true,
    idempotent: 'required',
    replayDescription:
      'Existing transition for the matching appointment, key, and payload',
  },
);
endpoint(
  'post',
  '/admin/appointments/{id}/transitions',
  'Record check-in, start, completion, or a no-show',
  {
    permission: 'appointments',
    body: appointmentTransitionInput,
    created: true,
    idempotent: 'required',
    replayDescription:
      'Existing status change for the matching appointment, key, and payload',
  },
);
endpoint(
  'get',
  '/admin/appointments/{id}/history',
  'Read the intake, allocation, reschedule, status, and customer-link history of an appointment',
  {
    permission: 'appointments',
  },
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
