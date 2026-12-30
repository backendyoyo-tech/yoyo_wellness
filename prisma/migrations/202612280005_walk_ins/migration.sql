BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TYPE "AppointmentSource" AS ENUM ('PUBLIC_REQUEST', 'WALK_IN');

ALTER TABLE "AppointmentRequest"
  ADD COLUMN "source" "AppointmentSource" NOT NULL DEFAULT 'PUBLIC_REQUEST',
  DROP CONSTRAINT "AppointmentRequest_valid_request",
  ADD CONSTRAINT "AppointmentRequest_valid_request" CHECK (
    ("source" = 'WALK_IN' OR "email" IS NOT NULL OR "phone" IS NOT NULL)
    AND "partySize" > 0
    AND "durationMinutes" BETWEEN 1 AND 1440
    AND (("submissionKey" IS NULL) = ("submissionHash" IS NULL))
    AND ("variantId" IS NULL OR "variantName" IS NOT NULL)
  );

COMMIT;
