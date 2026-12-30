BEGIN;

-- CreateEnum
CREATE TYPE "CustomerStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "CustomerConsentAction" AS ENUM ('GRANTED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "emailVerifiedAt" TIMESTAMP(3),
    "phoneVerifiedAt" TIMESTAMP(3),
    "status" "CustomerStatus" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerConsentEvent" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "purpose" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "action" "CustomerConsentAction" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerConsentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Customer_status_displayName_id_idx" ON "Customer"("status", "displayName", "id");

-- CreateIndex
CREATE INDEX "Customer_email_idx" ON "Customer"("email");

-- CreateIndex
CREATE INDEX "Customer_phone_idx" ON "Customer"("phone");

-- CreateIndex
CREATE INDEX "CustomerConsentEvent_customerId_purpose_sequence_idx" ON "CustomerConsentEvent"("customerId", "purpose", "sequence");

-- CreateIndex
CREATE INDEX "CustomerConsentEvent_recordedById_idx" ON "CustomerConsentEvent"("recordedById");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerConsentEvent_customerId_sequence_key" ON "CustomerConsentEvent"("customerId", "sequence");

-- AddForeignKey
ALTER TABLE "CustomerConsentEvent" ADD CONSTRAINT "CustomerConsentEvent_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerConsentEvent" ADD CONSTRAINT "CustomerConsentEvent_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Customer" ADD CONSTRAINT "Customer_valid_version_and_verification"
  CHECK ("version" >= 1 AND ("emailVerifiedAt" IS NULL OR "email" IS NOT NULL)
    AND ("phoneVerifiedAt" IS NULL OR "phone" IS NOT NULL));
ALTER TABLE "CustomerConsentEvent" ADD CONSTRAINT "CustomerConsentEvent_valid_sequence"
  CHECK ("sequence" >= 2);

COMMIT;
