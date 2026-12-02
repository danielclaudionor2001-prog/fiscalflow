import { X509Certificate } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { XmlBufferInputProvider, XmlC14NMode, XmlDocument, XmlElement, XsdValidator, xmlRegisterInputProvider } from "libxml2-wasm";
import { SignedXml } from "xml-crypto";
import { z } from "zod";
import { nfeCheckDigit, nfeError, nfeKeyPattern, nfeNamespace, nfeNs, openNfeXml, xmlEscape, xmlValue } from "./nfe-xml.ts";
import type { NfeTransport } from "./nfe-transport.ts";
import { nfeCalendarYear } from "./nfe-readiness.ts";

import { nfeTpAmb, nfeEnvironmentError, type NfeEnvironment } from "./nfe-environment.ts";

import { nfeKeyState, nfeStateCodes, type NfeState } from "./nfe-state.ts";

export type NfeActionKind = "CANCEL" | "CCE" | "VOID";
const explanation = z.string().trim().min(15).max(255).refine((s) => !/[\u0000-\u001f]/.test(s));
export const nfeActionInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("CANCEL"), idempotencyKey: z.uuid(), documentId: z.string().min(1).max(128), explanation }),
  z.strictObject({ kind: z.literal("CCE"), idempotencyKey: z.uuid(), documentId: z.string().min(1).max(128), explanation: z.string().trim().min(15).max(1000).refine((s) => !/[\u0000-\u001f]/.test(s)), confirmLegalLimits: z.literal(true) }),
  z.strictObject({ kind: z.literal("VOID"), idempotencyKey: z.uuid(), year: z.number().int().min(2026).max(2099), series: z.number().int().min(0).max(889),
    first: z.number().int().min(1).max(999999999), last: z.number().int().min(1).max(999999999), explanation }),
]);
const directories = { CANCEL: "cancel", CCE: "cce", VOID: "inutil" };
const layouts = { CANCEL: "leiauteEvento_v1.00.xsd", CCE: "leiauteEvento_v1.00.xsd", VOID: "leiauteInutNFe_v4.00.xsd" };
const schemaTypes = { evento: "TEvento", envEvento: "TEnvEvento", retEnvEvento: "TRetEnvEvento", retEvento: "TRetEvento", procEventoNFe: "TProcEvento",
  inutNFe: "TInutNFe", retInutNFe: "TRetInutNFe", procInutNFe: "TProcInutNFe" };
const registered = new Set<string>();
export function validateNfeActionSchema(xml: Buffer, kind: NfeActionKind, root: keyof typeof schemaTypes) {
  const directory = directories[kind], base = `https://fiscalfloow.invalid/nfe-actions/${directory}/`;
  try {
    if (!registered.has(directory)) {
      const folder = new URL(`../../fiscal-schemas/nfe-actions/${directory}/`, import.meta.url);
      const files = Object.fromEntries(readdirSync(folder).filter((name) => name.endsWith(".xsd")).map((name) => [base + name, readFileSync(new URL(name, folder))]));
      if (!xmlRegisterInputProvider(new XmlBufferInputProvider(files))) throw nfeError("nfe-schema-unavailable");
      registered.add(directory);
    }
    const schemaType = kind === "CANCEL" && root === "retEvento" ? "TRetEvento" : schemaTypes[root];
    const xsd = XmlDocument.fromString(`<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:n="${nfeNamespace}" targetNamespace="${nfeNamespace}" elementFormDefault="qualified"><xs:include schemaLocation="${layouts[kind]}"/><xs:element name="${root}" type="n:${schemaType}"/></xs:schema>`, { url: base + "root.xsd" });
    const doc = openNfeXml(xml);
    try { const validator = XsdValidator.fromDoc(xsd); try { validator.validate(doc); } finally { validator.dispose(); }
      // The current generic event schema intentionally leaves detEvento open. Validate the official specific layout too.
      if (kind !== "VOID") for (const detail of doc.find("//n:detEvento", nfeNs)) {
        const file = kind === "CANCEL" ? "e110111_v1.00.xsd" : "e110110_v1.00.xsd";
        const detailXsd = XmlDocument.fromString(readFileSync(new URL(`../../fiscal-schemas/nfe-actions/${directory}/${file}`, import.meta.url), "utf8"), { url: base + file });
        const detailDoc = openNfeXml(Buffer.from(detail.canonicalizeToString()));
        try { const detailValidator = XsdValidator.fromDoc(detailXsd); try { detailValidator.validate(detailDoc); } finally { detailValidator.dispose(); } }
        finally { detailDoc.dispose(); detailXsd.dispose(); }
      }
    }
    finally { doc.dispose(); xsd.dispose(); }
  } catch { throw nfeError("nfe-invalid-action-schema"); }
}

// Literal required by the official CC-e layout, not editable by the caller.
export const cceConditions = "A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados cadastrais que implique mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.";
export function createNfeAction(input: z.infer<typeof nfeActionInput>, issuer: string, document?: { accessKey: string; protocol: string | null }, sequence = 1, now = new Date(), environment: NfeEnvironment = "HOMOLOGATION", state: NfeState = "SC") {
  const stateCode = input.kind === "VOID" ? nfeStateCodes[state] : document?.accessKey.slice(0, 2);
  if (!/^\d{14}$/.test(issuer)) throw nfeError("nfe-registration-required");
  if (input.kind === "VOID") {
    if (input.last < input.first || input.last - input.first >= 10000 || input.year > nfeCalendarYear(now)) throw nfeError("nfe-invalid-range");
    const year = String(input.year).slice(2), id = "ID" + stateCode + year + issuer + "55" + String(input.series).padStart(3, "0") + String(input.first).padStart(9, "0") + String(input.last).padStart(9, "0");
    return Buffer.from(`<inutNFe xmlns="${nfeNamespace}" versao="4.00"><infInut Id="${id}"><tpAmb>${nfeTpAmb(environment)}</tpAmb><xServ>INUTILIZAR</xServ><cUF>${stateCode}</cUF><ano>${year}</ano><CNPJ>${issuer}</CNPJ><mod>55</mod><serie>${input.series}</serie><nNFIni>${input.first}</nNFIni><nNFFin>${input.last}</nNFFin><xJust>${xmlEscape(input.explanation)}</xJust></infInut></inutNFe>`);
  }
  if (!document || !nfeKeyPattern.test(document.accessKey) || nfeCheckDigit(document.accessKey.slice(0, 43)) !== document.accessKey[43] || document.accessKey.slice(6, 20) !== issuer ||
      !/^\d{15}$/.test(document.protocol ?? "") || sequence < 1 || sequence > 20 || (input.kind === "CANCEL" && sequence !== 1)) throw nfeError("nfe-action-not-allowed");
  const type = input.kind === "CANCEL" ? "110111" : "110110", id = "ID" + type + document.accessKey + String(sequence).padStart(2, "0");
  const details = input.kind === "CANCEL" ? `<descEvento>Cancelamento</descEvento><nProt>${document.protocol}</nProt><xJust>${xmlEscape(input.explanation)}</xJust>` :
    `<descEvento>Carta de Correcao</descEvento><xCorrecao>${xmlEscape(input.explanation)}</xCorrecao><xCondUso>${cceConditions}</xCondUso>`;
  const time = new Date(now.getTime() - 3 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "-03:00");
  return Buffer.from(`<evento xmlns="${nfeNamespace}" versao="1.00"><infEvento Id="${id}"><cOrgao>${stateCode}</cOrgao><tpAmb>${nfeTpAmb(environment)}</tpAmb><CNPJ>${issuer}</CNPJ><chNFe>${document.accessKey}</chNFe><dhEvento>${time}</dhEvento><tpEvento>${type}</tpEvento><nSeqEvento>${sequence}</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00">${details}</detEvento></infEvento></evento>`);
}

export function nfeActionInfo(xml: Buffer, kind: NfeActionKind, environment: NfeEnvironment = "HOMOLOGATION") {
  const doc = openNfeXml(xml);
  try {
    const root = kind === "VOID" ? "inutNFe" : "evento", node = kind === "VOID" ? "infInut" : "infEvento", base = `/n:${root}/n:${node}`;
    const v = (path: string) => xmlValue(doc, base + "/" + path), cnpj = v("n:CNPJ"), id = v("@Id");
    if (doc.find(base, nfeNs).length !== 1 || doc.find(`//n:${node}`, nfeNs).length !== 1 || v("n:tpAmb") !== nfeTpAmb(environment) || !/^\d{14}$/.test(cnpj)) throw nfeError(nfeEnvironmentError(environment));
    const key = v("n:chNFe"), sequence = Number(v("n:nSeqEvento"));
    const stateCode = kind === "VOID" ? v("n:cUF") : key.slice(0, 2);
    if (!["35", "42"].includes(stateCode)) throw nfeError("nfe-state-not-supported");
    const state = nfeKeyState(stateCode);
    if (kind === "VOID") {
      const series = v("n:serie"), first = v("n:nNFIni"), last = v("n:nNFFin"), year = v("n:ano");
      if (v("n:cUF") !== stateCode || v("n:mod") !== "55" || v("n:xServ") !== "INUTILIZAR" || !/^\d{2}$/.test(year) || !/^\d{1,3}$/.test(series) || Number(series) > 889 ||
          !/^[1-9]\d{0,8}$/.test(first) || !/^[1-9]\d{0,8}$/.test(last) || Number(last) < Number(first) || Number(last) - Number(first) >= 10000 ||
          id !== "ID" + stateCode + year + cnpj + "55" + series.padStart(3, "0") + first.padStart(9, "0") + last.padStart(9, "0")) throw nfeError("nfe-invalid-range");
    } else if (!nfeKeyPattern.test(key) || key.slice(6, 20) !== cnpj || nfeCheckDigit(key.slice(0, 43)) !== key[43] || v("n:cOrgao") !== stateCode ||
        v("n:tpEvento") !== (kind === "CANCEL" ? "110111" : "110110") || !Number.isInteger(sequence) || sequence < 1 || sequence > (kind === "CCE" ? 20 : 1) ||
        id !== "ID" + v("n:tpEvento") + key + String(sequence).padStart(2, "0")) throw nfeError("nfe-action-not-allowed");
    return { id, cnpj, key, sequence, root, node, state };
  } finally { doc.dispose(); }
}

const canonical = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315", ds = nfeNs.ds;
export function validateSignedNfeAction(xml: Buffer, kind: NfeActionKind, environment: NfeEnvironment = "HOMOLOGATION") {
  const info = nfeActionInfo(xml, kind, environment); validateNfeActionSchema(xml, kind, info.root as "evento" | "inutNFe");
  const doc = openNfeXml(xml);
  try {
    const base = `/n:${info.root}/ds:Signature`, sig = doc.get(base, nfeNs), ref = base + "/ds:SignedInfo/ds:Reference";
    if (!(sig instanceof XmlElement) || doc.find("//ds:Signature", nfeNs).length !== 1 || doc.find(ref, nfeNs).length !== 1 || xmlValue(doc, ref + "/@URI") !== "#" + info.id ||
        xmlValue(doc, base + "/ds:SignedInfo/ds:CanonicalizationMethod/@Algorithm") !== canonical || xmlValue(doc, base + "/ds:SignedInfo/ds:SignatureMethod/@Algorithm") !== ds + "rsa-sha1" ||
        xmlValue(doc, ref + "/ds:DigestMethod/@Algorithm") !== ds + "sha1" || doc.find(ref + "/ds:Transforms/ds:Transform", nfeNs).length !== 2 ||
        xmlValue(doc, ref + "/ds:Transforms/ds:Transform[1]/@Algorithm") !== ds + "enveloped-signature" || xmlValue(doc, ref + "/ds:Transforms/ds:Transform[2]/@Algorithm") !== canonical ||
        doc.find(base + "/ds:KeyInfo/ds:X509Data/ds:X509Certificate", nfeNs).length !== 1) throw nfeError("invalid-nfe-signature");
    const cert = new X509Certificate(Buffer.from(xmlValue(doc, base + "/ds:KeyInfo/ds:X509Data/ds:X509Certificate"), "base64"));
    const verifier = new SignedXml({ publicCert: cert.toString(), getCertFromKeyInfo: () => null }); verifier.loadSignature(sig.canonicalizeToString());
    if (!verifier.checkSignature(xml.toString()) || verifier.getSignedReferences().length !== 1) throw nfeError("invalid-nfe-signature");
    return { ...info, fingerprint: cert.fingerprint256 };
  } finally { doc.dispose(); }
}
export function signNfeAction(xml: Buffer, kind: NfeActionKind, key: { cnpj: string; fingerprint: string; privateKey: KeyObject | string; publicCert: string }, environment: NfeEnvironment = "HOMOLOGATION") {
  const info = nfeActionInfo(xml, kind, environment), doc = openNfeXml(xml);
  try { if (info.cnpj !== key.cnpj || doc.find("//ds:Signature", nfeNs).length) throw nfeError("certificate-holder-mismatch"); } finally { doc.dispose(); }
  const signer = new SignedXml({ privateKey: key.privateKey, publicCert: key.publicCert, signatureAlgorithm: ds + "rsa-sha1", canonicalizationAlgorithm: canonical });
  signer.addReference({ xpath: `/*[local-name(.)='${info.root}']/*[local-name(.)='${info.node}']`, digestAlgorithm: ds + "sha1", transforms: [ds + "enveloped-signature", canonical] });
  signer.computeSignature(xml.toString(), { location: { reference: "/*", action: "append" } });
  const signed = Buffer.from(signer.getSignedXml()), result = validateSignedNfeAction(signed, kind, environment);
  if (result.fingerprint !== key.fingerprint) throw nfeError("certificate-holder-mismatch");
  return { ...result, xml: signed };
}

export function nfeActionResult(xml: Buffer, kind: NfeActionKind, replyXml: string, environment: NfeEnvironment = "HOMOLOGATION") {
  const info = validateSignedNfeAction(xml, kind, environment), root = kind === "VOID" ? "retInutNFe" : "retEvento", node = kind === "VOID" ? "infInut" : "infEvento";
  validateNfeActionSchema(Buffer.from(replyXml), kind, root);
  const sent = openNfeXml(xml), received = openNfeXml(Buffer.from(replyXml));
  try {
    const base = `/n:${root}/n:${node}`, v = (s: string) => xmlValue(received, base + "/n:" + s), sv = (s: string) => xmlValue(sent, `/n:${info.root}/n:${info.node}/n:${s}`);
    if (received.find(base, nfeNs).length !== 1 || v("tpAmb") !== nfeTpAmb(environment) || v(kind === "VOID" ? "cUF" : "cOrgao") !== nfeStateCodes[info.state]) throw nfeError("invalid-nfe-action-response");
    const code = v("cStat"), reason = v("xMotivo"), registered = kind === "VOID" ? code === "102" : kind === "CCE" ? code === "135" : ["135", "155"].includes(code);
    if (registered) {
      const matches = kind === "VOID" ? ["CNPJ", "ano", "mod", "serie", "nNFIni", "nNFFin"] : ["chNFe", "tpEvento", "nSeqEvento"];
      if (matches.some((field) => v(field) !== sv(field)) || !/^\d{15,17}$/.test(v("nProt")) || !Number.isFinite(Date.parse(v(kind === "VOID" ? "dhRecbto" : "dhRegEvento")))) throw nfeError("invalid-nfe-action-response");
      const procRoot = kind === "VOID" ? "procInutNFe" : "procEventoNFe", version = kind === "VOID" ? "4.00" : "1.00";
      const processedXml = `<${procRoot} xmlns="${nfeNamespace}" versao="${version}">${xml.toString().replace(/^\s*<\?xml[^?]*\?>/, "")}${replyXml.replace(/^\s*<\?xml[^?]*\?>/, "")}</${procRoot}>`;
      validateNfeActionSchema(Buffer.from(processedXml), kind, procRoot);
      return { state: "REGISTERED" as const, code, reason, protocol: v("nProt"), processedXml };
    }
    return { state: (["136", "128", "573", "563", "108", "109", "656", "999"].includes(code) ? "INDETERMINATE" : "REJECTED") as "INDETERMINATE" | "REJECTED", code, reason };
  } finally { sent.dispose(); received.dispose(); }
}

export type NfeActionOutcome = { state: "REGISTERED" | "REJECTED" | "INDETERMINATE"; code?: string; reason?: string; protocol?: string; processedXml?: string };
export async function processNfeAction(xml: Buffer, kind: NfeActionKind, transport: NfeTransport, claim: () => Promise<boolean>, send: boolean, environment: NfeEnvironment = "HOMOLOGATION"): Promise<NfeActionOutcome> {
  const info = validateSignedNfeAction(xml, kind, environment);
  if (info.cnpj !== transport.identity.cnpj) throw nfeError("certificate-holder-mismatch");
  if (kind !== "VOID") {
    const lookup = await transport.request({ kind: "lookup", key: info.key });
    for (const candidate of lookup.events ?? []) {
      const doc = openNfeXml(Buffer.from(candidate));
      try {
        const event = doc.get("/n:procEventoNFe/n:evento", nfeNs), ret = doc.get("/n:procEventoNFe/n:retEvento", nfeNs);
        if (!(event instanceof XmlElement) || !(ret instanceof XmlElement) || xmlValue(doc, "/n:procEventoNFe/n:evento/n:infEvento/@Id") !== info.id) continue;
        const sent = openNfeXml(xml);
        // SOAP may add unused ancestor namespaces. Ignore only those during comparison/extraction;
        // the original payload must still match and the extracted event's signature is verified below.
        const comparable = { mode: XmlC14NMode.XML_C14N_EXCLUSIVE_1_0 };
        try {
          if (doc.get("/n:procEventoNFe/n:evento/n:infEvento", nfeNs)?.canonicalizeToString(comparable) !== sent.get("/n:evento/n:infEvento", nfeNs)?.canonicalizeToString(comparable)) throw nfeError("invalid-nfe-action-response");
        } finally { sent.dispose(); }
        validateSignedNfeAction(Buffer.from(event.canonicalizeToString(comparable)), kind, environment);
        return nfeActionResult(xml, kind, ret.canonicalizeToString(), environment);
      } finally { doc.dispose(); }
    }
    if (!["100", "150"].includes(lookup.code)) return { state: "INDETERMINATE", code: lookup.code, reason: "A consulta não confirmou a NF-e e o evento esperado. Não reenviar automaticamente." };
  }
  if (!send || !await claim()) return { state: "INDETERMINATE", reason: kind === "VOID" ? "A tentativa já foi reservada. Confira a inutilização no portal da SEFAZ; não há reenvio automático." : "Evento não localizado. A consulta não realiza novo envio." };
  try {
    const reply = await transport.request({ kind: kind === "VOID" ? "void" : "event", actionKind: kind, xml });
    if (reply.actionXml) return nfeActionResult(xml, kind, reply.actionXml, environment);
    return { state: "INDETERMINATE", code: reply.code, reason: reply.reason };
  } catch { return { state: "INDETERMINATE", reason: "Resultado não confirmado. A tentativa foi preservada e não será repetida." }; }
}
