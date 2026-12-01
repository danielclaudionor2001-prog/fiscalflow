import https from "node:https";
import { XmlElement } from "libxml2-wasm";
import type { CertificateIdentity, HomologationCredential } from "./certificate.ts";
import { nfeError, nfeKeyPattern, nfeNamespace, nfeNs, openNfeXml, validateNfeSchema, validateSignedNfe, xmlValue } from "./nfe-xml.ts";

export type NfeOperation = { kind: "lookup"; key: string } | { kind: "authorize"; xml: Uint8Array; lot: string };
export type NfeReply = { code: string; reason: string; protocolXml?: string };
export type NfeTransport = { identity: CertificateIdentity; request(operation: NfeOperation): Promise<NfeReply> };
const hostname = "nfe-homologacao.svrs.rs.gov.br";
const services = {
  authorize: { path: "/ws/NfeAutorizacao/NFeAutorizacao4.asmx", ws: "NFeAutorizacao4", method: "nfeAutorizacaoLote", root: "retEnviNFe" },
  lookup: { path: "/ws/NfeConsulta/NfeConsulta4.asmx", ws: "NFeConsultaProtocolo4", method: "nfeConsultaNF", root: "retConsSitNFe" },
} as const;
const soapNs = "http://www.w3.org/2003/05/soap-envelope";

export function parseNfeReply(xml: Buffer, kind: NfeOperation["kind"]): NfeReply {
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
    for (const field of ["tpAmb", "cStat", "xMotivo"]) {
      if (Number(doc.eval(`count(${base}/n:${field})`, ns)) !== 1 || Number(doc.eval(`count(${base}/n:${field}/*)`, ns))) throw nfeError("invalid-nfe-response");
    }
    const v = (field: string) => String(doc.eval(`string(${base}/n:${field})`, ns));
    const code = v("cStat"), reason = v("xMotivo");
    if (v("tpAmb") !== "2" || !/^\d{3}$/.test(code) || !reason.trim() || reason.length > 255 || /[\u0000-\u001f]/.test(reason)) throw nfeError("invalid-nfe-response");
    if (kind === "authorize") {
      const payload = openNfeXml(Buffer.from(root.toString()));
      try { validateNfeSchema(payload, "retEnviNFe"); } finally { payload.dispose(); }
    }
    if (Number(doc.eval(`count(${base}/n:protNFe)`, ns)) > 1 || Number(doc.eval("count(//n:protNFe)", ns)) > 1) throw nfeError("invalid-nfe-response");
    const protocol = doc.get(base + "/n:protNFe", ns);
    return { code, reason, ...(protocol instanceof XmlElement && { protocolXml: protocol.canonicalizeToString() }) };
  } finally { doc.dispose(); }
}

export function nfeHomologationTransport(credential: HomologationCredential): NfeTransport {
  return { identity: { cnpj: credential.cnpj, fingerprint: credential.fingerprint }, async request(operation) {
    const service = services[operation.kind];
    if (!service) throw nfeError("invalid-operation");
    let payload: string;
    if (operation.kind === "lookup") {
      if (!nfeKeyPattern.test(operation.key) || operation.key.slice(6, 20) !== credential.cnpj) throw nfeError("certificate-holder-mismatch");
      payload = `<consSitNFe xmlns="${nfeNamespace}" versao="4.00"><tpAmb>2</tpAmb><xServ>CONSULTAR</xServ><chNFe>${operation.key}</chNFe></consSitNFe>`;
    } else {
      const xml = Buffer.from(operation.xml), info = validateSignedNfe(xml);
      if (info.cnpj !== credential.cnpj || info.fingerprint !== credential.fingerprint || !/^[1-9]\d{0,14}$/.test(operation.lot)) throw nfeError("certificate-holder-mismatch");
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
        const req = https.request({ hostname, servername: hostname, protocol: "https:", port: 443, path: service.path,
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
            resolve(parseNfeReply(Buffer.concat(chunks), operation.kind));
          })().catch(() => reject(failure()));
        });
        req.on("error", () => reject(failure()));
        req.end(body);
      });
    } finally { agent.destroy(); }
  } };
}

export function nfeProtocolOutcome(reply: NfeReply, key: string) {
  if (!reply.protocolXml) return undefined;
  const doc = openNfeXml(Buffer.from(reply.protocolXml));
  try {
    const base = "/n:protNFe/n:infProt";
    if (doc.find(base, nfeNs).length !== 1 || xmlValue(doc, base + "/n:tpAmb") !== "2" || xmlValue(doc, base + "/n:chNFe") !== key) throw nfeError("invalid-nfe-protocol");
    const code = xmlValue(doc, base + "/n:cStat"), reason = xmlValue(doc, base + "/n:xMotivo");
    if (!/^\d{3}$/.test(code) || !reason.trim() || reason.length > 255) throw nfeError("invalid-nfe-protocol");
    return { code, reason, authorized: ["100", "150"].includes(code) };
  } finally { doc.dispose(); }
}
