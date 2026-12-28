import type { Prisma } from '../../generated/prisma/client.js';

interface AuditActor {
  adminId?: string;
  requestId?: string;
}

export function audit(
  db: Pick<Prisma.TransactionClient, 'auditEvent'>,
  actor: AuditActor,
  action: string,
  target: string,
  targetId?: string,
) {
  return db.auditEvent.create({
    data: {
      actorId: actor.adminId,
      requestId: actor.requestId,
      action,
      target,
      targetId,
    },
  });
}
