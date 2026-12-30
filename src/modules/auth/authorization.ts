import type { RequestHandler, Response } from 'express';
import { HttpError } from '../../common/errors/http-error.js';
import { requestId } from '../../common/utils/http.js';
import type { AdminRole } from '../../generated/prisma/client.js';

export type Permission =
  | 'accounts'
  | 'audit'
  | 'branches'
  | 'cms'
  | 'catalogue'
  | 'media'
  | 'enquiries'
  | 'customers'
  | 'staff'
  | 'schedules'
  | 'rooms'
  | 'room-categories'
  | 'availability'
  | 'appointments';

const rolePermissions: Record<AdminRole, readonly Permission[]> = {
  SUPER_ADMIN: [
    'accounts',
    'audit',
    'branches',
    'cms',
    'catalogue',
    'media',
    'enquiries',
    'customers',
    'staff',
    'schedules',
    'rooms',
    'room-categories',
    'availability',
    'appointments',
  ],
  BUSINESS_MANAGER: [
    'branches',
    'cms',
    'catalogue',
    'media',
    'enquiries',
    'customers',
    'staff',
    'schedules',
    'rooms',
    'room-categories',
    'availability',
    'appointments',
  ],
  BRANCH_MANAGER: ['branches', 'schedules', 'rooms', 'availability', 'appointments'],
  CUSTOMER_SUPPORT: ['enquiries'],
  RECEPTIONIST: [],
  THERAPIST: [],
  INVENTORY_MANAGER: [],
  FINANCE_MANAGER: [],
};

export interface Principal {
  id: string;
  displayName: string;
  role: AdminRole;
  branches: { branchId: string }[];
}

export function getPrincipal(response: Response): Principal {
  return response.locals.admin as Principal;
}

export function actor(response: Response) {
  return { adminId: getPrincipal(response).id, requestId: requestId(response) };
}

export function authorize(permission: Permission): RequestHandler {
  return (_request, response, next) => {
    if (!rolePermissions[getPrincipal(response).role].includes(permission)) {
      throw new HttpError('FORBIDDEN');
    }
    next();
  };
}

export function branchScope(principal: Principal) {
  return principal.role === 'BRANCH_MANAGER'
    ? principal.branches.map(({ branchId }) => branchId)
    : undefined;
}

export function requireBranchAccess(response: Response, branchId: string) {
  const allowed = branchScope(getPrincipal(response));
  if (allowed && !allowed.includes(branchId)) throw new HttpError('NOT_FOUND');
}
