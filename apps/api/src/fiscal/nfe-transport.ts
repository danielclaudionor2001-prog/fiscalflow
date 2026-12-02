import https from "node:https";
import { XmlElement } from "libxml2-wasm";
import type { CertificateIdentity, HomologationCredential } from "./certificate.ts";
import { nfeError, nfeKeyPattern, nfeNamespace, nfeNs, openNfeXml, validateNfeSchema, validateSignedNfe, xmlValue } from "./nfe-xml.ts";
import { validateNfeActionSchema, validateSignedNfeAction, type NfeActionKind } from "./nfe-actions.ts";

export type NfeOperation = { kind: "lookup"; key: string } | { kind: "authorize"; xml: Uint8Array; lot: string } |
  { kind: "event"; actionKind: NfeActionKind; xml: Uint8Array } | { kind: "void"; actionKind: NfeActionKind; xml: Uint8Array };
export type NfeReply = { code: string; reason: string; protocolXml?: string; actionXml?: string; events?: string[] };
export type NfeTransport = { identity: CertificateIdentity; request(operation: NfeOperation): Promise<NfeReply> };
import { nfeTpAmb, type NfeEnvironment } from "./nfe-environment.ts";
import { nfeKeyState, type NfeState } from "./nfe-state.ts";
const services = {
  authorize: { path: "/ws/NfeAutorizacao/NFeAutorizacao4.asmx", ws: "NFeAutorizacao4", method: "nfeAutorizacaoLote", root: "retEnviNFe" },
  lookup: { path: "/ws/NfeConsulta/NfeConsulta4.asmx", ws: "NFeConsultaProtocolo4", method: "nfeConsultaNF", root: "retConsSitNFe" },
  event: { path: "/ws/recepcaoevento/recepcaoevento4.asmx", ws: "NFeRecepcaoEvento4", method: "nfeRecepcaoEvento", root: "retEnvEvento" },
  void: { path: "/ws/nfeinutilizacao/nfeinutilizacao4.asmx", ws: "NFeInutilizacao4", method: "nfeInutilizacaoNF", root: "retInutNFe" },
} as const;
const soapNs = "http://www.w3.org/2003/05/soap-envelope";

export function parseNfeReply(xml: Buffer, kind: NfeOperation["kind"], environment: NfeEnvironment = "HOMOLOGATION"): NfeReply {
  const doc = openNfeXml(xml);
  const service = services[kind];
  const ns = { ...nfeNs, s: soapNs, w: "http://www.portalfiscal.inf.br/nfe/wsdl/" + service.ws };
  try {
    const base = `/s:Envelope/s:Body/w:nfeResultMsg/n:${service.root}`;
    if (Number(doc.eval("count(/s:Envelope/s:Body/*)", ns)) !== 1 ||
        Number(doc.eval("count(/s:Envelope/s:Body/w:nfeResultMsg/*)", ns)) !== 1 ||
        Number(doc.eval(`count(${base})`, ns)) !== 1) throw nfeError("invalid-nfe-response");
    const root = doc.get(base, ns);
    if (!(root instanceof XmlElement)) throw nfeError("invalid-nfe-response");
    if (kind === "event" || kind === "void") {
      const replyBase = kind === "void" ? base + "/n:infInut" : base;
      const v = (field: string) => { if (Number(doc.eval(`count(${replyBase}/n:${field})`, ns)) !== 1) throw nfeError("invalid-nfe-action-response"); return String(doc.eval(`string(${replyBase}/n:${field})`, ns)); };
      const code = v("cStat"), reason = v("xMotivo");
      if (v("tpAmb") !== nfeTpAmb(environment) || !/^\d{3,4}$/.test(code) || !reason.trim() || reason.length > 255 || /[\u0000-\u001f]/.test(reason)) throw nfeError("invalid-nfe-action-response");
      if (kind === "void") return { code, reason, actionXml: root.canonicalizeToString() };
      if (doc.find(base + "/n:retEvento", ns).length > 1) throw nfeError("invalid-nfe-action-response");
      const event = doc.get(base + "/n:retEvento", ns);
      return { code, reason, ...(event instanceof XmlElement && { actionXml: event.canonicalizeToString() }) };
    }
    for (const field of ["tpAmb", "cStat", "xMotivo"]) {
      if (Number(doc.eval(`count(${base}/n:${field})`, ns)) !== 1 || Number(doc.eval(`count(${base}/n:${field}/*)`, ns))) throw nfeError("invalid-nfe-response");
    }
    const v = (field: string) => String(doc.eval(`string(${base}/n:${field})`, ns));
    const code = v("cStat"), reason = v("xMotivo");
    if (v("tpAmb") !== nfeTpAmb(environment) || !/^\d{3}$/.test(code) || !reason.trim() || reason.length > 255 || /[\u0000-\u001f]/.test(reason)) throw nfeError("invalid-nfe-response");
    if (kind === "authorize") {
      const payload = openNfeXml(Buffer.from(root.toString()));
      try { validateNfeSchema(payload, "retEnviNFe"); } finally { payload.dispose(); }
    }
    if (Number(doc.eval(`count(${base}/n:protNFe)`, ns)) > 1 || Number(doc.eval("count(//n:protNFe)", ns)) > 1) throw nfeError("invalid-nfe-response");
    const protocol = doc.get(base + "/n:protNFe", ns);
    const events = doc.find(base + "/n:procEventoNFe", ns);
    if (events.length > 100) throw nfeError("invalid-nfe-response");
    return { code, reason, ...(protocol instanceof XmlElement && { protocolXml: protocol.canonicalizeToString() }), ...(events.length && { events: events.map((event) => event.canonicalizeToString()) }) };
  } finally { doc.dispose(); }
}

export function nfeHomologationTransport(credential: HomologationCredential): NfeTransport { return nfeTransport(credential, "HOMOLOGATION"); }

export function nfeTransport(credential: HomologationCredential, environment: NfeEnvironment, state: NfeState = "SC"): NfeTransport {
  const hostname = state === "SP" ? environment === "PRODUCTION" ? "nfe.fazenda.sp.gov.br" : "homologacao.nfe.fazenda.sp.gov.br" : environment === "PRODUCTION" ? "nfe.svrs.rs.gov.br" : "nfe-homologacao.svrs.rs.gov.br";
  const spPaths = { authorize: "/ws/nfeautorizacao4.asmx", lookup: "/ws/nfeconsultaprotocolo4.asmx", event: "/ws/nferecepcaoevento4.asmx", void: "/ws/nfeinutilizacao4.asmx" };
  return { identity: { cnpj: credential.cnpj, fingerprint: credential.fingerprint }, async request(operation) {
    const service = services[operation.kind];
    if (!service) throw nfeError("invalid-operation");
    let payload: string;
    if (operation.kind === "lookup") {
      if (!nfeKeyPattern.test(operation.key) || operation.key.slice(6, 20) !== credential.cnpj || nfeKeyState(operation.key) !== state) throw nfeError("certificate-holder-mismatch");
      payload = `<consSitNFe xmlns="${nfeNamespace}" versao="4.00"><tpAmb>${nfeTpAmb(environment)}</tpAmb><xServ>CONSULTAR</xServ><chNFe>${operation.key}</chNFe></consSitNFe>`;
    } else if (operation.kind === "event" || operation.kind === "void") {
      const xml = Buffer.from(operation.xml), info = validateSignedNfeAction(xml, operation.actionKind, environment);
      if (info.state !== state || info.cnpj !== credential.cnpj || info.fingerprint !== credential.fingerprint || (operation.kind === "void") !== (operation.actionKind === "VOID")) throw nfeError("certificate-holder-mismatch");
      payload = operation.kind === "void" ? xml.toString().replace(/^\s*<\?xml[^?]*\?>/, "") :
        `<envEvento xmlns="${nfeNamespace}" versao="1.00"><idLote>1</idLote>${xml.toString().replace(/^\s*<\?xml[^?]*\?>/, "")}</envEvento>`;
      validateNfeActionSchema(Buffer.from(payload), operation.actionKind, operation.kind === "void" ? "inutNFe" : "envEvento");
    } else {
      const xml = Buffer.from(operation.xml), info = validateSignedNfe(xml, environment);
      if (info.state !== state || info.cnpj !== credential.cnpj || info.fingerprint !== credential.fingerprint || !/^[1-9]\d{0,14}$/.test(operation.lot)) throw nfeError("certificate-holder-mismatch");
      payload = `<enviNFe xmlns="${nfeNamespace}" versao="4.00"><idLote>${operation.lot}</idLote><indSinc>1</indSinc>${xml.toString().replace(/^\s*<\?xml[^?]*\?>/, "")}</enviNFe>`;
      const envelope = openNfeXml(Buffer.from(payload));
      try { validateNfeSchema(envelope, "enviNFe"); } finally { envelope.dispose(); }
    }
    const ws = "http://www.portalfiscal.inf.br/nfe/wsdl/" + service.ws;
    const body = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="${soapNs}"><s:Body><nfeDadosMsg xmlns="${ws}">${payload}</nfeDadosMsg></s:Body></s:Envelope>`;
    const agent = new https.Agent({ secureContext: credential.secureContext, keepAlive: false, maxCachedSessions: 0 });
    const failure = () => nfeError("nfe-unreachable");
    try {
      return await new Promise<NfeReply>((resolve, reject) => {
        const req = https.request({ hostname, servername: hostname, protocol: "https:", port: 443, path: state === "SP" ? spPaths[operation.kind] : service.path,
          method: "POST", agent, rejectUnauthorized: true, signal: AbortSignal.timeout(20_000),
          headers: { "Content-Type": `application/soap+xml; charset=utf-8; action="${ws}/${service.method}"`,
            Accept: "application/soap+xml", "Content-Length": Buffer.byteLength(body) },
        }, (res) => {
          void (async () => {
            if (res.statusCode !== 200 || !/^(application\/soap\+xml|text\/xml)(?:;|$)/i.test(res.headers["content-type"] ?? "")) { res.destroy(); throw failure(); }
            const chunks: Buffer[] = []; let size = 0;
            for await (const chunk of res) {
              const buffer = Buffer.from(chunk); size += buffer.length;
              if (size > 1024 * 1024) { res.destroy(); throw failure(); }
              chunks.push(buffer);
            }
            resolve(parseNfeReply(Buffer.concat(chunks), operation.kind, environment));
          })().catch(() => reject(failure()));
        });
        req.on("error", () => reject(failure()));
        req.end(body);
      });
    } finally { agent.destroy(); }
  } };
}

export function nfeProtocolOutcome(reply: NfeReply, key: string, environment: NfeEnvironment = "HOMOLOGATION") {
  if (!reply.protocolXml) return undefined;
  const doc = openNfeXml(Buffer.from(reply.protocolXml));
  try {
    const base = "/n:protNFe/n:infProt";
    if (doc.find(base, nfeNs).length !== 1 || xmlValue(doc, base + "/n:tpAmb") !== nfeTpAmb(environment) || xmlValue(doc, base + "/n:chNFe") !== key) throw nfeError("invalid-nfe-protocol");
    const code = xmlValue(doc, base + "/n:cStat"), reason = xmlValue(doc, base + "/n:xMotivo");
    if (!/^\d{3}$/.test(code) || !reason.trim() || reason.length > 255) throw nfeError("invalid-nfe-protocol");
    return { code, reason, authorized: ["100", "150"].includes(code) };
  } finally { doc.dispose(); }
}
