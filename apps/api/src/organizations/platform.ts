import express from "express";
import type { RequestHandler } from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { emailSchema } from "../auth/credentials.ts";
import { authorize, type AuthSession } from "../auth/sessions.ts";
import { asyncRoute, parseInput, RequestError } from "../http.ts";
import { recordRegistration, tenantActor } from "../registrations/catalog.ts";
import { organizationDocumentView, organizationSubscriberCreate, pagination, recordId } from "../registrations/input.ts";
import { lockActiveOrganization } from "./access.ts";
import { certificateIsCurrent, productionAccess } from "./production-access.ts";

import { nfeStateCodes, supportedNfeState } from "../fiscal/nfe-state.ts";
import { nfeProductionAccess } from "../fiscal/nfe-production-access.ts";
import { nfeReadiness } from "../fiscal/nfe-readiness.ts";

const inviteHash = z.string().regex(/^[a-f0-9]{64}$/);
const companyInput = organizationSubscriberCreate.safeExtend({
  ownerEmail: emailSchema,
  ownerName: z.string().trim().min(1).max(120),
  inviteHash,
});
const inviteInput = z.strictObject({ inviteHash });
const accessInput = z.strictObject({ suspended: z.boolean() });
const issuanceInput = z.discriminatedUnion("enabled", [
  z.strictObject({ enabled: z.literal(true), accredited: z.literal(true) }),
  z.strictObject({ enabled: z.literal(false) }),
]);
const companySelect = {
  id: true, legalName: true, cnpj: true, cpf: true, accessSuspendedAt: true,
  productionIssuanceEnabled: true,
  fiscalCertificate: { select: { validFrom: true, validUntil: true } },
  accessInvitation: { select: { email: true, expiresAt: true } },
} satisfies Prisma.OrganizationSelect;

function invitationExpiry() {
  return new Date(Date.now() + 48 * 60 * 60 * 1000);
}

export const platformOwnerOnly: RequestHandler = (_req, res, next) => {
  const { membership } = res.locals.auth as AuthSession;
  if (membership.role !== "OWNER" || !membership.platformOwner) {
    next(new RequestError(403, "insufficient-role"));
    return;
  }
  next();
};

export async function requirePlatformOwner(tx: Prisma.TransactionClient, actor: ReturnType<typeof tenantActor>) {
  if (!await lockActiveOrganization(tx, actor.organizationId)) throw new RequestError(401, "authentication-required");
  const binding = await tx.membership.findUnique({
    where: { userId_organizationId: { userId: actor.actorUserId, organizationId: actor.organizationId } },
    select: { role: true, platformOwner: true },
  });
  if (binding?.role !== "OWNER" || !binding.platformOwner) throw new RequestError(403, "insufficient-role");
}

export async function lockManagedCompany(tx: Prisma.TransactionClient, id: string) {
  const allowed = await tx.organization.findUnique({
    where: { id, archivedAt: null, memberships: { none: { platformOwner: true } } }, select: { id: true },
  });
  if (!allowed) throw new RequestError(404, "company-unavailable");
  await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${id} FOR UPDATE`;
  const company = await tx.organization.findUnique({
    where: { id, archivedAt: null, memberships: { none: { platformOwner: true } } },
    select: companySelect,
  });
  if (!company) throw new RequestError(404, "company-unavailable");
  return company;
}

export function createPlatformRouter(prisma: PrismaClient, cookieName: string, legacyProductionCnpjs?: ReadonlySet<string>, nfeOptions: { allowLoopback?: boolean; vaultEnabled?: boolean } = {}) {
  const router = express.Router();
  router.use(authorize(prisma, cookieName, "OWNER"), platformOwnerOnly);
  const json = express.json({ limit: "4kb" });
  const limitIssuanceChanges = rateLimit({
    windowMs: 60_000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false,
    identifier: "platform-issuance-changes", keyGenerator: (_req, res) => tenantActor(res).organizationId,
    message: { code: "rate-limited" },
  });

  function companyView({ cnpj, cpf, fiscalCertificate, productionIssuanceEnabled, ...row }:
    Prisma.OrganizationGetPayload<{ select: typeof companySelect }>) {
    return {
      ...row,
      ...organizationDocumentView({ cnpj, cpf }),
      issuance: {
        mode: productionAccess({ cnpj, productionIssuanceEnabled }, legacyProductionCnpjs) ?? "disabled",
        certificateValid: certificateIsCurrent(fiscalCertificate),
        available: legacyProductionCnpjs !== undefined,
      },
    };
  }

  router.get("/companies", asyncRoute(async (req, res) => {
    const { page, limit } = parseInput(pagination, req.query);
    const rows = await prisma.organization.findMany({
      where: { archivedAt: null, memberships: { none: { platformOwner: true } } },
      select: companySelect,
      orderBy: [{ legalName: "asc" }, { id: "asc" }],
      skip: (page - 1) * limit, take: limit + 1,
    });
    res.json({ items: rows.slice(0, limit).map(companyView), hasNext: rows.length > limit });
  }));

  router.post("/companies", json, asyncRoute(async (req, res) => {
    const { ownerEmail, ownerName, inviteHash: tokenHash, ...data } = parseInput(companyInput, req.body);
    const actor = tenantActor(res);
    const company = await prisma.$transaction(async (tx) => {
      await requirePlatformOwner(tx, actor);
      const created = await tx.organization.create({
        data: {
          ...data,
          accessInvitation: { create: { tokenHash, email: ownerEmail, name: ownerName, expiresAt: invitationExpiry() } },
        },
        select: companySelect,
      });
      await recordRegistration(tx, { ...actor, organizationId: created.id }, "ORGANIZATION", created.id, "CREATED");
      return created;
    });
    res.status(201).json(companyView(company));
  }));

  router.post("/companies/:id/invitation", json, asyncRoute(async (req, res) => {
    const id = parseInput(recordId, req.params.id);
    const { inviteHash: tokenHash } = parseInput(inviteInput, req.body);
    const actor = tenantActor(res);
    const company = await prisma.$transaction(async (tx) => {
      await requirePlatformOwner(tx, actor);
      const current = await lockManagedCompany(tx, id);
      if (current.accessSuspendedAt || !current.accessInvitation) throw new RequestError(409, "invitation-unavailable");
      const expiresAt = invitationExpiry();
      await tx.organizationInvitation.update({ where: { organizationId: id }, data: { tokenHash, expiresAt } });
      await recordRegistration(tx, { ...actor, organizationId: id }, "ORGANIZATION", id, "UPDATED");
      return { ...current, accessInvitation: { ...current.accessInvitation, expiresAt } };
    });
    res.json(companyView(company));
  }));

  router.patch("/companies/:id/access", json, asyncRoute(async (req, res) => {
    const id = parseInput(recordId, req.params.id);
    const { suspended } = parseInput(accessInput, req.body);
    const actor = tenantActor(res);
    const company = await prisma.$transaction(async (tx) => {
      await requirePlatformOwner(tx, actor);
      const current = await lockManagedCompany(tx, id);
      if (Boolean(current.accessSuspendedAt) === suspended) return current;
      const updated = await tx.organization.update({
        where: { id }, data: { accessSuspendedAt: suspended ? new Date() : null }, select: companySelect,
      });
      if (suspended) await tx.session.deleteMany({ where: { organizationId: id } });
      await recordRegistration(tx, { ...actor, organizationId: id }, "ORGANIZATION", id,
        suspended ? "ACCESS_SUSPENDED" : "ACCESS_REACTIVATED");
      return updated;
    });
    res.json(companyView(company));
  }));

  router.patch("/companies/:id/issuance", limitIssuanceChanges, json, asyncRoute(async (req, res) => {
    const id = parseInput(recordId, req.params.id);
    const { enabled } = parseInput(issuanceInput, req.body);
    const actor = tenantActor(res);
    const company = await prisma.$transaction(async (tx) => {
      await requirePlatformOwner(tx, actor);
      const current = await lockManagedCompany(tx, id);
      if (!current.cnpj) throw new RequestError(409, "issuer-cnpj-required");
      if (enabled) {
        if (!legacyProductionCnpjs) throw new RequestError(503, "certificate-unavailable");
        if (current.accessSuspendedAt || current.accessInvitation) throw new RequestError(409, "company-access-inactive");
        const owner = await tx.membership.findFirst({ where: { organizationId: id, role: "OWNER" }, select: { userId: true } });
        if (!owner) throw new RequestError(409, "company-access-inactive");
        if (!certificateIsCurrent(current.fiscalCertificate)) throw new RequestError(409, "valid-certificate-required");
      }
      if (current.productionIssuanceEnabled === enabled) return current;
      const updated = await tx.organization.update({
        where: { id }, data: { productionIssuanceEnabled: enabled }, select: companySelect,
      });
      await recordRegistration(tx, { ...actor, organizationId: id }, "ORGANIZATION", id,
        enabled ? "PRODUCTION_ISSUANCE_ENABLED" : "PRODUCTION_ISSUANCE_DISABLED");
      return updated;
    });
    res.set("Cache-Control", "no-store").json(companyView(company));
  }));

  // The platform owner's own company may manage its NF-e release without exposing
  // suspension/invitation controls for the platform account. Lock it exclusively
  // before requirePlatformOwner's shared lock to avoid concurrent lock upgrades.
  async function lockNfeCompany(tx: Prisma.TransactionClient, actor: ReturnType<typeof tenantActor>, id: string) {
    if (id !== actor.organizationId) {
      await requirePlatformOwner(tx, actor);
      return lockManagedCompany(tx, id);
    }
    await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${id} FOR UPDATE`;
    await requirePlatformOwner(tx, actor);
    return tx.organization.findUniqueOrThrow({ where: { id }, select: companySelect });
  }

  router.get("/companies/:id/nfe-production", asyncRoute(async (req, res) => {
    const id = parseInput(recordId, req.params.id), actor = tenantActor(res);
    const view = await prisma.$transaction(async (tx) => {
      await lockNfeCompany(tx, actor, id);
      const [access, homologations] = await Promise.all([nfeProductionAccess(tx, id),
        tx.nfeHomologationDocument.findMany({ where: { organizationId: id, environment: "HOMOLOGATION", status: { in: ["AUTHORIZED", "CANCELLED"] }, protocol: { not: null } },
          select: { id: true, series: true, number: true, authorizedAt: true, protocol: true }, orderBy: { authorizedAt: "desc" }, take: 100 }),
      ]);
      return { ...access, homologations };
    });
    res.set("Cache-Control", "no-store").json(view);
  }));
  router.post("/companies/:id/nfe-production", limitIssuanceChanges, json, asyncRoute(async (req, res) => {
    const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
    if (!req.secure && !(nfeOptions.allowLoopback && local)) throw new RequestError(403, "secure-connection-required");
    const id = parseInput(recordId, req.params.id), actor = tenantActor(res);
    const input = parseInput(z.discriminatedUnion("enabled", [
      z.strictObject({ enabled: z.literal(false) }),
      z.strictObject({ enabled: z.literal(true), accredited: z.literal(true), pafReviewed: z.literal(true), taxesReviewed: z.literal(true),
        homologationDocumentId: recordId, accreditationReference: z.string().trim().min(10).max(500).refine(s => !/[\u0000-\u001f]/.test(s)) }),
    ]), req.body);
    const view = await prisma.$transaction(async (tx) => {
      const current = await lockNfeCompany(tx, actor, id);
      if (!input.enabled) {
        await tx.nfeProductionRelease.updateMany({ where: { organizationId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      } else {
        const company = await tx.organization.findUniqueOrThrow({ where: { id } });
        const cert = await tx.fiscalCertificate.findUnique({ where: { organizationId: id }, select: { validFrom: true, validUntil: true } });
        if (current.accessSuspendedAt || current.accessInvitation || !nfeReadiness(company, cert, Boolean(nfeOptions.vaultEnabled)).localReady) throw new RequestError(409, "nfe-company-not-ready");
        const source = await tx.nfeHomologationDocument.findUnique({ where: { organizationId_id: { organizationId: id, id: input.homologationDocumentId }, environment: "HOMOLOGATION", status: { in: ["AUTHORIZED", "CANCELLED"] }, protocol: { not: null } } });
        const cnpj = company.cnpj!.replace(/\D/g, "");
        if (!source || source.accessKey.slice(6, 20) !== cnpj || !supportedNfeState(company.state, company.cityIbgeCode) || !source.accessKey.startsWith(nfeStateCodes[company.state])) throw new RequestError(409, "nfe-homologation-required");
        const data = { cnpj, homologationDocumentId: source.id, accreditationReference: input.accreditationReference, approvedBy: actor.actorUserId, approvedAt: new Date(), revokedAt: null };
        await tx.nfeProductionRelease.upsert({ where: { organizationId: id }, create: { organizationId: id, ...data }, update: data });
      }
      await recordRegistration(tx, { ...actor, organizationId: id }, "NFE_PRODUCTION_RELEASE", id, "UPDATED");
      return nfeProductionAccess(tx, id);
    });
    res.set("Cache-Control", "no-store").json(view);
  }));

  return router;
}
