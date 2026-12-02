import { createCipheriv, createDecipheriv, createSecretKey, randomBytes, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { RequestError } from "../http.ts";
import type { CertificateIdentity } from "./certificate.ts";
import type { CertificateTask } from "./certificate-worker.ts";
import type { DpsEnvironment } from "./documents.ts";
import type { ProductionNoteSummary } from "./sefin.ts";
import type { NfeServiceStatus } from "./nfe-status.ts";
import type { NfeReply, NfeTransport } from "./nfe-transport.ts";
import type { signNfe } from "./nfe-xml.ts";
import type { signNfeAction, NfeActionKind } from "./nfe-actions.ts";
import type { SefinResponse, SefinTransport } from "./sefin-transport.ts";

import type { NfeEnvironment } from "./nfe-environment.ts";

const nonceBytes = 12;
const tagBytes = 16;
const nonceEnd = nonceBytes + tagBytes;
import type { NfeState } from "./nfe-state.ts";

type Binding = { organizationId: string; version: string };
export type NfeTransportProvider = <T>(binding: Binding, sealed: Uint8Array, identity: CertificateIdentity,
  use: (transport: NfeTransport) => Promise<T>, state?: NfeState) => Promise<T>;
type TaskResult = {
  fingerprint: string; validFrom: Date; validUntil: Date;
  signed?: { id: string; xml: Uint8Array };
};

export type HomologationTransportProvider = <T>(
  binding: Binding,
  sealed: Uint8Array,
  identity: CertificateIdentity,
  use: (transport: SefinTransport) => Promise<T>,
) => Promise<T>;

export type ProductionNoteLookup = (
  binding: Binding,
  sealed: Uint8Array,
  identity: CertificateIdentity,
  accessKey: string,
) => Promise<ProductionNoteSummary>;

export type ProductionTransportProvider = <T>(
  binding: Binding, sealed: Uint8Array, identity: CertificateIdentity, use: (transport: SefinTransport) => Promise<T>,
  approval?: { dpsId: string; sha256: string },
) => Promise<T>;

let workerActive = false;
let sefinActive = false;

async function runWorker<T>(task: CertificateTask, timeoutMs: number) {
  const file = import.meta.url.endsWith(".ts") ? "./certificate-worker.ts" : "./certificate-worker.js";
  const worker = new Worker(new URL(file, import.meta.url), {
    workerData: task, execArgv: [], env: {},
    resourceLimits: { maxOldGenerationSizeMb: 96, stackSizeMb: 4 },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      worker.once("message", ({ result, error }: { result?: T; error?: string }) => {
        if (result) resolve(result);
        else reject(new RequestError(["sefin-unreachable", "nfe-status-unreachable", "nfe-unreachable"].includes(error ?? "") ? 502 : 422, error ?? "invalid-certificate"));
      });
      const fail = () => reject(new RequestError(422, "certificate-processing-failed"));
      worker.once("error", fail);
      worker.once("exit", fail);
      timer = setTimeout(fail, timeoutMs);
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

async function runTask(task: CertificateTask) {
  if (workerActive) throw new RequestError(429, "certificate-busy");
  workerActive = true;
  try { return await runWorker<TaskResult>(task, 10_000); }
  finally { workerActive = false; }
}

function aad({ organizationId, version }: Binding) {
  return Buffer.from(JSON.stringify(["fiscalflow-certificate-v1", organizationId, version]), "utf8");
}

function parseCertificateBundle(bundle: string, limit: number) {
  const pattern = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
  const certificates = bundle.match(pattern) ?? [];
  if (!certificates.length || certificates.length > limit || bundle.replace(pattern, "").trim()) {
    throw new Error("Invalid certificate bundle.");
  }
  return certificates;
}

export function createCertificateVault(keyValue: string, rootBundle: string, intermediateBundle?: string) {
  const bytes = Buffer.from(keyValue, "base64url");
  if (bytes.length !== 32 || bytes.toString("base64url") !== keyValue) {
    bytes.fill(0);
    throw new Error("Invalid certificate vault key.");
  }
  const key = createSecretKey(bytes);
  bytes.fill(0);

  const roots = parseCertificateBundle(rootBundle, 24);
  for (const pem of roots) {
    const root = new X509Certificate(pem);
    if (!root.ca || !root.checkIssued(root) || !root.verify(root.publicKey)) {
      throw new Error("The certificate root bundle must only contain trusted roots.");
    }
  }
  const intermediates = intermediateBundle === undefined ? [] : parseCertificateBundle(intermediateBundle, 64);
  for (const pem of intermediates) {
    const cert = new X509Certificate(pem);
    if (!cert.ca || (cert.checkIssued(cert) && cert.verify(cert.publicKey))) {
      throw new Error("The intermediate bundle must only contain intermediate CA certificates.");
    }
  }

  async function useSealed<T>(binding: Binding, sealed: Uint8Array, use: (pfx: Buffer, passphrase: string) => Promise<T>) {
    let payload: Buffer | undefined;
    let partial: Buffer | undefined;
    try {
      let passwordEnd: number;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, nonceBytes));
        decipher.setAAD(aad(binding));
        decipher.setAuthTag(sealed.subarray(nonceBytes, nonceEnd));
        partial = decipher.update(sealed.subarray(nonceEnd));
        payload = Buffer.concat([partial, decipher.final()]);
        passwordEnd = 2 + payload.readUInt16BE();
        if (passwordEnd <= 2 || passwordEnd >= payload.length) throw new Error("Invalid vault payload.");
      } catch {
        throw new RequestError(503, "certificate-unavailable");
      }
      return await use(payload.subarray(passwordEnd), payload.toString("utf8", 2, passwordEnd));
    } finally {
      partial?.fill(0);
      payload?.fill(0);
    }
  }

  async function useSefin<T>(binding: Binding, sealed: Uint8Array, use: (pfx: Buffer, passphrase: string) => Promise<T>) {
    if (sefinActive) throw new RequestError(429, "homologation-busy");
    sefinActive = true;
    try {
      return await useSealed(binding, sealed, use);
    } finally {
      sefinActive = false;
    }
  }

  const withHomologationTransport: HomologationTransportProvider = (binding, sealed, identity, use) =>
    useSefin(binding, sealed, (pfx, passphrase) => use({
      identity,
      request: (...operation) => runWorker<SefinResponse>({
        pfx, passphrase, roots, intermediates, cnpj: identity.cnpj,
        sefin: { kind: "homologation", fingerprint: identity.fingerprint, operation },
      }, 30_000),
    }));

  const nfeProvider = (environment: NfeEnvironment): NfeTransportProvider => (binding, sealed, identity, use, state = "SC") =>
    useSefin(binding, sealed, (pfx, passphrase) => use({ identity,
      request: (operation) => runWorker<NfeReply>({ pfx, passphrase, roots, intermediates, cnpj: identity.cnpj,
        nfeRequest: { fingerprint: identity.fingerprint, operation, environment, state } }, 30_000),
    }));

  const lookupProductionNote: ProductionNoteLookup = (binding, sealed, identity, accessKey) =>
    useSefin(binding, sealed, (pfx, passphrase) => runWorker<ProductionNoteSummary>({
      pfx, passphrase, roots, intermediates, cnpj: identity.cnpj,
      sefin: { kind: "production-lookup", fingerprint: identity.fingerprint, accessKey },
    }, 30_000));

  const withProductionTransport: ProductionTransportProvider = (binding, sealed, identity, use, approval) =>
    useSefin(binding, sealed, (pfx, passphrase) => use({
      identity,
      request: (...operation) => runWorker<SefinResponse>({
        pfx, passphrase, roots, intermediates, cnpj: identity.cnpj,
        sefin: { kind: "production-transmission", fingerprint: identity.fingerprint, operation, approval },
      }, 30_000),
    }));

  return {
    inspect(pfx: Buffer, passphrase: string, cnpj: string) {
      return runTask({ pfx, passphrase, roots, intermediates, cnpj });
    },

    seal(binding: Binding, pfx: Buffer, passphrase: string) {
      const password = Buffer.from(passphrase, "utf8");
      try {
        const length = Buffer.alloc(2);
        length.writeUInt16BE(password.length);
        const nonce = randomBytes(nonceBytes);
        const cipher = createCipheriv("aes-256-gcm", key, nonce);
        cipher.setAAD(aad(binding));
        const ciphertext = [cipher.update(length), cipher.update(password), cipher.update(pfx), cipher.final()];
        return Buffer.concat([nonce, cipher.getAuthTag(), ...ciphertext]);
      } finally {
        password.fill(0);
      }
    },

    sign(binding: Binding, sealed: Uint8Array, cnpj: string, unsigned: Buffer, environment?: DpsEnvironment) {
      return useSealed(binding, sealed, (pfx, passphrase) => runTask({ pfx, passphrase, roots, intermediates, cnpj, unsigned, environment }));
    },
    withHomologationTransport,
    withNfeHomologationTransport: nfeProvider("HOMOLOGATION"),
    withNfeProductionTransport: nfeProvider("PRODUCTION"),
    signNfeAction(binding: Binding, sealed: Uint8Array, cnpj: string, xml: Buffer, kind: NfeActionKind, environment: NfeEnvironment = "HOMOLOGATION") {
      return useSefin(binding, sealed, (pfx, passphrase) => runWorker<ReturnType<typeof signNfeAction>>({
        pfx, passphrase, roots, intermediates, cnpj, nfeActionSign: { xml, kind, environment },
      }, 15_000));
    },
    signNfe(binding: Binding, sealed: Uint8Array, cnpj: string, xml: Buffer, environment: NfeEnvironment = "HOMOLOGATION") {
      return useSefin(binding, sealed, (pfx, passphrase) => runWorker<ReturnType<typeof signNfe>>({
        pfx, passphrase, roots, intermediates, cnpj, nfeSign: { xml, environment },
      }, 15_000));
    },
    checkNfeScStatus(binding: Binding, sealed: Uint8Array, identity: CertificateIdentity, state: NfeState = "SC") {
      return useSefin(binding, sealed, (pfx, passphrase) => runWorker<NfeServiceStatus>({
        pfx, passphrase, roots, intermediates, cnpj: identity.cnpj,
        nfeStatus: { fingerprint: identity.fingerprint, state },
      }, 30_000));
    },
    lookupProductionNote,
    withProductionTransport,
  };
}

export type CertificateVault = ReturnType<typeof createCertificateVault>;

export function configureCertificateVault(key?: string, rootsFile?: string, intermediatesFile?: string) {
  if (!key && !rootsFile && !intermediatesFile) return undefined;
  if (!key || !rootsFile) throw new Error("Incomplete certificate vault configuration.");
  return createCertificateVault(
    key,
    readFileSync(rootsFile, "utf8"),
    intermediatesFile ? readFileSync(intermediatesFile, "utf8") : undefined,
  );
}
