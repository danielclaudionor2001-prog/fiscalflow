import { createAssistantVault, createOpenAiAssistant } from "./assistant/provider.ts";
import "dotenv/config";
import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import express from "express";
import { isIP } from "node:net";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { createApp } from "./app.ts";
import { emailSchema } from "./auth/credentials.ts";
import { createAuthRouter } from "./auth/router.ts";
import { configureCelcoinSandbox } from "./billing/celcoin-sandbox.ts";
import { configureAsaasGateway } from "./billing/asaas-vault.ts";
import { processAsaasWebhooks } from "./billing/asaas.ts";
import { configureCertificateVault } from "./fiscal/certificate-vault.ts";
import { dpsIdPattern } from "./fiscal/documents.ts";
import { runDueDraftSchedules } from "./invoices/schedules.ts";
import { runAutomaticInvoices } from "./invoices/automatic-schedules.ts";
import { createRegistrationsRouter } from "./registrations/router.ts";
import { organizationDocumentSchema } from "./registrations/input.ts";

const webOriginSchema = z.url().refine((origin) => {
  const url = URL.parse(origin);
  return url?.origin === origin && ["http:", "https:"].includes(url.protocol);
});

const config = z.object({
  API_HOST: z.string().min(1).default("127.0.0.1"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  TRUSTED_PROXY_IPS: z.string().trim().default("")
    .transform((value) => value ? value.split(",").map((ip) => ip.trim()) : [])
    .refine((ips) => ips.every((ip) => isIP(ip) !== 0)),
  TRUST_RENDER_PROXY: z.stringbool().default(false),
  RENDER: z.string().optional(),
  RENDER_SERVICE_TYPE: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3333),
  WEB_ORIGIN: webOriginSchema.default("http://127.0.0.1:5173"),
  WEB_ALTERNATE_ORIGIN: webOriginSchema.refine((origin) => origin.startsWith("https://")).optional(),
  SERVE_WEB: z.stringbool().default(false),
  NFSE_HOMOLOGATION_ENABLED: z.stringbool().default(false),
  NFE_HOMOLOGATION_ENABLED: z.stringbool().default(false),
  NFE_PRODUCTION_ENABLED: z.stringbool().default(false),
  NFSE_PRODUCTION_LOOKUP_CNPJ: z.preprocess(
    (value) => value === "" ? undefined : value,
    z.string().regex(/^[0-9A-Z]{12}[0-9]{2}$/).optional(),
  ),
  NFSE_PRODUCTION_PREPARATION_CNPJ: z.string().trim().default("")
    .transform((value) => value ? value.split(",").map((cnpj) => cnpj.trim()) : [])
    .pipe(z.array(z.string().regex(/^[0-9A-Z]{12}[0-9]{2}$/)))
    .transform((cnpjs) => new Set(cnpjs)),
  NFSE_PRODUCTION_APPROVED_DPS_ID: z.preprocess((value) => value === "" ? undefined : value, z.string().regex(dpsIdPattern).optional()),
  NFSE_PRODUCTION_APPROVED_DPS_SHA256: z.preprocess(
    (value) => value === "" ? undefined : value, z.string().regex(/^[0-9a-f]{64}$/).optional(),
  ),
  DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }),
}).refine(
  ({ NFSE_PRODUCTION_PREPARATION_CNPJ: cnpjs, NFSE_PRODUCTION_APPROVED_DPS_ID: id, NFSE_PRODUCTION_APPROVED_DPS_SHA256: sha256 }) =>
    (!id && !sha256) || Boolean(id && sha256 && id[10] === "2" && cnpjs.has(id.slice(11, 25))),
  { path: ["NFSE_PRODUCTION_APPROVED_DPS_ID"] },
).refine(
  ({ NODE_ENV, WEB_ORIGIN }) => NODE_ENV !== "production" || WEB_ORIGIN.startsWith("https://"),
  { path: ["WEB_ORIGIN"] },
).refine(
  (settings) => !settings.TRUST_RENDER_PROXY || (
    settings.NODE_ENV === "production" && settings.RENDER === "true" &&
    settings.RENDER_SERVICE_TYPE === "web" && settings.TRUSTED_PROXY_IPS.length === 0
  ),
  { path: ["TRUST_RENDER_PROXY"] },
).safeParse({ ...process.env, WEB_ORIGIN: process.env.WEB_ORIGIN || process.env.RENDER_EXTERNAL_URL });

if (!config.success) {
  const fields = config.error.issues.map((issue) => issue.path.join("."));
  console.error("Invalid API configuration:", fields.join(", "));
  process.exit(1);
}

const { API_HOST: host, PORT: port, WEB_ORIGIN: webOrigin, DATABASE_URL: databaseUrl } = config.data;
const alternateWebOrigin = config.data.WEB_ALTERNATE_ORIGIN;
const webOrigins = alternateWebOrigin ? [webOrigin, alternateWebOrigin] : webOrigin;
const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
const secureCookie = config.data.NODE_ENV === "production";
const trustedProxy = config.data.TRUST_RENDER_PROXY ? 1 : config.data.TRUSTED_PROXY_IPS;
const vault = (() => {
  try {
    return configureCertificateVault(
      process.env.FISCAL_CERTIFICATE_KEY,
      process.env.FISCAL_CERTIFICATE_ROOTS_FILE,
      process.env.FISCAL_CERTIFICATE_INTERMEDIATES_FILE,
    );
  } catch {
    console.error("Invalid certificate vault configuration. Check the encryption key and certificate bundles.");
    process.exit(1);
  }
})();
if (vault) console.info("A1 certificate vault initialized.");
const authRouter = createAuthRouter(prisma, webOrigins, secureCookie);
const celcoin = (() => {
  try {
    return configureCelcoinSandbox(process.env.CELCOIN_SANDBOX_CONFIG_FILE);
  } catch {
    console.error("Invalid Celcoin Sandbox configuration. Check the server-side file.");
    process.exit(1);
  }
})();
const homologation = config.data.NFSE_HOMOLOGATION_ENABLED ? vault?.withHomologationTransport : undefined;
const asaas = (() => {
  try { return configureAsaasGateway(process.env.BILLING_CREDENTIAL_KEY, process.env.FISCAL_CERTIFICATE_KEY); }
  catch { console.error("Invalid billing vault configuration. Check the external encryption key."); process.exit(1); }
})();
const lookupCnpj = config.data.NFSE_PRODUCTION_LOOKUP_CNPJ;
const productionLookup = lookupCnpj && vault ? { cnpj: lookupCnpj, lookup: vault.lookupProductionNote } : undefined;
const productionCnpjs = config.data.NFSE_PRODUCTION_PREPARATION_CNPJ;
const dpsId = config.data.NFSE_PRODUCTION_APPROVED_DPS_ID;
const sha256 = config.data.NFSE_PRODUCTION_APPROVED_DPS_SHA256;
const productionIssuance = vault ? {
  cnpjs: productionCnpjs, transport: vault.withProductionTransport, approval: dpsId && sha256 ? { dpsId, sha256 } : undefined,
} : undefined;
const registrationsRouter = createRegistrationsRouter(prisma, webOrigin, secureCookie, vault, celcoin, {
  alternateWebOrigin, homologation, productionLookup, productionIssuance, asaas,
  nfeHomologation: config.data.NFE_HOMOLOGATION_ENABLED ? vault?.withNfeHomologationTransport : undefined,
  nfeProduction: config.data.NFE_PRODUCTION_ENABLED ? vault?.withNfeProductionTransport : undefined,
  assistant: { provider: createOpenAiAssistant(), vault: createAssistantVault(process.env.ASSISTANT_CREDENTIAL_KEY || process.env.FISCAL_CERTIFICATE_KEY), apiKey: process.env.ASSISTANT_OPENAI_API_KEY || process.env.OPENAI_API_KEY, model: process.env.ASSISTANT_OPENAI_MODEL || "gpt-4.1-mini" },
});
const app = createApp(webOrigins, async () => {
  await prisma.$queryRaw`SELECT 1`;
}, authRouter, trustedProxy, registrationsRouter, Boolean(homologation));

if (config.data.SERVE_WEB) {
  const webRoot = new URL("../../web/dist/", import.meta.url);
  try {
    await access(new URL("index.html", webRoot));
  } catch {
    console.error("The web build is missing. Run npm run build before starting.");
    process.exit(1);
  }
  app.use(express.static(fileURLToPath(webRoot), { dotfiles: "deny" }));
}

async function bootstrapFirstAccess() {
  const raw = process.env.FISCALFLOW_FIRST_ACCESS;
  if (!raw) return;
  const input = z.strictObject({
    cnpj: organizationDocumentSchema.refine((document) => document.length === 14),
    company: z.string().trim().min(1).max(160),
    email: emailSchema,
    name: z.string().trim().min(1).max(120),
    tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
    expiresAt: z.iso.datetime().transform((value) => new Date(value)),
    platformOwner: z.boolean().default(false),
  }).parse(JSON.parse(raw));
  const { cnpj, company, expiresAt, platformOwner, ...invitation } = input;
  const ttl = expiresAt.getTime() - Date.now();
  if (ttl <= 0) return;
  if (ttl > 48 * 60 * 60 * 1000) throw new Error("Invalid first access expiry.");

  const created = await prisma.$transaction(async (tx) => {
    if (platformOwner) {
      const formattedCnpj = cnpj.replace(/^(..)(...)(...)(....)(..)$/, "$1.$2.$3/$4-$5");
      const existing = await tx.organization.findFirst({ where: { OR: [
        { cnpj: { in: [cnpj, formattedCnpj] } },
        { memberships: { some: { platformOwner: true } } },
        { accessInvitation: { is: { platformOwner: true } } },
      ] }, select: { id: true } });
      if (existing) return false;
    } else if (await tx.organization.count()) return false;

    await tx.organization.create({
      data: { cnpj, legalName: company, accessInvitation: { create: { ...invitation, expiresAt, platformOwner } } },
    });
    return true;
  }, { isolationLevel: "Serializable" });
  if (created) console.info("First access invitation created.");
}

try {
  await bootstrapFirstAccess();
} catch {
  console.error("Unable to configure first access. Check FISCALFLOW_FIRST_ACCESS and database migrations.");
  await prisma.$disconnect();
  process.exit(1);
}

let scheduleTimer: NodeJS.Timeout | undefined;
let scheduleRun: Promise<void> | undefined;
let asaasTimer: NodeJS.Timeout | undefined;
let asaasRun: Promise<void> | undefined;
function runAsaasEvents() {
  if (!asaas) return;
  asaasRun ??= processAsaasWebhooks(prisma, asaas).catch(() => {
    console.error("Unable to process pending billing events.");
  }).finally(() => { asaasRun = undefined; });
}

function runSchedules() {
  scheduleRun ??= (async () => {
    await runDueDraftSchedules(prisma);
    if (vault && productionIssuance) await runAutomaticInvoices(prisma, vault, productionIssuance);
  })().catch(() => {
    console.error("Unable to process draft schedules.");
  }).finally(() => {
    scheduleRun = undefined;
  });
}

const server = app.listen(port, host, () => {
  runSchedules();
  scheduleTimer = setInterval(runSchedules, 60_000);
  runAsaasEvents();
  if (asaas) asaasTimer = setInterval(runAsaasEvents, 10_000);
  console.log(`Fiscal Floow API listening on ${host}:${port}`);
});

server.on("error", () => {
  console.error("Unable to start the Fiscal Floow API. Check the host and port.");
  process.exitCode = 1;
});

function shutdown() {
  clearInterval(scheduleTimer);
  clearInterval(asaasTimer);
  server.close(async () => {
    try {
      await scheduleRun;
      await asaasRun;
      await prisma.$disconnect();
    } catch {
      console.error("Unable to close the database connection.");
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
