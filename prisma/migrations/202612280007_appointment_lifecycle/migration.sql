BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TYPE "AppointmentStatus" AS ENUM ('ALLOCATED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW');

ALTER TABLE "Appointment" ADD COLUMN "status" "AppointmentStatus" NOT NULL DEFAULT 'ALLOCATED';

CREATE TABLE "AppointmentStatusChange" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "idempotencyKey" UUID NOT NULL,
  "actorId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "previousStatus" "AppointmentStatus" NOT NULL,
  "nextStatus" "AppointmentStatus" NOT NULL,
  CONSTRAINT "AppointmentStatusChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppointmentStatusChange_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AppointmentStatusChange_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AppointmentStatusChange_valid_transition" CHECK (
    "version" >= 2 AND (
      ("previousStatus" = 'ALLOCATED' AND "nextStatus" IN ('CHECKED_IN', 'NO_SHOW'))
      OR ("previousStatus" = 'CHECKED_IN' AND "nextStatus" = 'IN_PROGRESS')
      OR ("previousStatus" = 'IN_PROGRESS' AND "nextStatus" = 'COMPLETED')
    )
  )
);

CREATE UNIQUE INDEX "AppointmentStatusChange_appointmentId_version_key" ON "AppointmentStatusChange"("appointmentId", "version");
CREATE UNIQUE INDEX "AppointmentStatusChange_appointmentId_idempotencyKey_key" ON "AppointmentStatusChange"("appointmentId", "idempotencyKey");
CREATE INDEX "AppointmentStatusChange_actorId_idx" ON "AppointmentStatusChange"("actorId");

COMMIT;
