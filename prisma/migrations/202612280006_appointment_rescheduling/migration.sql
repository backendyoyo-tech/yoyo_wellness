BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "Appointment" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "Appointment_positive_version" CHECK ("version" >= 1);

CREATE TABLE "AppointmentReschedule" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "idempotencyKey" UUID NOT NULL,
  "actorId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "previousStaffId" TEXT NOT NULL,
  "previousRoomId" TEXT NOT NULL,
  "previousStartsAt" TIMESTAMPTZ(3) NOT NULL,
  "previousEndsAt" TIMESTAMPTZ(3) NOT NULL,
  "nextStaffId" TEXT NOT NULL,
  "nextRoomId" TEXT NOT NULL,
  "nextStartsAt" TIMESTAMPTZ(3) NOT NULL,
  "nextEndsAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "AppointmentReschedule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppointmentReschedule_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AppointmentReschedule_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AppointmentReschedule_valid_transition" CHECK (
    "version" >= 2
    AND "previousStartsAt" < "previousEndsAt" AND "nextStartsAt" < "nextEndsAt"
    AND ("previousStartsAt" <> "nextStartsAt" OR "previousStaffId" <> "nextStaffId" OR "previousRoomId" <> "nextRoomId")
  )
);

CREATE UNIQUE INDEX "AppointmentReschedule_appointmentId_version_key" ON "AppointmentReschedule"("appointmentId", "version");
CREATE UNIQUE INDEX "AppointmentReschedule_appointmentId_idempotencyKey_key" ON "AppointmentReschedule"("appointmentId", "idempotencyKey");
CREATE INDEX "AppointmentReschedule_actorId_idx" ON "AppointmentReschedule"("actorId");

COMMIT;
