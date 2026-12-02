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
import { createNfeAction, nfeActionInfo, nfeActionInput, processNfeAction, type NfeActionKind, type NfeActionOutcome } from "./nfe-actions.ts";
import { FiscalError } from "./errors.ts";
import { openNfeXml, xmlValue } from "./nfe-xml.ts";

import type { NfeEnvironment } from "./nfe-environment.ts";
import { requireNfeProductionAccess } from "./nfe-production-access.ts";

import { nfeStateCodes, supportedNfeState } from "./nfe-state.ts";

const fields = { id: true, documentId: true, kind: true, identifier: true, series: true, year: true, first: true, last: true, sequence: true,
  status: true, protocol: true, responseCode: true, responseReason: true, attemptedAt: true, createdAt: true, updatedAt: true } satisfies Prisma.NfeHomologationActionSelect;
type Actor = ReturnType<typeof tenantActor>;
async function owner(tx: Prisma.TransactionClient, actor: Actor) {
  await requireActiveOrganization(tx, actor.organizationId);
  const member = await tx.membership.findUnique({ where: { userId_organizationId: { userId: actor.actorUserId, organizationId: actor.organizationId } } });
  if (member?.role !== "OWNER") throw new RequestError(403, "insufficient-role");
  const org = await tx.organization.findUniqueOrThrow({ where: { id: actor.organizationId }, select: { cnpj: true, state: true, cityIbgeCode: true } });
  if (!org.cnpj || !supportedNfeState(org.state, org.cityIbgeCode)) throw new RequestError(409, "nfe-sc-only");
  return { cnpj: org.cnpj.replace(/[./-]/g, ""), state: org.state };
}
async function certificate(prisma: PrismaClient, organizationId: string) {
  const cert = await prisma.fiscalCertificate.findUnique({ where: { organizationId } });
  if (!cert || cert.validFrom > new Date() || cert.validUntil <= new Date()) throw new RequestError(409, "valid-certificate-required");
  return cert;
}
export function createNfeActionsRouter(prisma: PrismaClient, cookie: string, allowLoopback: boolean, vault?: CertificateVault, transport?: NfeTransportProvider, environment: NfeEnvironment = "HOMOLOGATION") {
  const production = environment === "PRODUCTION", entity = production ? "NFE_PRODUCTION_ACTION" : "NFE_HOMOLOGATION_ACTION";
  const router = express.Router(), read = authorize(prisma, cookie), manage = authorize(prisma, cookie, "OWNER"), json = express.json({ limit: "32kb", inflate: false });
  const secure: express.RequestHandler = (req, _res, next) => { const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? ""); next(req.secure || allowLoopback && local ? undefined : new RequestError(403, "secure-connection-required")); };
  const limited = rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: "draft-8", legacyHeaders: false, keyGenerator: (_req, res) => tenantActor(res).organizationId, message: { code: "rate-limited" } });
  router.get("/", read, asyncRoute(async (req, res) => {
    const { page, limit } = parseInput(pagination, req.query), { organizationId } = tenantActor(res), where = { organizationId, environment };
    const [total, items] = await prisma.$transaction([prisma.nfeHomologationAction.count({ where }), prisma.nfeHomologationAction.findMany({ where, select: fields, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit, skip: (page - 1) * limit })]);
    res.json({ total, items, page, limit });
  }));
  router.post("/", manage, secure, limited, json, asyncRoute(async (req, res) => {
    const input = parseInput(nfeActionInput, req.body), actor = tenantActor(res), { organizationId } = actor;
    const inputHash = createHash("sha256").update(JSON.stringify(production ? { environment, input } : input)).digest("hex");
    try {
      const saved = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"nfe-number:" + organizationId}, 0))::text`;
        const issuerCompany = await owner(tx, actor), issuer = issuerCompany.cnpj;
        const prior = await tx.nfeHomologationAction.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: input.idempotencyKey } } });
        if (prior) { if (prior.environment !== environment || prior.inputHash !== inputHash) throw new RequestError(409, "nfe-idempotency-conflict"); return tx.nfeHomologationAction.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id: prior.id } }, select: fields }); }
        const document = input.kind === "VOID" ? null : await tx.nfeHomologationDocument.findUnique({ where: { organizationId_id: { organizationId, id: input.documentId }, environment } });
        if (input.kind !== "VOID" && !document) throw new RequestError(404, "not-found");
        if (document && (document.status !== "AUTHORIZED" || !document.accessKey.startsWith(nfeStateCodes[issuerCompany.state]) || document.accessKey.slice(6, 20) !== issuer)) throw new RequestError(409, "nfe-action-not-allowed");
        let sequence = 0;
        if (input.kind === "VOID") {
          if (await tx.nfeHomologationDocument.count({ where: { organizationId, environment, series: input.series, number: { gte: input.first, lte: input.last } } }) ||
              await tx.nfeHomologationAction.count({ where: { organizationId, environment, kind: "VOID", year: input.year, series: input.series, first: { lte: input.last }, last: { gte: input.first } } })) throw new RequestError(409, "nfe-range-reserved");
        } else {
          const previous = await tx.nfeHomologationAction.findFirst({ where: { organizationId, documentId: document!.id, kind: input.kind }, orderBy: { sequence: "desc" } });
          sequence = (previous?.sequence ?? 0) + 1;
          if (input.kind === "CANCEL" && previous || await tx.nfeHomologationAction.count({ where: { organizationId, documentId: document!.id, kind: "CANCEL", status: { not: "REJECTED" } } })) throw new RequestError(409, "nfe-action-not-allowed");
        }
        const unsignedXml = createNfeAction(input, issuer, document ?? undefined, sequence, undefined, environment, issuerCompany.state).toString(), info = nfeActionInfo(Buffer.from(unsignedXml), input.kind, environment);
        const row = await tx.nfeHomologationAction.create({ data: { organizationId, environment, documentId: document?.id, kind: input.kind, identifier: info.id, idempotencyKey: input.idempotencyKey, inputHash,
          series: input.kind === "VOID" ? input.series : document!.series, year: input.kind === "VOID" ? input.year : 2000 + Number(document!.accessKey.slice(2, 4)),
          first: input.kind === "VOID" ? input.first : document!.number, last: input.kind === "VOID" ? input.last : document!.number, sequence, unsignedXml }, select: fields });
        await recordRegistration(tx, actor, entity, row.id, "CREATED"); return row;
      }); res.status(201).json(saved);
    } catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new RequestError(409, "nfe-number-used"); throw error; }
  }));
  router.get("/:id/xml", read, asyncRoute(async (req, res) => {
    const { id } = parseInput(z.object({ id: recordId }), req.params), { organizationId } = tenantActor(res);
    const row = await prisma.nfeHomologationAction.findUnique({ where: { organizationId_id: { organizationId, id }, environment } });
    if (!row) throw new RequestError(404, "not-found");
    res.set("Cache-Control", "no-store").attachment(`NF-e-evento-${row.kind}-${row.id}-${production ? "producao" : "homologacao"}.xml`).type("application/xml").send(row.processedXml ?? row.signedXml ?? row.unsignedXml);
  }));
  router.get("/:id", read, asyncRoute(async (req, res) => {
    const { id } = parseInput(z.object({ id: recordId }), req.params), { organizationId } = tenantActor(res);
    const row = await prisma.nfeHomologationAction.findUnique({ where: { organizationId_id: { organizationId, id }, environment } });
    if (!row) throw new RequestError(404, "not-found");
    const xml = openNfeXml(Buffer.from(row.unsignedXml));
    try {
      const explanation = xmlValue(xml, row.kind === "VOID" ? "/n:inutNFe/n:infInut/n:xJust" : "/n:evento/n:infEvento/n:detEvento/" + (row.kind === "CCE" ? "n:xCorrecao" : "n:xJust"));
      res.json({ ...Object.fromEntries(Object.keys(fields).map((key) => [key, row[key as keyof typeof row]])), explanation });
    } finally { xml.dispose(); }
  }));
  for (const operation of ["sign", "submit", "reconcile"] as const) router.post(`/:id/${operation}`, manage, secure, limited, json, asyncRoute(async (req, res) => {
    if (!vault) throw new RequestError(503, "certificate-unavailable");
    if (operation !== "sign" && !transport) throw new RequestError(409, production ? "nfe-production-disabled" : "nfe-homologation-disabled");
    parseInput(operation === "submit" ? production ? z.strictObject({ confirmProduction: z.literal(true) }) : z.strictObject({ confirmHomologation: z.literal(true) }) : z.strictObject({}), req.body);
    const expected = parseInput(z.string().regex(/^"[^"]+"$/).transform((value) => value.slice(1, -1)).pipe(z.iso.datetime()), req.get("If-Match"));
    const { id } = parseInput(z.object({ id: recordId }), req.params), actor = tenantActor(res), { organizationId } = actor;
    const row = await prisma.nfeHomologationAction.findUnique({ where: { organizationId_id: { organizationId, id }, environment } });
    if (!row) throw new RequestError(404, "not-found");
    if (row.updatedAt.toISOString() !== expected) throw new RequestError(409, "nfe-changed");
    if (["REGISTERED", "REJECTED"].includes(row.status)) { res.json(await prisma.nfeHomologationAction.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id }, environment }, select: fields })); return; }
    const kind = row.kind as NfeActionKind, info = nfeActionInfo(Buffer.from(row.unsignedXml), kind, environment), cert = await certificate(prisma, organizationId);
    const reconfirm = async (tx: Prisma.TransactionClient, sending = false) => {
      const currentIssuer = await owner(tx, actor);
      if (sending && production) await requireNfeProductionAccess(tx, organizationId);
      if (currentIssuer.cnpj !== info.cnpj || currentIssuer.state !== info.state) throw new RequestError(409, "nfe-issuer-changed");
      if (!await tx.fiscalCertificate.count({ where: { organizationId, version: cert.version, validFrom: { lte: new Date() }, validUntil: { gt: new Date() } } })) throw new RequestError(409, "certificate-changed");
      if (sending && (row.certificateVersion !== cert.version || row.certificateFingerprint !== cert.fingerprint)) throw new RequestError(409, "certificate-changed");
      if (row.documentId && sending && !await tx.nfeHomologationDocument.count({ where: { organizationId, id: row.documentId, status: "AUTHORIZED" } })) throw new RequestError(409, "nfe-action-not-allowed");
      if (sending && row.kind === "CCE" && await tx.nfeHomologationAction.count({ where: { organizationId, documentId: row.documentId, kind: "CANCEL", status: { not: "REJECTED" } } })) throw new RequestError(409, "nfe-action-not-allowed");
    };
    if (operation === "sign") {
      if (row.attemptedAt || !["DRAFT", "SIGNED"].includes(row.status)) throw new RequestError(409, "nfe-changed");
      const signed = await vault.signNfeAction({ organizationId, version: cert.version }, cert.sealed, info.cnpj, Buffer.from(row.unsignedXml), kind, environment);
      res.json(await prisma.$transaction(async (tx) => {
        await reconfirm(tx);
        const updated = await tx.nfeHomologationAction.updateMany({ where: { organizationId, id, updatedAt: new Date(expected), attemptedAt: null, status: { in: ["DRAFT", "SIGNED"] } },
          data: { status: "SIGNED", signedXml: Buffer.from(signed.xml).toString(), certificateVersion: cert.version, certificateFingerprint: signed.fingerprint } });
        if (!updated.count) throw new RequestError(409, "nfe-changed");
        await recordRegistration(tx, actor, entity, id, "UPDATED");
        return tx.nfeHomologationAction.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id }, environment }, select: fields });
      })); return;
    }
    if (!row.signedXml) throw new RequestError(409, "nfe-changed");
    await prisma.$transaction(async (tx) => { await reconfirm(tx); });
    const claim = () => prisma.$transaction(async (tx) => {
      await reconfirm(tx, true);
      const updated = await tx.nfeHomologationAction.updateMany({ where: { organizationId, id, updatedAt: new Date(expected), status: "SIGNED", attemptedAt: null }, data: { status: "PENDING", attemptedAt: new Date() } });
      if (updated.count) await recordRegistration(tx, actor, entity, id, "UPDATED"); return updated.count === 1;
    });
    let result: NfeActionOutcome;
    try { result = await transport!({ organizationId, version: cert.version }, cert.sealed, { cnpj: info.cnpj, fingerprint: cert.fingerprint }, remote => processNfeAction(Buffer.from(row.signedXml!), kind, remote, claim, operation === "submit", environment), info.state); }
    catch (error) { if (error instanceof RequestError) throw error; result = { state: "INDETERMINATE", reason: "Consulta não confirmou o resultado. Nenhum reenvio foi autorizado." }; }
    res.json(await prisma.$transaction(async (tx) => {
      await reconfirm(tx);
      const current = await tx.nfeHomologationAction.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id }, environment } });
      if (!["REGISTERED", "REJECTED"].includes(current.status)) {
        if (result.state === "REGISTERED" && !current.attemptedAt) throw new RequestError(409, "nfe-action-not-allowed");
        const status = result.state === "INDETERMINATE" && !current.attemptedAt ? current.status : result.state;
        await tx.nfeHomologationAction.updateMany({ where: { organizationId, id, updatedAt: current.updatedAt }, data: { status, responseCode: result.code, responseReason: result.reason, protocol: result.protocol, processedXml: result.processedXml } });
        if (result.state === "REGISTERED" && kind === "CANCEL") await tx.nfeHomologationDocument.updateMany({ where: { organizationId, id: row.documentId!, status: "AUTHORIZED" }, data: { status: "CANCELLED" } });
        await recordRegistration(tx, actor, entity, id, "UPDATED");
      }
      return tx.nfeHomologationAction.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id }, environment }, select: fields });
    }));
  }));
  router.use(((error: unknown, _req: express.Request, _res: express.Response, next: express.NextFunction) => next(error instanceof FiscalError ? new RequestError(422, error.code) : error)) satisfies express.ErrorRequestHandler);
  return router;
}
