ALTER TYPE "RegistrationEntity" ADD VALUE 'ASSISTANT_CONNECTION';
ALTER TYPE "RegistrationEntity" ADD VALUE 'ASSISTANT_PROPOSAL';
CREATE TABLE "AssistantConnection" (
 "organizationId" TEXT PRIMARY KEY, "platformScope" TEXT NOT NULL DEFAULT 'PLATFORM', "version" TEXT NOT NULL,
 "sealed" BYTEA NOT NULL, "model" TEXT NOT NULL, "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "AssistantConnection_scope_check" CHECK ("platformScope" = 'PLATFORM'),
 CONSTRAINT "AssistantConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AssistantConnection_platformScope_key" ON "AssistantConnection"("platformScope");
CREATE TABLE "AssistantProposal" (
 "id" TEXT PRIMARY KEY, "organizationId" TEXT NOT NULL, "actorUserId" TEXT NOT NULL, "requestKey" TEXT NOT NULL,
 "inputHash" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'PENDING', "data" JSONB, "errorCode" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "expiresAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "AssistantProposal_state_check" CHECK ("status" IN ('PENDING','READY','FAILED')),
 CONSTRAINT "AssistantProposal_data_check" CHECK ("status" <> 'READY' OR "data" IS NOT NULL),
 CONSTRAINT "AssistantProposal_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AssistantProposal_organizationId_actorUserId_requestKey_key" ON "AssistantProposal"("organizationId","actorUserId","requestKey");
CREATE INDEX "AssistantProposal_organizationId_createdAt_idx" ON "AssistantProposal"("organizationId","createdAt");
CREATE INDEX "Invoice_issued_month_idx" ON "Invoice"("organizationId",COALESCE("authorizedAt","createdAt")) WHERE "discardedAt" IS NULL;
CREATE INDEX "NfeDocument_month_idx" ON "NfeHomologationDocument"("organizationId","environment",COALESCE("authorizedAt","createdAt"));
