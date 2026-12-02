import type { Prisma } from "@prisma/client";
import { RequestError } from "../http.ts";
import { nfeStateCodes, supportedNfeState } from "./nfe-state.ts";
import { nfeReadiness } from "./nfe-readiness.ts";

// Separate from the NFS-e release. A1/status 107 alone cannot release NF-e production.
export async function nfeProductionAccess(tx: Prisma.TransactionClient, organizationId: string, now = new Date()) {
  const [company, certificate, release] = await Promise.all([
    tx.organization.findUniqueOrThrow({ where: { id: organizationId } }),
    tx.fiscalCertificate.findUnique({ where: { organizationId }, select: { validFrom: true, validUntil: true } }),
    tx.nfeProductionRelease.findUnique({ where: { organizationId }, include: {
      homologationDocument: { select: { environment: true, accessKey: true, status: true, protocol: true } },
    } }),
  ]);
  const cnpj = company.cnpj?.replace(/\D/g, "");
  const homologation = release?.homologationDocument;
  const homologated = Boolean(homologation && homologation.environment === "HOMOLOGATION" &&
    ["AUTHORIZED", "CANCELLED"].includes(homologation.status) && homologation.protocol && homologation.accessKey.slice(6, 20) === cnpj && supportedNfeState(company.state, company.cityIbgeCode) && homologation.accessKey.startsWith(nfeStateCodes[company.state]));
  const released = Boolean(release && !release.revokedAt && release.cnpj === cnpj && homologated);
  const localReady = !company.archivedAt && !company.accessSuspendedAt && nfeReadiness(company, certificate, true, now).localReady;
  return { released, localReady: Boolean(localReady), homologated,
    approvedAt: released ? release!.approvedAt : null,
    accreditationReference: released ? release!.accreditationReference : null,
  };
}

export async function requireNfeProductionAccess(tx: Prisma.TransactionClient, organizationId: string) {
  const access = await nfeProductionAccess(tx, organizationId);
  if (!access.released || !access.localReady) throw new RequestError(409, "nfe-production-not-released");
}
