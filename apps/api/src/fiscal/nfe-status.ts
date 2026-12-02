import https from "node:https";
import { ParseOption, XmlDocument } from "libxml2-wasm";
import type { HomologationCredential } from "./certificate.ts";
import { FiscalError } from "./errors.ts";

import { nfeStateCodes, type NfeState } from "./nfe-state.ts";

// NFeStatusServico4 only: this module cannot transmit an NF-e or contact production.
export const nfeScStatusEndpoint = "https://nfe-homologacao.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx";
const ws = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4";
const ns = { s: "http://www.w3.org/2003/05/soap-envelope", w: ws, n: "http://www.portalfiscal.inf.br/nfe" };
const maxBytes = 32 * 1024;
export const nfeScStatusRequest = `<?xml version="1.0" encoding="UTF-8"?>` +
  `<s:Envelope xmlns:s="${ns.s}"><s:Body><nfeDadosMsg xmlns="${ws}">` +
  `<consStatServ xmlns="${ns.n}" versao="4.00"><tpAmb>2</tpAmb><cUF>42</cUF><xServ>STATUS</xServ>` +
  `</consStatServ></nfeDadosMsg></s:Body></s:Envelope>`;

export type NfeServiceStatus = {
  environment: "HOMOLOGATION"; state: NfeState; status: string; reason: string;
  available: boolean; checkedAt: string;
};

function invalidResponse() {
  return new FiscalError("invalid-nfe-status-response", "A resposta não confirmou a UF e o ambiente de testes solicitados.");
}

export function parseNfeScStatus(xml: Buffer, state: NfeState = "SC"): NfeServiceStatus {
  let doc: XmlDocument | undefined;
  try {
    if (!xml.length || xml.length > maxBytes) throw invalidResponse();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(xml);
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw invalidResponse();
    doc = XmlDocument.fromString(text, { option: ParseOption.XML_PARSE_NONET | ParseOption.XML_PARSE_NO_XXE });
    const base = "/s:Envelope/s:Body/w:nfeResultMsg/n:retConsStatServ";
    const value = (path: string) => String(doc!.eval(`string(${base}/${path})`, ns));
    const count = (path: string) => Number(doc!.eval(`count(${path})`, ns));
    if (count("/s:Envelope/s:Body") !== 1 || count("/s:Envelope/s:Body/*") !== 1 ||
        count("/s:Envelope/s:Body/w:nfeResultMsg/*") !== 1 || count(base) !== 1 ||
        count("//n:retConsStatServ") !== 1 || value("@versao") !== "4.00") throw invalidResponse();
    for (const field of ["tpAmb", "cUF", "cStat", "xMotivo", "verAplic", "dhRecbto"]) {
      if (count(`${base}/n:${field}`) !== 1 || count(`${base}/n:${field}/*`) !== 0) throw invalidResponse();
    }
    const status = value("n:cStat"), reason = value("n:xMotivo"), checkedAt = value("n:dhRecbto");
    if (value("n:tpAmb") !== "2" || value("n:cUF") !== nfeStateCodes[state] || !/^\d{3}$/.test(status) ||
        !reason.trim() || reason.length > 255 || /[\u0000-\u001f]/.test(reason) ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(checkedAt) ||
        !Number.isFinite(Date.parse(checkedAt))) throw invalidResponse();
    return { environment: "HOMOLOGATION", state, status, reason, available: status === "107", checkedAt };
  } catch {
    throw invalidResponse();
  } finally {
    doc?.dispose();
  }
}

export async function checkNfeScService(credential: HomologationCredential, state: NfeState = "SC"): Promise<NfeServiceStatus> {
  const endpoint = state === "SP" ? "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx" : nfeScStatusEndpoint;
  const body = nfeScStatusRequest.replace("<cUF>42</cUF>", `<cUF>${nfeStateCodes[state]}</cUF>`);
  const failure = () => new FiscalError("nfe-status-unreachable", "Não foi possível consultar a SEFAZ de testes com o A1.");
  const agent = new https.Agent({ secureContext: credential.secureContext, keepAlive: false, maxCachedSessions: 0 });
  try {
    return await new Promise<NfeServiceStatus>((resolve, reject) => {
      const req = https.request(endpoint, {
        method: "POST", agent, rejectUnauthorized: true, signal: AbortSignal.timeout(20_000),
        headers: {
          "Content-Type": `application/soap+xml; charset=utf-8; action="${ws}/nfeStatusServicoNF"`,
          Accept: "application/soap+xml", "Content-Length": Buffer.byteLength(body),
        },
      }, (res) => {
        void (async () => {
          if (res.statusCode !== 200 || !/^(?:application\/soap\+xml|text\/xml)(?:;|$)/i.test(res.headers["content-type"] ?? "")) {
            res.destroy(); throw failure();
          }
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of res) {
            const buffer = Buffer.from(chunk);
            size += buffer.length;
            if (size > maxBytes) { res.destroy(); throw invalidResponse(); }
            chunks.push(buffer);
          }
          resolve(parseNfeScStatus(Buffer.concat(chunks), state));
        })().catch((error) => reject(error instanceof FiscalError ? error : failure()));
      });
      req.on("error", () => reject(failure()));
      req.end(body);
    });
  } finally {
    agent.destroy();
  }
}
