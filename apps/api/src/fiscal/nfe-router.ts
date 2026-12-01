import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import express from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authorize } from "../auth/sessions.ts";
import { asyncRoute, parseInput, RequestError } from "../http.ts";
import { recordRegistration, requireActiveOrganization, tenantActor } from "../registrations/catalog.ts";
import { pagination, recordId } from "../registrations/input.ts";
import type { CertificateVault, NfeTransportProvider } from "./certificate-vault.ts";
import { createNfeDraft, nfeDraftInput, type NfeParty } from "./nfe-draft.ts";
import { FiscalError } from "./errors.ts";
import { processNfeHomologation, type NfeOutcome } from "./nfe-homologation.ts";
import { danfeHomologationPdf, readNfePrint } from "./nfe-print.ts";
import { nfeInfo, nfeNs, openNfeXml, xmlValue } from "./nfe-xml.ts";
import { nfeReadiness } from "./nfe-readiness.ts";
import { createNfeActionsRouter } from "./nfe-actions-router.ts";

const importInput = z.strictObject({ idempotencyKey: z.uuid(), customerId: recordId, xml: z.string().min(1).max(1024 * 1024), taxesReviewed: z.literal(true) });
const expectedVersion = z.string().regex(/^"[^"]+"$/).transform((s) => s.slice(1, -1)).pipe(z.iso.datetime());
const routeId = z.object({ id: recordId });
const fields = { id: true, accessKey: true, series: true, number: true, status: true, createdAt: true, updatedAt: true,
  protocol: true, responseCode: true, responseReason: true, attemptedAt: true, authorizedAt: true,
  customer: { select: { name: true } } } satisfies Prisma.NfeHomologationDocumentSelect;
type Actor = ReturnType<typeof tenantActor>;
const partyFields = { id: true, name: true, federalTaxId: true, stateRegistration: true, cityIbgeCode: true, state: true, cityName: true,
  street: true, addressNumber: true, addressComplement: true, neighborhood: true, zipCode: true } satisfies Prisma.CustomerSelect;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function owner(tx: Prisma.TransactionClient, actor: Actor) {
  await requireActiveOrganization(tx, actor.organizationId);
  const member = await tx.membership.findUnique({ where: { userId_organizationId: { userId: actor.actorUserId, organizationId: actor.organizationId } }, select: { role: true } });
  if (member?.role !== "OWNER") throw new RequestError(403, "insufficient-role");
}
async function currentCertificate(prisma: PrismaClient, organizationId: string) {
  const cert = await prisma.fiscalCertificate.findUnique({ where: { organizationId, organization: { archivedAt: null, accessSuspendedAt: null } } });
  if (!cert || cert.validFrom.getTime() > Date.now() || cert.validUntil.getTime() <= Date.now()) throw new RequestError(409, "valid-certificate-required");
  return cert;
}

export function createNfeRouter(prisma: PrismaClient, cookie: string, allowLoopback: boolean, vault?: CertificateVault, transport?: NfeTransportProvider) {
  const router = express.Router();
  const read = authorize(prisma, cookie);
  const manage = authorize(prisma, cookie, "OWNER");
  const limited = rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: "draft-8", legacyHeaders: false,
    keyGenerator: (_req, res) => tenantActor(res).organizationId, message: { code: "rate-limited" } });
  const secure: express.RequestHandler = (req, _res, next) => {
    const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
    if (!req.secure && !(allowLoopback && local)) return next(new RequestError(403, "secure-connection-required"));
    next();
  };
  const json = express.json({ limit: "2mb", inflate: false });
  router.use("/actions", createNfeActionsRouter(prisma, cookie, allowLoopback, vault, transport));
  router.get("/config", read, asyncRoute(async (_req, res) => {
    const { organizationId } = tenantActor(res);
    const [org, certificate] = await Promise.all([
      prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { cnpj: true, state: true, cityIbgeCode: true, cityName: true,
        taxRegime: true, stateRegistration: true, street: true, addressNumber: true, neighborhood: true, zipCode: true } }),
      prisma.fiscalCertificate.findUnique({ where: { organizationId }, select: { validFrom: true, validUntil: true } }),
    ]);
    res.json({ preparationEnabled: Boolean(vault), transmissionEnabled: Boolean(transport), environment: "HOMOLOGATION", state: "SC",
      companySupported: org.state === "SC" && Boolean(org.cityIbgeCode?.startsWith("42")), readiness: nfeReadiness(org, certificate, Boolean(vault)) });
  }));
  router.get("/documents", read, asyncRoute(async (req, res) => {
    const { page, limit } = parseInput(pagination, req.query), { organizationId } = tenantActor(res);
    const where = { organizationId, environment: "HOMOLOGATION" };
    const [total, items] = await prisma.$transaction([
      prisma.nfeHomologationDocument.count({ where }),
      prisma.nfeHomologationDocument.findMany({ where, select: fields, take: limit, skip: (page - 1) * limit, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    ]);
    res.json({ items, total, page, limit });
  }));
  router.get("/documents/:id", read, asyncRoute(async (req, res) => {
    const { id } = parseInput(routeId, req.params), { organizationId } = tenantActor(res);
    const row = await prisma.nfeHomologationDocument.findUnique({ where: { organizationId_id: { organizationId, id } }, select: { ...fields, unsignedXml: true } });
    if (!row) throw new RequestError(404, "not-found");
    const { unsignedXml, ...view } = row;
    res.json({ ...view, summary: readNfePrint(Buffer.from(unsignedXml)) });
  }));

  for (const mode of ["create", "import"] as const) router.post(mode === "import" ? "/import" : "/documents", manage, secure, limited, json, asyncRoute(async (req, res) => {
    const actor = tenantActor(res), { organizationId } = actor;
    const input = mode === "import" ? parseInput(importInput, req.body) : parseInput(nfeDraftInput, req.body);
    const inputHash = hash({ mode, input });
    try {
      const saved = await prisma.$transaction(async (tx) => {
        // This allocator lock is taken before tenant row locks, avoiding lock upgrades between concurrent creates.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"nfe-number:" + organizationId}, 0))::text`;
        await owner(tx, actor);
        const prior = await tx.nfeHomologationDocument.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: input.idempotencyKey } }, select: { ...fields, inputHash: true } });
        if (prior) {
          if (prior.inputHash !== inputHash) throw new RequestError(409, "nfe-idempotency-conflict");
          const { inputHash: _hash, ...view } = prior; return view;
        }
        const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
        if (org.state !== "SC" || !org.cityIbgeCode?.startsWith("42") || !org.cnpj) throw new RequestError(409, "nfe-sc-only");
        const customer = await tx.customer.findUnique({ where: { organizationId_id: { organizationId, id: input.customerId }, archivedAt: null }, select: partyFields });
        if (!customer) throw new RequestError(404, "not-found");
        const cnpj = org.cnpj.replace(/[./-]/g, "");
        let xml: Buffer;
        if ("xml" in input) xml = Buffer.from(input.xml);
        else {
          const latest = await tx.nfeHomologationDocument.findFirst({ where: { organizationId, series: input.series }, orderBy: { number: "desc" }, select: { number: true } });
          const range = await tx.nfeHomologationAction.aggregate({ where: { organizationId, kind: "VOID", series: input.series }, _max: { last: true } });
          const number = Math.max(latest?.number ?? 0, range._max.last ?? 0) + 1;
          if (number > 999999999) throw new RequestError(409, "nfe-number-exhausted");
          const issuer: NfeParty & { taxRegime: string | null } = { ...org, document: cnpj, name: org.legalName };
          xml = createNfeDraft(input, issuer, { ...customer, document: customer.federalTaxId }, number).xml;
        }
        const doc = openNfeXml(xml);
        let info;
        try {
          info = nfeInfo(doc);
          if (doc.find("//ds:Signature", nfeNs).length) throw new RequestError(422, "nfe-already-signed");
          if (info.cnpj !== cnpj) throw new RequestError(422, "certificate-holder-mismatch");
          if (await tx.nfeHomologationAction.count({ where: { organizationId, kind: "VOID", series: info.series, first: { lte: info.number }, last: { gte: info.number } } })) throw new RequestError(409, "nfe-range-reserved");
          const recipient = xmlValue(doc, "/n:NFe/n:infNFe/n:dest/n:CNPJ") || xmlValue(doc, "/n:NFe/n:infNFe/n:dest/n:CPF");
          if (recipient !== customer.federalTaxId.replace(/[./-]/g, "")) throw new RequestError(422, "nfe-recipient-mismatch");
        } finally { doc.dispose(); }
        const row = await tx.nfeHomologationDocument.create({ data: { organizationId, customerId: customer.id, idempotencyKey: input.idempotencyKey, inputHash,
          accessKey: info.key, series: info.series, number: info.number, unsignedXml: xml.toString("utf8") }, select: fields });
        await recordRegistration(tx, actor, "NFE_HOMOLOGATION_DOCUMENT", row.id, "CREATED");
        return row;
      });
      res.status(201).json(saved);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new RequestError(409, "nfe-number-used");
      throw error;
    }
  }));

  router.post("/documents/:id/sign", manage, secure, limited, json, asyncRoute(async (req, res) => {
    if (!vault) throw new RequestError(503, "certificate-unavailable");
    parseInput(z.strictObject({}), req.body);
    const { id } = parseInput(routeId, req.params), expected = parseInput(expectedVersion, req.get("If-Match"));
    const actor = tenantActor(res), { organizationId } = actor;
    const row = await prisma.nfeHomologationDocument.findUnique({ where: { organizationId_id: { organizationId, id } } });
    if (!row) throw new RequestError(404, "not-found");
    if (!["DRAFT", "SIGNED"].includes(row.status) || row.attemptedAt || row.updatedAt.toISOString() !== expected) throw new RequestError(409, "nfe-changed");
    const cert = await currentCertificate(prisma, organizationId), doc = openNfeXml(Buffer.from(row.unsignedXml));
    let cnpj: string;
    try { cnpj = nfeInfo(doc).cnpj; } finally { doc.dispose(); }
    const issuer = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { cnpj: true, state: true } });
    if (issuer.cnpj?.replace(/[./-]/g, "") !== cnpj || issuer.state !== "SC") throw new RequestError(409, "nfe-issuer-changed");
    const signed = await vault.signNfe({ organizationId, version: cert.version }, cert.sealed, cnpj, Buffer.from(row.unsignedXml));
    const saved = await prisma.$transaction(async (tx) => {
      await owner(tx, actor);
      if (!await tx.fiscalCertificate.count({ where: { organizationId, version: cert.version, validFrom: { lte: new Date() }, validUntil: { gt: new Date() } } })) throw new RequestError(409, "certificate-changed");
      if (!await tx.organization.count({ where: { id: organizationId, cnpj: issuer.cnpj, state: "SC" } })) throw new RequestError(409, "nfe-issuer-changed");
      const changed = await tx.nfeHomologationDocument.updateMany({ where: { organizationId, id, status: { in: ["DRAFT", "SIGNED"] }, attemptedAt: null, updatedAt: new Date(expected) },
        data: { status: "SIGNED", signedXml: Buffer.from(signed.xml).toString("utf8"), certificateVersion: cert.version, certificateFingerprint: signed.fingerprint } });
      if (changed.count !== 1) throw new RequestError(409, "nfe-changed");
      await recordRegistration(tx, actor, "NFE_HOMOLOGATION_DOCUMENT", id, "UPDATED");
      return tx.nfeHomologationDocument.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id } }, select: fields });
    });
    res.json(saved);
  }));

  for (const operation of ["submit", "reconcile"] as const) router.post(`/documents/:id/${operation}`, manage, secure, limited, json, asyncRoute(async (req, res) => {
    if (!transport) throw new RequestError(409, "nfe-homologation-disabled");
    parseInput(operation === "submit" ? z.strictObject({ confirmHomologation: z.literal(true) }) : z.strictObject({}), req.body);
    const { id } = parseInput(routeId, req.params), actor = tenantActor(res), { organizationId } = actor;
    const expected = parseInput(expectedVersion, req.get("If-Match"));
    const row = await prisma.nfeHomologationDocument.findUnique({ where: { organizationId_id: { organizationId, id } } });
    if (!row) throw new RequestError(404, "not-found");
    if (!row.signedXml || row.updatedAt.toISOString() !== expected) throw new RequestError(409, "nfe-changed");
    if (["AUTHORIZED", "REJECTED", "CANCELLED"].includes(row.status)) { res.json(await prisma.nfeHomologationDocument.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id } }, select: fields })); return; }
    const cert = await currentCertificate(prisma, organizationId), cnpj = row.accessKey.slice(6, 20);
    const issuer = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { cnpj: true, state: true } });
    if (issuer.cnpj?.replace(/[./-]/g, "") !== cnpj || issuer.state !== "SC") throw new RequestError(409, "nfe-issuer-changed");
    const claim = () => prisma.$transaction(async (tx) => {
      await owner(tx, actor);
      if (!await tx.organization.count({ where: { id: organizationId, cnpj: issuer.cnpj, state: "SC" } })) throw new RequestError(409, "nfe-issuer-changed");
      if (!await tx.fiscalCertificate.count({ where: { organizationId, version: row.certificateVersion!, fingerprint: cert.fingerprint, validUntil: { gt: new Date() }, validFrom: { lte: new Date() } } })) throw new RequestError(409, "certificate-changed");
      const changed = await tx.nfeHomologationDocument.updateMany({ where: { organizationId, id, status: "SIGNED", attemptedAt: null, updatedAt: new Date(expected) }, data: { status: "PENDING", attemptedAt: new Date() } });
      if (!changed.count) return false;
      await recordRegistration(tx, actor, "NFE_HOMOLOGATION_DOCUMENT", id, "UPDATED"); return true;
    });
    let result: NfeOutcome;
    try {
      result = await transport({ organizationId, version: cert.version }, cert.sealed, { cnpj, fingerprint: cert.fingerprint },
        (remote) => processNfeHomologation(Buffer.from(row.signedXml!), remote, claim, operation === "submit"));
    } catch (error) {
      if (error instanceof RequestError && [401, 403, 409].includes(error.status)) throw error;
      result = { state: "INDETERMINATE" };
    }
    const saved = await prisma.$transaction(async (tx) => {
      await owner(tx, actor);
      const current = await tx.nfeHomologationDocument.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id } } });
      if (!["AUTHORIZED", "REJECTED", "CANCELLED"].includes(current.status)) {
        const data = result.state === "AUTHORIZED" ? { status: "AUTHORIZED", processedXml: result.processedXml, protocol: result.protocol, authorizedAt: result.authorizedAt,
          responseCode: result.code, responseReason: result.reason } : { status: result.state === "INDETERMINATE" && !current.attemptedAt ? current.status : result.state,
          responseCode: result.code ?? null, responseReason: result.reason ?? "Não foi possível confirmar o resultado. Consulte antes de qualquer nova tentativa." };
        await tx.nfeHomologationDocument.updateMany({ where: { organizationId, id, status: current.status, updatedAt: current.updatedAt }, data });
        await recordRegistration(tx, actor, "NFE_HOMOLOGATION_DOCUMENT", id, "UPDATED");
      }
      return tx.nfeHomologationDocument.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id } }, select: fields });
    });
    res.json(saved);
  }));

  router.get("/documents/:id/:file", read, asyncRoute(async (req, res) => {
    const { id, file } = parseInput(z.object({ id: recordId, file: z.enum(["xml", "pdf"]) }), req.params), { organizationId } = tenantActor(res);
    const row = await prisma.nfeHomologationDocument.findUnique({ where: { organizationId_id: { organizationId, id } } });
    if (!row) throw new RequestError(404, "not-found");
    const xml = Buffer.from(row.processedXml ?? row.signedXml ?? row.unsignedXml);
    res.set("Cache-Control", "no-store");
    const suffix = row.status === "CANCELLED" ? "cancelada-homologacao" : row.status === "AUTHORIZED" ? "homologacao" : "previa-nao-autorizada";
    res.attachment(`NF-e-${row.series}-${row.number}-${suffix}.${file}`);
    if (file === "xml") res.type("application/xml").send(xml);
    else res.type("application/pdf").send(await danfeHomologationPdf(xml, row.status === "CANCELLED"));
  }));
  router.use(((error: unknown, _req: express.Request, _res: express.Response, next: express.NextFunction) => {
    next(error instanceof FiscalError ? new RequestError(422, error.code) : error);
  }) satisfies express.ErrorRequestHandler);
  return router;
}
