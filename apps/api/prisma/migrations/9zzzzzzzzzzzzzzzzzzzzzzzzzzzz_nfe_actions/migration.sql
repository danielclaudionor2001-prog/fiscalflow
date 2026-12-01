ALTER TYPE "RegistrationEntity" ADD VALUE 'NFE_HOMOLOGATION_ACTION';
ALTER TABLE "NfeHomologationDocument" DROP CONSTRAINT "NfeHomologationDocument_state_check";
ALTER TABLE "NfeHomologationDocument" ADD CONSTRAINT "NfeHomologationDocument_state_check"
  CHECK ("status" IN ('DRAFT','SIGNED','PENDING','INDETERMINATE','AUTHORIZED','REJECTED','CANCELLED'));
ALTER TABLE "NfeHomologationDocument" DROP CONSTRAINT "NfeHomologationDocument_authorized_check";
ALTER TABLE "NfeHomologationDocument" ADD CONSTRAINT "NfeHomologationDocument_authorized_check"
  CHECK ("status" NOT IN ('AUTHORIZED','CANCELLED') OR ("processedXml" IS NOT NULL AND "protocol" IS NOT NULL AND "authorizedAt" IS NOT NULL));
CREATE TABLE "NfeHomologationAction" (
  "id" TEXT NOT NULL PRIMARY KEY, "organizationId" TEXT NOT NULL, "documentId" TEXT,
  "environment" TEXT NOT NULL DEFAULT 'HOMOLOGATION', "kind" TEXT NOT NULL, "identifier" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL, "inputHash" TEXT NOT NULL, "series" INTEGER NOT NULL, "year" INTEGER NOT NULL,
  "first" INTEGER NOT NULL, "last" INTEGER NOT NULL, "sequence" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT', "unsignedXml" TEXT NOT NULL, "signedXml" TEXT, "processedXml" TEXT,
  "certificateVersion" TEXT, "certificateFingerprint" TEXT, "protocol" TEXT, "responseCode" TEXT, "responseReason" TEXT,
  "attemptedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NfeHomologationAction_environment_check" CHECK ("environment" = 'HOMOLOGATION'),
  CONSTRAINT "NfeHomologationAction_kind_check" CHECK ("kind" IN ('CANCEL','CCE','VOID')),
  CONSTRAINT "NfeHomologationAction_state_check" CHECK ("status" IN ('DRAFT','SIGNED','PENDING','INDETERMINATE','REGISTERED','REJECTED')),
  CONSTRAINT "NfeHomologationAction_range_check" CHECK ("series" BETWEEN 0 AND 889 AND "year" BETWEEN 2026 AND 2099 AND "first" >= 1 AND "last" BETWEEN "first" AND 999999999 AND "last" - "first" < 10000),
  CONSTRAINT "NfeHomologationAction_link_check" CHECK (("kind" = 'VOID' AND "documentId" IS NULL AND "sequence" = 0) OR ("kind" IN ('CANCEL','CCE') AND "documentId" IS NOT NULL AND "first" = "last" AND "sequence" BETWEEN 1 AND 20)),
  CONSTRAINT "NfeHomologationAction_signed_check" CHECK ("status" = 'DRAFT' OR ("signedXml" IS NOT NULL AND "certificateVersion" IS NOT NULL AND "certificateFingerprint" IS NOT NULL)),
  CONSTRAINT "NfeHomologationAction_registered_check" CHECK ("status" <> 'REGISTERED' OR ("processedXml" IS NOT NULL AND "protocol" IS NOT NULL AND "attemptedAt" IS NOT NULL)),
  CONSTRAINT "NfeHomologationAction_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "NfeHomologationAction_document_fkey" FOREIGN KEY ("organizationId", "documentId") REFERENCES "NfeHomologationDocument"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "NfeHomologationAction_organizationId_id_key" ON "NfeHomologationAction"("organizationId", "id");
CREATE UNIQUE INDEX "NfeHomologationAction_organizationId_idempotencyKey_key" ON "NfeHomologationAction"("organizationId", "idempotencyKey");
CREATE UNIQUE INDEX "NfeHomologationAction_organizationId_identifier_key" ON "NfeHomologationAction"("organizationId", "identifier");
CREATE INDEX "NfeHomologationAction_organizationId_createdAt_idx" ON "NfeHomologationAction"("organizationId", "createdAt");
CREATE INDEX "NfeHomologationAction_organizationId_series_kind_first_last_idx" ON "NfeHomologationAction"("organizationId", "series", "kind", "first", "last");
