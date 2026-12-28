import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../../common/errors/http-error.js';
import {
  distinct,
  id,
  pageQuery,
  pagination,
  parse,
  send,
  sendPage,
} from '../../common/utils/http.js';
import { AdminRole, type PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import { actor, authorize, getPrincipal } from './authorization.js';
import {
  accountIdentity,
  newPassword,
  principalSelect,
} from './auth.service.js';
import { hashPassword } from './password.js';

const role = z.enum(AdminRole).exclude(['SUPER_ADMIN']);
const branchIds = z
  .array(id)
  .max(100)
  .refine((items) => distinct(items, (item) => item));
const assignment = { role, branchIds };
const validAssignment = (item: { role: string; branchIds: string[] }) =>
  item.role === 'BRANCH_MANAGER'
    ? item.branchIds.length > 0
    : item.branchIds.length === 0;
export const createAccountInput = accountIdentity
  .extend({ ...assignment, branchIds: branchIds.default([]) })
  .refine(validAssignment);
export const updateAccountInput = z
  .strictObject({
    ...assignment,
    status: z.enum(['ACTIVE', 'DISABLED']),
    password: newPassword.optional(),
  })
  .refine(validAssignment);
const accountView = {
  ...principalSelect,
  email: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function createAccountsRouter(db: PrismaClient) {
  const router = Router();
  router.use(authorize('accounts'));

  router.get('/', async (request, response) => {
    const query = parse(pageQuery.strict(), request.query);
    const [items, total] = await db.$transaction([
      db.adminAccount.findMany({
        ...pagination(query),
        select: accountView,
        orderBy: [{ displayName: query.order }, { id: 'asc' }],
      }),
      db.adminAccount.count(),
    ]);
    sendPage(response, items, total, query);
  });

  router.post('/', async (request, response) => {
    const {
      password,
      branchIds: branches,
      ...input
    } = parse(createAccountInput, request.body);
    const passwordHash = await hashPassword(password);
    const result = await db.$transaction(async (tx) => {
      const account = await tx.adminAccount.create({
        data: {
          ...input,
          passwordHash,
          branches: {
            createMany: { data: branches.map((branchId) => ({ branchId })) },
          },
        },
        select: accountView,
      });
      await audit(
        tx,
        actor(response),
        'ADMIN_CREATE',
        'AdminAccount',
        account.id,
      );
      return account;
    });
    send(response, result, 201);
  });

  router.patch('/:id', async (request, response) => {
    const adminId = parse(id, request.params.id);
    if (adminId === getPrincipal(response).id) throw new HttpError('FORBIDDEN');
    const {
      password,
      branchIds: branches,
      ...input
    } = parse(updateAccountInput, request.body);
    const passwordHash = password ? await hashPassword(password) : undefined;
    const result = await db.$transaction(async (tx) => {
      const account = await tx.adminAccount.update({
        where: { id: adminId, role: { not: 'SUPER_ADMIN' } },
        data: {
          ...input,
          passwordHash,
          branches: {
            deleteMany: {},
            createMany: { data: branches.map((branchId) => ({ branchId })) },
          },
        },
        select: accountView,
      });
      await tx.adminSession.deleteMany({ where: { adminId } });
      await audit(tx, actor(response), 'ADMIN_UPDATE', 'AdminAccount', adminId);
      return account;
    });
    send(response, result);
  });

  return router;
}
