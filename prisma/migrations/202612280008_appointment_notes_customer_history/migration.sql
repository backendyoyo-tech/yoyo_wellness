BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "Appointment" ADD COLUMN "customerId" TEXT,
  ADD CONSTRAINT "Appointment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Appointment_customerId_startsAt_id_idx" ON "Appointment"("customerId", "startsAt", "id");

CREATE TABLE "AppointmentNote" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "idempotencyKey" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AppointmentNote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppointmentNote_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AppointmentNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AppointmentNote_body_length" CHECK (char_length(btrim("body")) BETWEEN 1 AND 4000)
);

CREATE UNIQUE INDEX "AppointmentNote_appointmentId_idempotencyKey_key" ON "AppointmentNote"("appointmentId", "idempotencyKey");
CREATE INDEX "AppointmentNote_appointmentId_createdAt_id_idx" ON "AppointmentNote"("appointmentId", "createdAt", "id");
CREATE INDEX "AppointmentNote_authorId_idx" ON "AppointmentNote"("authorId");

CREATE TABLE "AppointmentCustomerChange" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "previousCustomerId" TEXT,
  "nextCustomerId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AppointmentCustomerChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppointmentCustomerChange_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AppointmentCustomerChange_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AppointmentCustomerChange_valid_transition" CHECK ("version" >= 2 AND "previousCustomerId" IS DISTINCT FROM "nextCustomerId")
);

CREATE UNIQUE INDEX "AppointmentCustomerChange_appointmentId_version_key" ON "AppointmentCustomerChange"("appointmentId", "version");
CREATE INDEX "AppointmentCustomerChange_actorId_idx" ON "AppointmentCustomerChange"("actorId");

COMMIT;
