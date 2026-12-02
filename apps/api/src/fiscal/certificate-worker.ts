import { parentPort, workerData } from "node:worker_threads";
import { loadHomologationCredential, loadTrustedA1 } from "./certificate.ts";
import { signHomologationDps, signProductionDps, type DpsEnvironment } from "./documents.ts";
import { FiscalError } from "./errors.ts";
import { checkNfeScService } from "./nfe-status.ts";
import { nfeTransport, type NfeOperation } from "./nfe-transport.ts";
import { signNfe } from "./nfe-xml.ts";
import { signNfeAction, type NfeActionKind } from "./nfe-actions.ts";
import { summarizeSefinProductionNote } from "./sefin.ts";
import { getSefinProductionNote, sefinProductionTransport, sefinTransport, type SefinTransport } from "./sefin-transport.ts";

import type { NfeEnvironment } from "./nfe-environment.ts";

import type { NfeState } from "./nfe-state.ts";

export type CertificateTask = {
  pfx: Uint8Array;
  passphrase: string;
  roots: string[];
  intermediates: string[];
  cnpj: string;
  unsigned?: Uint8Array;
  environment?: DpsEnvironment;
  nfeStatus?: { fingerprint: string; state?: NfeState };
  nfeSign?: { xml: Uint8Array; environment: NfeEnvironment };
  nfeActionSign?: { xml: Uint8Array; kind: NfeActionKind; environment: NfeEnvironment };
  nfeRequest?: { fingerprint: string; operation: NfeOperation; environment: NfeEnvironment; state: NfeState };
  sefin?: { fingerprint: string } & (
    | { kind: "homologation"; operation: Parameters<SefinTransport["request"]> }
    | { kind: "production-lookup"; accessKey: string }
    | { kind: "production-transmission"; operation: Parameters<SefinTransport["request"]>; approval?: { dpsId: string; sha256: string } }
  );
};

const task = workerData as CertificateTask;
const pfx = Buffer.from(task.pfx.buffer, task.pfx.byteOffset, task.pfx.byteLength);
try {
  if (task.nfeActionSign) {
    const key = loadTrustedA1(pfx, task.passphrase, task.roots, task.cnpj, task.intermediates);
    pfx.fill(0);
    parentPort?.postMessage({ result: signNfeAction(Buffer.from(task.nfeActionSign.xml), task.nfeActionSign.kind, key, task.nfeActionSign.environment) });
  } else if (task.nfeSign) {
    const key = loadTrustedA1(pfx, task.passphrase, task.roots, task.cnpj, task.intermediates);
    pfx.fill(0);
    parentPort?.postMessage({ result: signNfe(Buffer.from(task.nfeSign.xml), key, task.nfeSign.environment) });
  } else if (task.nfeRequest) {
    if (task.nfeRequest.environment === "PRODUCTION" && process.env.NFE_PRODUCTION_ENABLED !== "true") throw new FiscalError("nfe-production-disabled", "O envio NF-e de produção está bloqueado.");
    const credential = loadHomologationCredential(pfx, task.passphrase, task);
    if (credential.fingerprint !== task.nfeRequest.fingerprint) throw new FiscalError("certificate-holder-mismatch", "O A1 mudou.");
    pfx.fill(0);
    parentPort?.postMessage({ result: await nfeTransport(credential, task.nfeRequest.environment, task.nfeRequest.state).request(task.nfeRequest.operation) });
  } else if (task.nfeStatus) {
    const credential = loadHomologationCredential(pfx, task.passphrase, task);
    if (credential.fingerprint !== task.nfeStatus.fingerprint) {
      throw new FiscalError("certificate-holder-mismatch", "O certificado da conexão diverge do cadastro.");
    }
    pfx.fill(0);
    parentPort?.postMessage({ result: await checkNfeScService(credential, task.nfeStatus.state) });
  } else if (task.sefin) {
    const credential = loadHomologationCredential(pfx, task.passphrase, task);
    if (credential.fingerprint !== task.sefin.fingerprint) {
      throw new FiscalError("certificate-holder-mismatch", "O certificado da conexão diverge do cadastro.");
    }
    pfx.fill(0);
    let result;
    if (task.sefin.kind === "production-lookup") {
      result = summarizeSefinProductionNote(await getSefinProductionNote(credential, task.sefin.accessKey), task.sefin.accessKey, credential.cnpj);
    } else {
      const transport = task.sefin.kind === "homologation" ? sefinTransport(credential) : sefinProductionTransport(credential, task.sefin.approval);
      result = await transport.request(...task.sefin.operation);
    }
    parentPort?.postMessage({ result });
  } else {
    const key = loadTrustedA1(pfx, task.passphrase, task.roots, task.cnpj, task.intermediates);
    const { fingerprint, validFrom, validUntil } = key;
    const sign = task.environment === "PRODUCTION" ? signProductionDps : signHomologationDps;
    const signed = task.unsigned ? sign(Buffer.from(task.unsigned), key) : undefined;
    parentPort?.postMessage({ result: { fingerprint, validFrom, validUntil, signed } });
  }
} catch (error) {
  parentPort?.postMessage({ error: error instanceof FiscalError ? error.code : "invalid-certificate" });
} finally {
  pfx.fill(0);
}
