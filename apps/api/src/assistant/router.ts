import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient, type Role } from "@prisma/client";
import express from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authorize, type AuthSession } from "../auth/sessions.ts";
import { asyncRoute, parseInput, RequestError } from "../http.ts";
import { requirePlatformOwner } from "../organizations/platform.ts";
import { recordRegistration, requireActiveOrganization, tenantActor } from "../registrations/catalog.ts";
import { recordId } from "../registrations/input.ts";
import { assistantIntent, assistantKey, assistantModel, containsAssistantSecret, type AssistantIntent, type AssistantProvider, type createAssistantVault } from "./provider.ts";

export type AssistantOptions = { vault?: ReturnType<typeof createAssistantVault>; provider: AssistantProvider; apiKey?: string; model?: string };
const promptInput = z.strictObject({ requestKey: z.uuid(), prompt: z.string().trim().min(3).max(1800).refine(value => !containsAssistantSecret(value)) });
const connectionInput = z.strictObject({ apiKey: assistantKey, model: assistantModel, shareWithSubscribers: z.literal(true) });
const writable = (role: Role, action: string) => action === "CREATE_CUSTOMER" ? ["OWNER", "ADMIN"].includes(role) : ["OWNER", "ADMIN", "OPERATOR"].includes(role);
function permittedIntent(intent: AssistantIntent, role: Role) {
  if (intent.action !== "OPEN_PAGE" && intent.action !== "UNSUPPORTED" && !writable(role, intent.action)) return { ...intent, action: "UNSUPPORTED" as const };
  if (intent.action === "OPEN_PAGE") {
    const restricted: Record<string, Role[]> = { recebimento: ["OWNER"], certificados: ["OWNER", "ADMIN"], equipe: ["OWNER", "ADMIN"], recorrencias: ["OWNER", "ADMIN"],
      relatorios: ["OWNER", "ADMIN", "ACCOUNTANT"], planilhas: ["OWNER", "ADMIN", "ACCOUNTANT"], gestao: ["OWNER", "ADMIN", "ACCOUNTANT"], contas: ["OWNER", "ADMIN", "ACCOUNTANT"], boletos: ["OWNER", "ADMIN", "ACCOUNTANT"] };
    if (!intent.page || restricted[intent.page] && !restricted[intent.page].includes(role)) return { ...intent, action: "UNSUPPORTED" as const };
  }
  return intent;
}

export function createAssistantRouter(prisma: PrismaClient, cookie: string, allowLoopback: boolean, options?: AssistantOptions) {
  const router = express.Router(), read = authorize(prisma, cookie), owner = authorize(prisma, cookie, "OWNER");
  const json = express.json({ limit: "8kb", inflate: false });
  const secure: express.RequestHandler = (req, _res, next) => {
    const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
    next(req.secure || allowLoopback && local ? undefined : new RequestError(403, "secure-connection-required"));
  };
  const limited = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false,
    keyGenerator: (_req, res) => tenantActor(res).organizationId, message: { code: "assistant-rate-limited" } });
  async function connection() {
    if (!options) return undefined;
    if (options.apiKey) return { apiKey: options.apiKey, model: options.model ?? "gpt-4.1-mini", source: "ENV" as const };
    const row = await prisma.assistantConnection.findUnique({ where: { platformScope: "PLATFORM", organization: { archivedAt: null, accessSuspendedAt: null,
      memberships: { some: { role: "OWNER", platformOwner: true } } } } });
    if (!row || !options.vault) return undefined;
    return { apiKey: options.vault.open(row.organizationId, row.version, row.sealed), model: row.model, source: "PLATFORM" as const, row };
  }
  router.get("/config", read, asyncRoute(async (_req, res) => {
    const { membership } = res.locals.auth as AuthSession, current = await connection();
    const canConfigure = membership.role === "OWNER" && membership.platformOwner;
    res.set("Cache-Control", "no-store").json({ configured: Boolean(current), model: current?.model ?? "gpt-4.1-mini", canConfigure,
      connectionEditable: Boolean(options?.vault) && current?.source !== "ENV", source: current?.source ?? null,
      ...(canConfigure && { version: current?.source === "PLATFORM" && current.row.organizationId === membership.organization.id ? current.row.version : "missing" }),
      supported: ["Preparar NFS-e para revisão", "Preparar orçamento", "Preparar ordem de serviço", "Cadastrar cliente", "Abrir áreas e consultar notas por mês"],
      transmissionByAssistant: false });
  }));
  router.put("/connection", owner, secure, limited, json, asyncRoute(async (req, res) => {
    const actor = tenantActor(res), input = parseInput(connectionInput, req.body), expected = parseInput(z.string().regex(/^"(?:missing|[a-f0-9-]{36})"$/), req.get("If-Match")).slice(1, -1);
    await prisma.$transaction(tx => requirePlatformOwner(tx, actor));
    if (!options?.vault || options.apiKey) throw new RequestError(409, "assistant-connection-unavailable");
    try { await options.provider.validate(input.apiKey, input.model); } catch (error) { throw error instanceof RequestError ? error : new RequestError(503, "assistant-provider-unavailable"); }
    const version = randomUUID(), sealed = options.vault.seal(actor.organizationId, version, input.apiKey);
    await prisma.$transaction(async tx => {
      await requirePlatformOwner(tx, actor);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"assistant-connection:PLATFORM"}, 0))::text`;
      const prior = await tx.assistantConnection.findUnique({ where: { platformScope: "PLATFORM" } });
      if (prior && (prior.organizationId !== actor.organizationId || prior.version !== expected) || !prior && expected !== "missing") throw new RequestError(409, "assistant-connection-changed");
      await tx.assistantConnection.upsert({ where: { organizationId: actor.organizationId }, create: { organizationId: actor.organizationId, version, sealed, model: input.model },
        update: { version, sealed, model: input.model, connectedAt: new Date() } });
      await recordRegistration(tx, actor, "ASSISTANT_CONNECTION", version, prior ? "UPDATED" : "CREATED");
    });
    res.json({ connected: true, version });
  }));
  router.delete("/connection", owner, secure, asyncRoute(async (req, res) => {
    const actor = tenantActor(res), expected = req.get("If-Match")?.replaceAll('"', "");
    await prisma.$transaction(async tx => {
      await requirePlatformOwner(tx, actor);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"assistant-connection:PLATFORM"}, 0))::text`;
      const deleted = await tx.assistantConnection.deleteMany({ where: { organizationId: actor.organizationId, version: expected ?? "missing" } });
      if (!deleted.count) throw new RequestError(409, "assistant-connection-changed");
      await recordRegistration(tx, actor, "ASSISTANT_CONNECTION", expected!, "ARCHIVED");
    }); res.status(204).end();
  }));
  async function proposalView(row: { id: string; data: Prisma.JsonValue; requestKey: string; expiresAt: Date }, organizationId: string, role: Role) {
    const intent = permittedIntent(assistantIntent.parse(row.data), role);
    const query = intent.customerQuery?.trim(), document = intent.document?.replace(/[.\-/\s]/g, "");
    const [customers, services] = await Promise.all([
      query || document ? prisma.customer.findMany({ where: { organizationId, archivedAt: null, OR: [
        ...(query ? [{ name: { contains: query, mode: "insensitive" as const } }] : []), ...(document ? [{ federalTaxId: document }] : []),
      ] }, orderBy: { name: "asc" }, take: 20, select: { id: true, name: true, federalTaxId: true } }) : Promise.resolve([]),
      intent.action.startsWith("PREPARE_") ? prisma.service.findMany({ where: { organizationId, active: true, archivedAt: null }, orderBy: { name: "asc" }, take: 100,
        select: { id: true, name: true, defaultAmount: true } }) : Promise.resolve([]),
    ]);
    return { id: row.id, requestKey: row.requestKey, expiresAt: row.expiresAt, intent, customers, services: services.map(service => ({ ...service, defaultAmount: service.defaultAmount?.toFixed(2) ?? null })),
      requiresHumanConfirmation: true, transmitsDocuments: false };
  }
  router.post("/proposals", read, secure, limited, json, asyncRoute(async (req, res) => {
    const input = parseInput(promptInput, req.body), actor = tenantActor(res), { membership } = res.locals.auth as AuthSession;
    const hash = createHash("sha256").update(input.prompt).digest("hex");
    const row = await prisma.$transaction(async tx => {
      await requireActiveOrganization(tx, actor.organizationId);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"assistant:" + actor.organizationId}, 0))::text`;
      const prior = await tx.assistantProposal.findUnique({ where: { organizationId_actorUserId_requestKey: { ...actor, requestKey: input.requestKey } } });
      if (prior) { if (prior.inputHash !== hash) throw new RequestError(409, "assistant-request-conflict"); return { row: prior, fresh: false }; }
      if (await tx.assistantProposal.count({ where: { organizationId: actor.organizationId, createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } } }) >= 100) throw new RequestError(429, "assistant-daily-limit");
      const created = await tx.assistantProposal.create({ data: { ...actor, requestKey: input.requestKey, inputHash: hash, expiresAt: new Date(Date.now() + 24 * 3600_000) } });
      await recordRegistration(tx, actor, "ASSISTANT_PROPOSAL", created.id, "CREATED"); return { row: created, fresh: true };
    });
    if (!row.fresh) {
      if (row.row.expiresAt <= new Date()) throw new RequestError(410, "assistant-proposal-expired");
      if (row.row.status !== "READY") throw new RequestError(409, "assistant-request-pending");
      res.json(await proposalView(row.row, actor.organizationId, membership.role)); return;
    }
    try {
      const current = await connection(); if (!current || !options) throw new RequestError(409, "assistant-not-configured");
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const intent = permittedIntent(await options.provider.interpret(current.apiKey, current.model, input.prompt, today), membership.role);
      const ready = await prisma.$transaction(async tx => {
        await requireActiveOrganization(tx, actor.organizationId);
        if (!await tx.membership.count({ where: { organizationId: actor.organizationId, userId: actor.actorUserId, role: membership.role } })) throw new RequestError(403, "insufficient-role");
        const saved = await tx.assistantProposal.update({ where: { id: row.row.id, organizationId: actor.organizationId, actorUserId: actor.actorUserId }, data: { status: "READY", data: intent } });
        await recordRegistration(tx, actor, "ASSISTANT_PROPOSAL", saved.id, "UPDATED"); return saved;
      });
      res.status(201).json(await proposalView(ready, actor.organizationId, membership.role));
    } catch (error) {
      const code = error instanceof RequestError ? error.code : "assistant-provider-unavailable";
      await prisma.assistantProposal.updateMany({ where: { id: row.row.id, ...actor, status: "PENDING" }, data: { status: "FAILED", errorCode: code } });
      throw error instanceof RequestError ? error : new RequestError(503, "assistant-provider-unavailable");
    }
  }));
  router.get("/proposals/:id", read, asyncRoute(async (req, res) => {
    const actor = tenantActor(res), { membership } = res.locals.auth as AuthSession;
    const row = await prisma.assistantProposal.findUnique({ where: { id: parseInput(recordId, req.params.id), ...actor, expiresAt: { gt: new Date() } } });
    if (!row) throw new RequestError(404, "not-found");
    if (row.status !== "READY") throw new RequestError(409, "assistant-request-pending");
    res.set("Cache-Control", "no-store").json(await proposalView(row, actor.organizationId, membership.role));
  }));
  return router;
}
