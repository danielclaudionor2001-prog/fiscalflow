import { X509Certificate, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { ParseOption, XmlBufferInputProvider, XmlDocument, XmlElement, XsdValidator, xmlRegisterInputProvider } from "libxml2-wasm";
import { SignedXml } from "xml-crypto";
import { FiscalError } from "./errors.ts";

import { nfeTpAmb, nfeEnvironmentError, type NfeEnvironment } from "./nfe-environment.ts";

import { nfeKeyState, nfeStateCodes } from "./nfe-state.ts";

export const nfeNamespace = "http://www.portalfiscal.inf.br/nfe";
export const nfeNs = { n: nfeNamespace, ds: "http://www.w3.org/2000/09/xmldsig#" };
export const nfeKeyPattern = /^(?:35|42)[0-9]{18}55[0-9]{22}$/;
export const testRecipientName = "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL";
const canonical = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const enveloped = nfeNs.ds + "enveloped-signature";
const rsaSha1 = nfeNs.ds + "rsa-sha1", sha1 = nfeNs.ds + "sha1";
export const nfeXmlLimit = 1024 * 1024;
const schemaBase = "https://fiscalfloow.invalid/nfe-010h-v1.03/";
let schemas: Record<string, Buffer> | undefined;
export const nfeError = (code = "invalid-nfe-xml") => new FiscalError(code, "Confira o XML de NF-e 55 de São Paulo ou Santa Catarina no ambiente selecionado.");
export const xmlEscape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

export function openNfeXml(xml: Buffer) {
  if (!xml.length || xml.length > nfeXmlLimit) throw nfeError();
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(xml);
    if (/<!DOCTYPE|<!ENTITY/i.test(text) || /<\?xml[^?]*encoding\s*=\s*["'](?!utf-8["'])/i.test(text)) throw nfeError();
    return XmlDocument.fromString(text, { option: ParseOption.XML_PARSE_NONET | ParseOption.XML_PARSE_NO_XXE });
  } catch { throw nfeError(); }
}

export const xmlValue = (doc: XmlDocument, path: string) => String(doc.eval(`string(${path})`, nfeNs));

export function validateNfeSchema(doc: XmlDocument, root: "NFe" | "nfeProc" | "retEnviNFe" | "enviNFe") {
  try {
    if (!schemas) {
      const names = ["nfe_v4.00.xsd", "leiauteNFe_v4.00.xsd", "tiposBasico_v4.00.xsd", "DFeTiposBasicos_v1.00.xsd", "xmldsig-core-schema_v1.01.xsd"];
      schemas = Object.fromEntries(names.map((name) => [schemaBase + name, readFileSync(new URL(`../../fiscal-schemas/nfe-010h-v1.03/${name}`, import.meta.url))]));
      if (!xmlRegisterInputProvider(new XmlBufferInputProvider(schemas))) { schemas = undefined; throw nfeError("nfe-schema-unavailable"); }
    }
    const types = { NFe: "TNFe", nfeProc: "TNfeProc", retEnviNFe: "TRetEnviNFe", enviNFe: "TEnviNFe" };
    // Root bindings to the unmodified official complex types in PL 010h v1.03.
    const xsd = XmlDocument.fromString(`<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:n="${nfeNamespace}" targetNamespace="${nfeNamespace}" elementFormDefault="qualified"><xs:include schemaLocation="leiauteNFe_v4.00.xsd"/><xs:element name="${root}" type="n:${types[root]}"/></xs:schema>`, { url: schemaBase + "root.xsd" });
    try {
      const validator = XsdValidator.fromDoc(xsd);
      try { validator.validate(doc); } finally { validator.dispose(); }
    } finally { xsd.dispose(); }
  } catch (error) {
    if (error instanceof FiscalError) throw error;
    throw nfeError("nfe-invalid-schema");
  }
}

export function nfeCheckDigit(first43: string) {
  if (!/^\d{43}$/.test(first43)) throw nfeError();
  let sum = 0, weight = 2;
  for (let i = 42; i >= 0; i--) { sum += Number(first43[i]) * weight; weight = weight === 9 ? 2 : weight + 1; }
  const digit = 11 - sum % 11;
  return String(digit >= 10 ? 0 : digit);
}

export function nfeInfo(doc: XmlDocument, environment: NfeEnvironment = "HOMOLOGATION") {
  const base = "/n:NFe/n:infNFe";
  const v = (field: string) => xmlValue(doc, base + "/" + field);
  if (doc.find(base, nfeNs).length !== 1 || doc.find("//n:infNFe", nfeNs).length !== 1) throw nfeError();
  const id = v("@Id"), key = id.slice(3), cnpj = v("n:emit/n:CNPJ"), issuedAt = v("n:ide/n:dhEmi");
  const series = v("n:ide/n:serie"), number = v("n:ide/n:nNF"), numericCode = v("n:ide/n:cNF");
  if (!nfeKeyPattern.test(key) || id !== "NFe" + key || nfeCheckDigit(key.slice(0, 43)) !== key[43] ||
      !/^\d{14}$/.test(cnpj) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/.test(issuedAt) || !Number.isFinite(Date.parse(issuedAt)) ||
      !/^\d{1,3}$/.test(series) || Number(series) > 889 || !/^[1-9]\d{0,8}$/.test(number) || !/^\d{8}$/.test(numericCode)) throw nfeError();
  const state = nfeKeyState(key), stateCode = nfeStateCodes[state];
  const expected = stateCode + issuedAt.slice(2, 4) + issuedAt.slice(5, 7) + cnpj + "55" + series.padStart(3, "0") + number.padStart(9, "0") + "1" + numericCode;
  if (key !== expected + nfeCheckDigit(expected) || v("@versao") !== "4.00" || v("n:ide/n:cDV") !== key[43] ||
      v("n:ide/n:tpAmb") !== nfeTpAmb(environment) || v("n:ide/n:mod") !== "55" || v("n:ide/n:cUF") !== stateCode || v("n:ide/n:tpEmis") !== "1" ||
      v("n:ide/n:tpImp") !== "1" || v("n:ide/n:finNFe") !== "1" || v("n:ide/n:tpNF") !== "1" ||
      v("n:emit/n:enderEmit/n:UF") !== state || !v("n:emit/n:enderEmit/n:cMun").startsWith(stateCode) || !v("n:ide/n:cMunFG").startsWith(stateCode) ||
      (environment === "HOMOLOGATION" ? v("n:dest/n:xNome") !== testRecipientName : !v("n:dest/n:xNome").trim() || v("n:dest/n:xNome") === testRecipientName)) throw nfeError(nfeEnvironmentError(environment));
  return { id, key, cnpj, series: Number(series), number: Number(number), issuedAt, state };
}

export function validateSignedNfe(xml: Buffer, environment: NfeEnvironment = "HOMOLOGATION") {
  const doc = openNfeXml(xml);
  try {
    const info = nfeInfo(doc, environment);
    validateNfeSchema(doc, "NFe");
    const signaturePath = "/n:NFe/ds:Signature", signedInfo = signaturePath + "/ds:SignedInfo", reference = signedInfo + "/ds:Reference";
    const signature = doc.get(signaturePath, nfeNs);
    if (!(signature instanceof XmlElement) || doc.find("//ds:Signature", nfeNs).length !== 1 ||
        doc.find(reference, nfeNs).length !== 1 || xmlValue(doc, reference + "/@URI") !== "#" + info.id ||
        xmlValue(doc, signedInfo + "/ds:CanonicalizationMethod/@Algorithm") !== canonical ||
        xmlValue(doc, signedInfo + "/ds:SignatureMethod/@Algorithm") !== rsaSha1 ||
        xmlValue(doc, reference + "/ds:DigestMethod/@Algorithm") !== sha1 ||
        doc.find(reference + "/ds:Transforms/ds:Transform", nfeNs).length !== 2 ||
        xmlValue(doc, reference + "/ds:Transforms/ds:Transform[1]/@Algorithm") !== enveloped ||
        xmlValue(doc, reference + "/ds:Transforms/ds:Transform[2]/@Algorithm") !== canonical ||
        doc.find(signaturePath + "/ds:KeyInfo/ds:X509Data/ds:X509Certificate", nfeNs).length !== 1) throw nfeError("invalid-nfe-signature");
    try {
      const pem = xmlValue(doc, signaturePath + "/ds:KeyInfo/ds:X509Data/ds:X509Certificate");
      const cert = new X509Certificate(Buffer.from(pem, "base64"));
      const verifier = new SignedXml({ publicCert: cert.toString(), getCertFromKeyInfo: () => null });
      verifier.loadSignature(signature.canonicalizeToString());
      if (!verifier.checkSignature(xml.toString("utf8")) || verifier.getSignedReferences().length !== 1) throw nfeError();
      const verified = openNfeXml(Buffer.from(verifier.getSignedReferences()[0]));
      try { if (xmlValue(verified, "/n:infNFe/@Id") !== info.id || xmlValue(verified, "/n:infNFe/n:emit/n:CNPJ") !== info.cnpj) throw nfeError(); }
      finally { verified.dispose(); }
      return { ...info, fingerprint: cert.fingerprint256, digest: xmlValue(doc, reference + "/ds:DigestValue") };
    } catch { throw nfeError("invalid-nfe-signature"); }
  } finally { doc.dispose(); }
}

export function signNfe(xml: Buffer, key: { cnpj: string; fingerprint: string; privateKey: KeyObject | string; publicCert: string }, environment: NfeEnvironment = "HOMOLOGATION") {
  const doc = openNfeXml(xml);
  try {
    const info = nfeInfo(doc, environment);
    if (info.cnpj !== key.cnpj) throw nfeError("certificate-holder-mismatch");
    if (doc.find("//ds:Signature", nfeNs).length) throw nfeError("nfe-already-signed");
  } finally { doc.dispose(); }
  const signer = new SignedXml({ privateKey: key.privateKey, publicCert: key.publicCert,
    signatureAlgorithm: rsaSha1, canonicalizationAlgorithm: canonical });
  signer.addReference({ xpath: "/*[local-name(.)='NFe']/*[local-name(.)='infNFe']", digestAlgorithm: sha1, transforms: [enveloped, canonical] });
  signer.computeSignature(xml.toString("utf8"), { location: { reference: "/*", action: "append" } });
  const signed = Buffer.from(signer.getSignedXml());
  const info = validateSignedNfe(signed, environment);
  if (info.fingerprint !== key.fingerprint) throw nfeError("certificate-holder-mismatch");
  return { ...info, xml: signed };
}

export function authorizedNfe(xml: Buffer, protocolXml: string, environment: NfeEnvironment = "HOMOLOGATION") {
  const signed = validateSignedNfe(xml, environment);
  const protocol = openNfeXml(Buffer.from(protocolXml));
  try {
    const base = "/n:protNFe/n:infProt";
    if (protocol.find(base, nfeNs).length !== 1 || protocol.find("//n:infProt", nfeNs).length !== 1 ||
        xmlValue(protocol, base + "/n:tpAmb") !== nfeTpAmb(environment) || xmlValue(protocol, base + "/n:chNFe") !== signed.key ||
        xmlValue(protocol, base + "/n:digVal") !== signed.digest || !["100", "150"].includes(xmlValue(protocol, base + "/n:cStat")) ||
        !/^\d{15}$/.test(xmlValue(protocol, base + "/n:nProt")) || !Number.isFinite(Date.parse(xmlValue(protocol, base + "/n:dhRecbto")))) throw nfeError("invalid-nfe-protocol");
    const proc = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${nfeNamespace}" versao="4.00">` +
      xml.toString("utf8").replace(/^\s*<\?xml[^?]*\?>/, "") + protocolXml.replace(/^\s*<\?xml[^?]*\?>/, "") + "</nfeProc>");
    const doc = openNfeXml(proc);
    try { validateNfeSchema(doc, "nfeProc"); } finally { doc.dispose(); }
    return { xml: proc, protocol: xmlValue(protocol, base + "/n:nProt"), authorizedAt: xmlValue(protocol, base + "/n:dhRecbto") };
  } finally { protocol.dispose(); }
}
