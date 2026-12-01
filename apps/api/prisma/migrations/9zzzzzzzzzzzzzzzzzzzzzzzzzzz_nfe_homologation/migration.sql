ALTER TYPE "RegistrationEntity" ADD VALUE 'NFE_HOMOLOGATION_DOCUMENT';

CREATE TABLE "NfeHomologationDocument" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "environment" TEXT NOT NULL DEFAULT 'HOMOLOGATION',
  "idempotencyKey" TEXT NOT NULL,
  "inputHash" TEXT NOT NULL,
  "accessKey" TEXT NOT NULL,
  "series" INTEGER NOT NULL,
  "number" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "unsignedXml" TEXT NOT NULL,
  "signedXml" TEXT,
  "processedXml" TEXT,
  "certificateVersion" TEXT,
  "certificateFingerprint" TEXT,
  "protocol" TEXT,
  "responseCode" TEXT,
  "responseReason" TEXT,
  "attemptedAt" TIMESTAMP(3),
  "authorizedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NfeHomologationDocument_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NfeHomologationDocument_environment_check" CHECK ("environment" = 'HOMOLOGATION'),
  CONSTRAINT "NfeHomologationDocument_state_check" CHECK ("status" IN ('DRAFT','SIGNED','PENDING','INDETERMINATE','AUTHORIZED','REJECTED')),
  CONSTRAINT "NfeHomologationDocument_number_check" CHECK ("series" BETWEEN 0 AND 889 AND "number" BETWEEN 1 AND 999999999),
  CONSTRAINT "NfeHomologationDocument_key_check" CHECK ("accessKey" ~ '^42[0-9]{18}55[0-9]{22}$'),
  CONSTRAINT "NfeHomologationDocument_signed_check" CHECK ("status" = 'DRAFT' OR ("signedXml" IS NOT NULL AND "certificateVersion" IS NOT NULL AND "certificateFingerprint" IS NOT NULL)),
  CONSTRAINT "NfeHomologationDocument_authorized_check" CHECK ("status" <> 'AUTHORIZED' OR ("processedXml" IS NOT NULL AND "protocol" IS NOT NULL AND "authorizedAt" IS NOT NULL)),
  CONSTRAINT "NfeHomologationDocument_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "NfeHomologationDocument_customer_fkey" FOREIGN KEY ("organizationId", "customerId") REFERENCES "Customer"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "NfeHomologationDocument_organizationId_id_key" ON "NfeHomologationDocument"("organizationId", "id");
CREATE UNIQUE INDEX "NfeHomologationDocument_organizationId_idempotencyKey_key" ON "NfeHomologationDocument"("organizationId", "idempotencyKey");
CREATE UNIQUE INDEX "NfeHomologationDocument_organizationId_series_number_key" ON "NfeHomologationDocument"("organizationId", "series", "number");
CREATE UNIQUE INDEX "NfeHomologationDocument_organizationId_accessKey_key" ON "NfeHomologationDocument"("organizationId", "accessKey");
CREATE INDEX "NfeHomologationDocument_organizationId_createdAt_idx" ON "NfeHomologationDocument"("organizationId", "createdAt");
