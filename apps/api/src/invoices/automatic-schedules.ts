import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient, type AutomaticInvoiceRun } from "@prisma/client";
import express from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authorize } from "../auth/sessions.ts";
import type { CertificateVault } from "../fiscal/certificate-vault.ts";
import { prestadorDpsId } from "../fiscal/documents.ts";
import { dpsFiscalTemplate, productionDpsSigningInput } from "../fiscal/dps-draft.ts";
import { FiscalError } from "../fiscal/errors.ts";
import { asyncRoute, parseInput, RequestError } from "../http.ts";
import { certificateIsCurrent, readProductionAccess } from "../organizations/production-access.ts";
import { recordRegistration, requireActiveOrganization, tenantActor } from "../registrations/catalog.ts";
import { recordId } from "../registrations/input.ts";
import { lockDraftReferences } from "./drafts.ts";
import { dpsDraftFields, loadFiscalDefaults, nextProductionDpsNumber, prepareData, prepareInvoiceDps, type Draft } from "./prepare-dps.ts";
import { runProductionIssuance, type ProductionIssuanceConfig } from "./production-issuance.ts";
import { nextRun } from "./schedules.ts";
import { hasMonthlyReference, scheduleDescription } from "./schedule-description.ts";

const contextSelect = {
  id: true, customerId: true, serviceId: true, amount: true, serviceDescription: true, contractName: true, kind: true,
  previousMonthDescription: true,
  dayOfMonth: true, nextRunAt: true, updatedAt: true, automaticProduction: true,
  automaticAuthorizedBy: true, automaticAuthorizedAt: true, automaticFiscalData: true, automaticSourceHash: true,
  customer: dpsDraftFields.customer, service: dpsDraftFields.service, organization: dpsDraftFields.organization,
} satisfies Prisma.InvoiceScheduleSelect;
type Context = Prisma.InvoiceScheduleGetPayload<{ select: typeof contextSelect }>;
const periodAt = (now: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(now).slice(0, 7);
const futurePeriod = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const currentBatchKind = z.enum(["MENSALIDADE", "MODERNIZACAO"]);
function nextMonthPeriod(now = new Date()) {
  const [year, month] = periodAt(now).split("-").map(Number);
  return new Date(Date.UTC(year, month, 1, 11)).toISOString().slice(0, 7);
}

async function automaticBatchPreview(db: Prisma.TransactionClient, organizationId: string, userId: string, available: boolean, period: string) {
  // This endpoint may only schedule a future month. It never creates invoices or queue entries.
  if (period <= periodAt(new Date())) throw new RequestError(400, "automatic-future-period-required");
  const nextRunAt = new Date(period + "-01T11:00:00Z");
  const plans = await db.invoiceSchedule.findMany({ where: { organizationId, kind: "MENSALIDADE" }, select: contextSelect, orderBy: { id: "asc" }, take: 201 });
  if (plans.length > 200) throw new RequestError(409, "monthly-batch-limit");
  const cert = await db.fiscalCertificate.findUnique({ where: { organizationId }, select: { version: true, validFrom: true, validUntil: true } });
  let commonReason: string | undefined;
  if (!available) commonReason = "automatic-engine-unavailable";
  else if (await readProductionAccess(db, organizationId) !== "company") commonReason = "automatic-company-release-required";
  else if (!certificateIsCurrent(cert)) commonReason = "valid-certificate-required";
  else if (cert!.validUntil <= nextRunAt) commonReason = "automatic-certificate-renewal-required";
  const items = [];
  for (const base of plans) {
    let preview: Awaited<ReturnType<typeof fiscalContext>> | undefined, reason = commonReason;
    if (!reason) try { preview = await fiscalContext(db, organizationId, base.id, period); }
    catch (error) { if (!(error instanceof RequestError || error instanceof FiscalError)) throw error; reason = error.code; }
    const enabled = base.automaticProduction && base.automaticAuthorizedBy === userId && base.automaticSourceHash === preview?.hash && base.nextRunAt?.getTime() === nextRunAt.getTime();
    items.push({ id: base.id, customerName: base.customer.name, contractName: base.contractName, amount: base.amount.toFixed(2),
      serviceDescription: base.previousMonthDescription && !hasMonthlyReference(base.serviceDescription) ? base.serviceDescription : scheduleDescription(base, period),
      status: reason ? "CHECK_REQUIRED" : enabled ? "ENABLED" : "READY", reason, sourceHash: preview?.hash, version: base.updatedAt,
      fiscalData: preview?.fiscal, previousMonthDescription: base.previousMonthDescription });
  }
  items.sort((a, b) => (a.contractName || a.customerName).localeCompare(b.contractName || b.customerName, "pt-BR") || a.id.localeCompare(b.id));
  const ready = items.filter(item => item.status === "READY");
  const total = ready.reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0)).toFixed(2);
  const reviewHash = createHash("sha256").update(JSON.stringify({ purpose: "FUTURE_AUTOMATION", organizationId, userId, period, certificate: cert?.version, items })).digest("hex");
  return { period, competence: period + "-01", nextRunAt, total, count: ready.length, reviewHash, items,
    blocked: items.filter(item => item.status === "CHECK_REQUIRED").length, enabled: items.filter(item => item.status === "ENABLED").length };
}

async function monthlyBatchPreview(db: Prisma.TransactionClient, organizationId: string, userId: string, available: boolean, kind: z.infer<typeof currentBatchKind>) {
  const period = periodAt(new Date());
  const plans = await db.invoiceSchedule.findMany({ where: { organizationId, kind }, select: { id: true }, orderBy: { id: "asc" }, take: 201 });
  if (plans.length > 200) throw new RequestError(409, "monthly-batch-limit");
  const cert = await db.fiscalCertificate.findUnique({ where: { organizationId }, select: { version: true, validFrom: true, validUntil: true } });
  let commonReason: string | undefined;
  if (!available) commonReason = "automatic-engine-unavailable";
  else if (await readProductionAccess(db, organizationId) !== "company") commonReason = "automatic-company-release-required";
  else if (!certificateIsCurrent(cert)) commonReason = "valid-certificate-required";
  const runs = await db.automaticInvoiceRun.findMany({ where: { organizationId, period }, select: { scheduleId: true, status: true, invoiceId: true, errorCode: true } });
  const linkedInvoices = new Set(runs.map((run) => run.invoiceId));
  const [year, month] = period.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1, 3)), end = new Date(Date.UTC(year, month, 1, 3));
  const existingNotes = await db.invoice.findMany({ where: { organizationId, discardedAt: null,
    OR: [{ status: "AUTHORIZED", authorizedAt: { gte: start, lt: end } }, { status: "PROCESSING" },
      { idempotencyKey: { in: plans.map(plan => "monthly:" + plan.id + ":" + period) } }] },
    select: { id: true, customerId: true, serviceId: true, amount: true, idempotencyKey: true, status: true } });
  const items = [];
  for (const plan of plans) {
    const base = await db.invoiceSchedule.findUniqueOrThrow({ where: { organizationId, id: plan.id }, select: contextSelect });
    const run = runs.find((entry) => entry.scheduleId === plan.id);
    let preview: Awaited<ReturnType<typeof fiscalContext>> | undefined, reason = commonReason;
    if (!run && !reason) {
      if (existingNotes.some((note) => !linkedInvoices.has(note.id) && (note.idempotencyKey === "monthly:" + plan.id + ":" + period ||
        ((note.status === "AUTHORIZED" || note.status === "PROCESSING") && note.customerId === base.customerId && note.serviceId === base.serviceId && note.amount.equals(base.amount))))) reason = "monthly-batch-possible-duplicate";
      else try { preview = await fiscalContext(db, organizationId, plan.id, period); }
      catch (error) { if (!(error instanceof RequestError || error instanceof FiscalError)) throw error; reason = error.code; }
    }
    items.push({ id: plan.id, customerName: base.customer.name, contractName: base.contractName, amount: base.amount.toFixed(2),
      serviceDescription: base.previousMonthDescription && !hasMonthlyReference(base.serviceDescription) ? base.serviceDescription : scheduleDescription(base, period),
      status: run?.status ?? (reason ? "CHECK_REQUIRED" : "READY"), invoiceId: run?.invoiceId, reason: run?.errorCode ?? reason, sourceHash: preview?.hash, version: base.updatedAt,
      fiscalData: preview?.fiscal });
  }
  const ready = items.filter((item) => item.status === "READY");
  items.sort((a, b) => (a.contractName || a.customerName).localeCompare(b.contractName || b.customerName, "pt-BR") || a.id.localeCompare(b.id));
  const total = ready.reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0)).toFixed(2);
  const reviewHash = createHash("sha256").update(JSON.stringify({ organizationId, userId, period, kind, certificate: cert?.version, items })).digest("hex");
  return { period, kind, competence: period + "-01", total, count: ready.length, reviewHash, items,
    blocked: items.filter((item) => item.status === "CHECK_REQUIRED").length, futureAutomationChanged: false };
}

function sourceHash(context: Context, fiscal: z.infer<typeof dpsFiscalTemplate>) {
  return createHash("sha256").update(JSON.stringify({
    customerId: context.customerId, serviceId: context.serviceId, amount: context.amount.toFixed(2),
    description: context.serviceDescription, kind: context.kind,
    ...(context.contractName && { contractName: context.contractName }),
    ...(context.previousMonthDescription && { previousMonthDescription: true }),
    customer: context.customer, service: context.service, organization: context.organization, fiscal,
  })).digest("hex");
}

async function fiscalContext(db: Prisma.TransactionClient, organizationId: string, id: string, period = periodAt(new Date())) {
  const context = await db.invoiceSchedule.findUnique({ where: { organizationId, id }, select: contextSelect });
  if (!context) throw new RequestError(404, "schedule-unavailable");
  if (!context.serviceId) throw new RequestError(409, "automatic-service-required");
  if (context.previousMonthDescription && !hasMonthlyReference(context.serviceDescription)) throw new RequestError(409, "monthly-description-invalid");
  const defaults = await loadFiscalDefaults(db, organizationId, context);
  if (!("fiscalDefaults" in defaults)) throw new RequestError(409, "automatic-fiscal-data-required");
  const fiscal = parseInput(dpsFiscalTemplate, defaults.fiscalDefaults && (() => {
    const { nDPS: _number, ...data } = defaults.fiscalDefaults;
    return data;
  })());
  if ("valuesPerInvoice" in fiscal.totTrib) throw new RequestError(409, "automatic-fiscal-data-required");
  // Validate the same fiscal input and issuer/customer rules as manual preparation, without signing or sending.
  // Preview future descriptions while validating reusable fields with a permitted current competence.
  const input = parseInput(productionDpsSigningInput, { ...fiscal, nDPS: "1", dCompet: periodAt(new Date()) + "-01" });
  prepareData({ ...context, serviceDescription: scheduleDescription(context, period), status: "DRAFT", updatedAt: context.updatedAt } as Draft, input, true);
  return { context, fiscal, hash: sourceHash(context, fiscal) };
}

async function requireOwner(db: Prisma.TransactionClient, organizationId: string, userId: string) {
  const owners = await db.$queryRaw<{ userId: string }[]>`
    SELECT "userId" FROM "Membership" WHERE "organizationId" = ${organizationId}
    AND "userId" = ${userId} AND "role" = 'OWNER' FOR SHARE
  `;
  if (!owners.length) throw new RequestError(403, "automatic-owner-required");
}

async function readiness(db: Prisma.TransactionClient, organizationId: string, id: string, available: boolean, now = new Date()) {
  if (!available) throw new RequestError(409, "automatic-engine-unavailable");
  if (await readProductionAccess(db, organizationId) !== "company") throw new RequestError(409, "automatic-company-release-required");
  const certificate = await db.fiscalCertificate.findUnique({ where: { organizationId }, select: { validFrom: true, validUntil: true } });
  if (!certificateIsCurrent(certificate, now.getTime())) throw new RequestError(409, "valid-certificate-required");
  const nextRunAt = nextRun(now, 1);
  const data = await fiscalContext(db, organizationId, id, periodAt(nextRunAt));
  return { ...data, nextRunAt, certificateValidUntil: certificate!.validUntil };
}

export function createAutomaticSchedulesRouter(prisma: PrismaClient, cookieName: string, vault?: CertificateVault, config?: ProductionIssuanceConfig) {
  const router = express.Router();
  const owner = authorize(prisma, cookieName, "OWNER");
  const limit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false, message: { code: "rate-limited" } });
  router.get("/monthly-automatic-batch", owner, limit, asyncRoute(async (req, res) => {
    const { period = nextMonthPeriod() } = parseInput(z.strictObject({ period: futurePeriod.optional() }), req.query);
    const { organizationId, actorUserId } = tenantActor(res);
    res.json(await prisma.$transaction(tx => automaticBatchPreview(tx, organizationId, actorUserId, Boolean(vault && config), period), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 }));
  }));
  router.post("/monthly-automatic-batch", owner, limit, express.json({ limit: "1kb" }), asyncRoute(async (req, res) => {
    const input = parseInput(z.strictObject({ period: futurePeriod, reviewHash: z.string().regex(/^[a-f0-9]{64}$/), confirmAutomaticProduction: z.literal(true) }), req.body);
    const actor = tenantActor(res), { organizationId, actorUserId } = actor;
    const saved = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
      await requireActiveOrganization(tx, organizationId); await requireOwner(tx, organizationId, actorUserId);
      const preview = await automaticBatchPreview(tx, organizationId, actorUserId, Boolean(vault && config), input.period);
      if (preview.reviewHash !== input.reviewHash) throw new RequestError(409, "monthly-batch-changed");
      const ready = preview.items.filter(item => item.status === "READY");
      if (!ready.length) throw new RequestError(409, "monthly-batch-empty");
      for (const item of ready) {
        await tx.$queryRaw`SELECT "id" FROM "InvoiceSchedule" WHERE "organizationId" = ${organizationId} AND "id" = ${item.id} FOR UPDATE`;
        const current = await tx.invoiceSchedule.findUniqueOrThrow({ where: { organizationId, id: item.id }, select: contextSelect });
        await lockDraftReferences(tx, organizationId, current);
        const fresh = await fiscalContext(tx, organizationId, item.id, preview.period);
        if (current.updatedAt.getTime() !== item.version.getTime() || fresh.hash !== item.sourceHash) throw new RequestError(409, "monthly-batch-changed");
        await tx.invoiceSchedule.update({ where: { organizationId, id: item.id }, data: { automaticProduction: true,
          automaticAuthorizedBy: actorUserId, automaticAuthorizedAt: new Date(), automaticFiscalData: fresh.fiscal,
          automaticSourceHash: fresh.hash, dayOfMonth: 1, nextRunAt: preview.nextRunAt, pauseReason: null } });
        await recordRegistration(tx, actor, "INVOICE_SCHEDULE", item.id, "UPDATED");
      }
      return { period: preview.period, nextRunAt: preview.nextRunAt, activated: ready.length, total: preview.total, blocked: preview.blocked, invoicesCreated: 0 };
    }, { timeout: 30000 });
    res.json(saved);
  }));
  router.get("/monthly-production-batch", owner, limit, asyncRoute(async (req, res) => {
    const { kind } = parseInput(z.strictObject({ kind: currentBatchKind.default("MENSALIDADE") }), req.query);
    const { organizationId, actorUserId } = tenantActor(res);
    res.json(await prisma.$transaction(tx => monthlyBatchPreview(tx, organizationId, actorUserId, Boolean(vault && config), kind), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 }));
  }));
  router.post("/monthly-production-batch", owner, limit, express.json({ limit: "1kb" }), asyncRoute(async (req, res) => {
    const input = parseInput(z.strictObject({ period: z.string().regex(/^\d{4}-\d{2}$/), kind: currentBatchKind.default("MENSALIDADE"), reviewHash: z.string().regex(/^[a-f0-9]{64}$/), confirmMonthlyProduction: z.literal(true) }), req.body);
    const actor = tenantActor(res), { organizationId, actorUserId } = actor;
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
      await requireActiveOrganization(tx, organizationId); await requireOwner(tx, organizationId, actorUserId);
      const preview = await monthlyBatchPreview(tx, organizationId, actorUserId, Boolean(vault && config), input.kind);
      if (preview.period !== input.period || preview.reviewHash !== input.reviewHash) throw new RequestError(409, "monthly-batch-changed");
      const ready = preview.items.filter((item) => item.status === "READY");
      if (!ready.length) throw new RequestError(409, "monthly-batch-empty");
      for (const item of ready) {
        const current = await tx.invoiceSchedule.findUniqueOrThrow({ where: { organizationId, id: item.id }, select: contextSelect });
        await lockDraftReferences(tx, organizationId, current);
        const invoice = await tx.invoice.create({ data: { organizationId, customerId: current.customerId, serviceId: current.serviceId, kind: input.kind,
          serviceDescription: item.serviceDescription, amount: current.amount, idempotencyKey: "monthly:" + item.id + ":" + preview.period } });
        await tx.automaticInvoiceRun.create({ data: { organizationId, scheduleId: item.id, invoiceId: invoice.id, period: preview.period,
          authorizedBy: actorUserId, consentHash: item.sourceHash!, oneTime: true } });
        await recordRegistration(tx, actor, "INVOICE", invoice.id, "CREATED");
        await recordRegistration(tx, actor, "INVOICE_SCHEDULE", item.id, "UPDATED");
      }
      return { period: preview.period, queued: ready.length, total: preview.total, blocked: preview.blocked, futureAutomationChanged: false };
    }, { timeout: 30000 });
    res.status(202).json(result);
  }));
  router.get("/:id/automatic-production", owner, limit, asyncRoute(async (req, res) => {
    const id = parseInput(recordId, req.params.id), { organizationId } = tenantActor(res);
    const context = await prisma.invoiceSchedule.findUnique({ where: { organizationId, id }, select: contextSelect });
    if (!context) throw new RequestError(404, "schedule-unavailable");
    let preview: Awaited<ReturnType<typeof readiness>> | undefined, reason: string | undefined;
    try { preview = await readiness(prisma, organizationId, id, Boolean(vault && config)); }
    catch (error) { if (!(error instanceof RequestError)) throw error; reason = error.code; }
    res.json({ enabled: context.automaticProduction, version: context.updatedAt, ready: Boolean(preview), reason,
      customerName: context.customer.name, amount: context.amount.toFixed(2), previousMonthDescription: context.previousMonthDescription,
      serviceDescription: !context.previousMonthDescription || hasMonthlyReference(context.serviceDescription)
        ? scheduleDescription(context, periodAt(preview?.nextRunAt ?? nextRun(new Date(), 1))) : context.serviceDescription,
      nextRunAt: preview?.nextRunAt, competence: preview ? periodAt(preview.nextRunAt) + "-01" : null,
      fiscalData: preview?.fiscal, certificateValidUntil: preview?.certificateValidUntil,
      policy: "FIRST_DAY_08_BRASILIA_CURRENT_MONTH", authorizedAt: context.automaticAuthorizedAt,
    });
  }));
  router.put("/:id/automatic-production", owner, limit, express.json({ limit: "1kb" }), asyncRoute(async (req, res) => {
    const id = parseInput(recordId, req.params.id);
    const input = parseInput(z.strictObject({ enabled: z.boolean(), version: z.iso.datetime().transform((value) => new Date(value)), confirmAutomaticProduction: z.literal(true).optional() }), req.body);
    if (input.enabled && !input.confirmAutomaticProduction) throw new RequestError(400, "automatic-confirmation-required");
    const actor = tenantActor(res), { organizationId, actorUserId } = actor;
    const saved = await prisma.$transaction(async (tx) => {
      await requireActiveOrganization(tx, organizationId);
      await requireOwner(tx, organizationId, actorUserId);
      await tx.$queryRaw`SELECT "id" FROM "InvoiceSchedule" WHERE "organizationId" = ${organizationId} AND "id" = ${id} FOR UPDATE`;
      const current = await tx.invoiceSchedule.findUnique({ where: { organizationId, id } });
      if (!current) throw new RequestError(404, "schedule-unavailable");
      if (current.updatedAt.getTime() !== input.version.getTime()) throw new RequestError(409, "automatic-settings-changed");
      let data: Prisma.InvoiceScheduleUpdateInput;
      if (input.enabled) {
        await lockDraftReferences(tx, organizationId, current);
        const preview = await readiness(tx, organizationId, id, Boolean(vault && config));
        if (preview.certificateValidUntil <= preview.nextRunAt) throw new RequestError(409, "automatic-certificate-renewal-required");
        data = { automaticProduction: true, automaticAuthorizedBy: actorUserId, automaticAuthorizedAt: new Date(),
          automaticFiscalData: preview.fiscal, automaticSourceHash: preview.hash,
          dayOfMonth: 1, nextRunAt: preview.nextRunAt, pauseReason: null };
      } else {
        data = { automaticProduction: false, automaticAuthorizedBy: null, automaticAuthorizedAt: null,
          automaticFiscalData: Prisma.DbNull, automaticSourceHash: null, nextRunAt: null, pauseReason: null };
      }
      const result = await tx.invoiceSchedule.update({ where: { organizationId, id }, data,
        select: { id: true, automaticProduction: true, nextRunAt: true, updatedAt: true } });
      await recordRegistration(tx, actor, "INVOICE_SCHEDULE", id, "UPDATED");
      return result;
    });
    res.json(saved);
  }));
  return router;
}

async function guardIntent(tx: Prisma.TransactionClient, run: AutomaticInvoiceRun, operationId: string) {
  const current = await tx.automaticInvoiceRun.findUnique({ where: { organizationId: run.organizationId, id: run.id } });
  if (!current || current.operationId !== operationId || !current.busyUntil || current.busyUntil <= new Date()) throw new RequestError(409, "automatic-busy");
  await tx.$queryRaw`SELECT "id" FROM "InvoiceSchedule" WHERE "organizationId" = ${run.organizationId} AND "id" = ${run.scheduleId} FOR SHARE`;
  const { context, fiscal, hash } = await fiscalContext(tx, run.organizationId, run.scheduleId, run.period);
  if (hash !== run.consentHash || (!run.oneTime && (!context.automaticProduction || !context.nextRunAt || context.automaticAuthorizedBy !== run.authorizedBy ||
      context.automaticSourceHash !== run.consentHash))) throw new RequestError(409, "automatic-approval-changed");
  await requireOwner(tx, run.organizationId, run.authorizedBy);
  if (await readProductionAccess(tx, run.organizationId) !== "company") throw new RequestError(409, "automatic-company-release-required");
  if (run.period !== periodAt(new Date())) throw new RequestError(409, "automatic-period-missed");
  const invoice = await tx.invoice.findUnique({ where: { organizationId: run.organizationId, id: run.invoiceId, discardedAt: null } });
  if (!invoice || invoice.customerId !== context.customerId || invoice.serviceId !== context.serviceId ||
      invoice.serviceDescription !== scheduleDescription(context, run.period) || !invoice.amount.equals(context.amount) || invoice.kind !== context.kind) {
    throw new RequestError(409, "automatic-invoice-changed");
  }
  return { context, fiscal, invoice };
}

async function reserveInput(prisma: PrismaClient, run: AutomaticInvoiceRun, operationId: string) {
  return prisma.$transaction(async (tx) => {
    // Serialize numbering reservations with manual DPS saves and with other automatic runs of this issuer.
    await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${run.organizationId} AND "archivedAt" IS NULL AND "accessSuspendedAt" IS NULL FOR UPDATE`;
    await requireActiveOrganization(tx, run.organizationId);
    const { context, fiscal, invoice } = await guardIntent(tx, run, operationId);
    if (invoice.status !== "DRAFT") throw new RequestError(409, "draft-changed");
    const current = await tx.automaticInvoiceRun.findUniqueOrThrow({ where: { organizationId: run.organizationId, id: run.id } });
    if (current.reservedDpsId && current.preparationInput) return { input: parseInput(productionDpsSigningInput, current.preparationInput), invoice };
    const prefix = prestadorDpsId(context.organization.cityIbgeCode!, context.organization.cnpj!.replace(/[./-]/g, ""), fiscal.serie, "1").slice(0, -15);
    const nDPS = await nextProductionDpsNumber(tx, run.organizationId, prefix);
    const input = parseInput(productionDpsSigningInput, { ...fiscal, nDPS, dCompet: run.period + "-01" });
    const reservedDpsId = prefix + nDPS.padStart(15, "0");
    await tx.automaticInvoiceRun.update({ where: { organizationId: run.organizationId, id: run.id }, data: { reservedDpsId, preparationInput: input } });
    return { input, invoice };
  });
}

async function finish(prisma: PrismaClient, run: AutomaticInvoiceRun, operationId: string, status: "AUTHORIZED" | "REJECTED" | "BLOCKED" | "PENDING" | "QUEUED", errorCode: string | null) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${run.organizationId} FOR SHARE`;
    const changed = await tx.automaticInvoiceRun.updateMany({ where: { organizationId: run.organizationId, id: run.id, operationId }, data: {
      status, errorCode, operationId: null, busyUntil: null,
      nextAttemptAt: new Date(Date.now() + 60_000), finishedAt: status === "PENDING" || status === "QUEUED" ? null : new Date(),
    } });
    if (!changed.count) return;
    if (!run.oneTime && (status === "REJECTED" || status === "BLOCKED")) await tx.invoiceSchedule.updateMany({
      where: { organizationId: run.organizationId, id: run.scheduleId, automaticSourceHash: run.consentHash },
      data: { nextRunAt: null, pauseReason: errorCode ?? "automatic-rejected" },
    });
    await recordRegistration(tx, { organizationId: run.organizationId, actorUserId: null }, "INVOICE_SCHEDULE", run.scheduleId, "UPDATED");
  });
}

export async function runAutomaticInvoices(prisma: PrismaClient, vault: CertificateVault, config: ProductionIssuanceConfig) {
  const due = await prisma.automaticInvoiceRun.findMany({
    where: { status: { in: ["QUEUED", "PROCESSING", "PENDING"] }, nextAttemptAt: { lte: new Date() },
      OR: [{ busyUntil: null }, { busyUntil: { lt: new Date() } }] }, orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }], take: 5,
  });
  for (const run of due) {
    const operationId = randomUUID();
    const claimed = await prisma.automaticInvoiceRun.updateMany({ where: { organizationId: run.organizationId, id: run.id,
      status: { in: ["QUEUED", "PROCESSING", "PENDING"] }, OR: [{ busyUntil: null }, { busyUntil: { lt: new Date() } }] },
      data: { operationId, busyUntil: new Date(Date.now() + 120_000), status: "PROCESSING", attempts: { increment: 1 } } });
    if (!claimed.count) continue;
    const actor = { organizationId: run.organizationId, actorUserId: run.authorizedBy };
    try {
      let current = await prisma.automaticInvoiceRun.findUniqueOrThrow({ where: { organizationId: run.organizationId, id: run.id } });
      let prepared = current.reservedDpsId ? await prisma.preparedDps.findUnique({ where: {
        organizationId_environment_id: { organizationId: run.organizationId, environment: "PRODUCTION", id: current.reservedDpsId }, invoiceId: run.invoiceId,
      } }) : null;
      if (!prepared) {
        const { input, invoice } = await reserveInput(prisma, run, operationId);
        const result = await prepareInvoiceDps(prisma, actor, run.invoiceId, invoice.updatedAt, input, vault, {
          beforeSave: async (tx) => { await guardIntent(tx, run, operationId); },
        });
        prepared = await prisma.preparedDps.findUniqueOrThrow({ where: {
          organizationId_environment_id: { organizationId: run.organizationId, environment: "PRODUCTION", id: result.saved.id }, invoiceId: run.invoiceId,
        } });
      }
      if (prepared.productionStatus !== "AUTHORIZED" && prepared.productionStatus !== "REJECTED") {
        await runProductionIssuance(prisma, actor, { id: run.invoiceId, dpsId: prepared.id },
          prepared.productionStatus === "PENDING" ? "reconcile" : "submit", config, undefined,
          async (tx) => { await guardIntent(tx, run, operationId); });
        prepared = await prisma.preparedDps.findUniqueOrThrow({ where: { organizationId_environment_id: {
          organizationId: run.organizationId, environment: "PRODUCTION", id: prepared.id }, invoiceId: run.invoiceId } });
      }
      await finish(prisma, run, operationId, prepared.productionStatus ?? "BLOCKED", prepared.productionCodes[0] ?? null);
    } catch (error) {
      const current = await prisma.automaticInvoiceRun.findUniqueOrThrow({ where: { organizationId: run.organizationId, id: run.id } });
      const pending = current.reservedDpsId ? await prisma.preparedDps.findUnique({ where: { organizationId_environment_id: {
        organizationId: run.organizationId, environment: "PRODUCTION", id: current.reservedDpsId }, invoiceId: run.invoiceId }, select: { productionStatus: true } }) : null;
      // A reserved transmission is reconciled by GET only, including after restarts, pauses or lost responses.
      await finish(prisma, run, operationId, pending?.productionStatus === "PENDING" ? "PENDING" : (error instanceof RequestError || error instanceof FiscalError) && error.code === "certificate-busy" ? "QUEUED" : "BLOCKED",
        error instanceof RequestError || error instanceof FiscalError ? error.code : "automatic-operation-failed");
    }
  }
}
