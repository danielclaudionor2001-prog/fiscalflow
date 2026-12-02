ALTER TYPE "RegistrationEntity" ADD VALUE 'NFE_PRODUCTION_DOCUMENT';
ALTER TYPE "RegistrationEntity" ADD VALUE 'NFE_PRODUCTION_ACTION';
ALTER TYPE "RegistrationEntity" ADD VALUE 'NFE_PRODUCTION_RELEASE';
ALTER TABLE "NfeHomologationDocument" DROP CONSTRAINT "NfeHomologationDocument_environment_check";
ALTER TABLE "NfeHomologationDocument" ADD CONSTRAINT "NfeHomologationDocument_environment_check" CHECK ("environment" IN ('HOMOLOGATION','PRODUCTION'));
ALTER TABLE "NfeHomologationAction" DROP CONSTRAINT "NfeHomologationAction_environment_check";
ALTER TABLE "NfeHomologationAction" ADD CONSTRAINT "NfeHomologationAction_environment_check" CHECK ("environment" IN ('HOMOLOGATION','PRODUCTION'));
DROP INDEX "NfeHomologationDocument_organizationId_series_number_key";
DROP INDEX "NfeHomologationDocument_organizationId_accessKey_key";
DROP INDEX "NfeHomologationAction_organizationId_identifier_key";
CREATE UNIQUE INDEX "NfeHomologationDocument_organizationId_environment_series_number_key" ON "NfeHomologationDocument"("organizationId","environment","series","number");
CREATE UNIQUE INDEX "NfeHomologationDocument_organizationId_environment_accessKey_key" ON "NfeHomologationDocument"("organizationId","environment","accessKey");
CREATE UNIQUE INDEX "NfeHomologationAction_organizationId_environment_identifier_key" ON "NfeHomologationAction"("organizationId","environment","identifier");
CREATE UNIQUE INDEX "NfeHomologationDocument_organizationId_id_environment_key" ON "NfeHomologationDocument"("organizationId","id","environment");
ALTER TABLE "NfeHomologationAction" DROP CONSTRAINT "NfeHomologationAction_document_fkey";
ALTER TABLE "NfeHomologationAction" ADD CONSTRAINT "NfeHomologationAction_document_fkey" FOREIGN KEY ("organizationId","documentId","environment") REFERENCES "NfeHomologationDocument"("organizationId","id","environment") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "NfeProductionRelease" (
  "organizationId" TEXT PRIMARY KEY,
  "cnpj" VARCHAR(14) NOT NULL,
  "homologationDocumentId" TEXT NOT NULL,
  "accreditationReference" VARCHAR(500) NOT NULL,
  "approvedBy" TEXT NOT NULL,
  "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "NfeProductionRelease_cnpj_check" CHECK ("cnpj" ~ '^[0-9]{14}$'),
  CONSTRAINT "NfeProductionRelease_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "NfeProductionRelease_document_fkey" FOREIGN KEY ("organizationId","homologationDocumentId") REFERENCES "NfeHomologationDocument"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
