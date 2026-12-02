import assert from "node:assert/strict";
import { test } from "node:test";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { loadHomologationCredential } from "../src/fiscal/certificate.ts";
import { nfeFixture, nfeInput, nfeParty, fixtureNfeProtocol } from "./nfe-fixture.ts";
import { authorizedNfe, nfeCheckDigit, signNfe, validateSignedNfe } from "../src/fiscal/nfe-xml.ts";
import { createNfeDraft, nfeDraftInput, nfeItemAmount } from "../src/fiscal/nfe-draft.ts";
import { processNfeHomologation } from "../src/fiscal/nfe-homologation.ts";
import { nfeHomologationTransport, nfeTransport, parseNfeReply, type NfeTransport } from "../src/fiscal/nfe-transport.ts";
import { danfeHomologationPdf, readNfePrint } from "../src/fiscal/nfe-print.ts";

const fixture = nfeFixture();
const { signed, key } = fixture;
const notFound = { code: "217", reason: "NF-e não consta na base de dados da SEFAZ" };
const accepted = { code: "104", reason: "Lote processado", protocolXml: fixtureNfeProtocol(signed.key, signed.digest) };
const transport = (request: NfeTransport["request"]): NfeTransport => ({ identity: { cnpj: key.cnpj, fingerprint: key.fingerprint }, request });

test("São Paulo NF-e signs and validates both environments, pins SEFAZ-SP paths and refuses SC documents before network access", async t => {
  const sp = { ...nfeParty, state: "SP", cityIbgeCode: "3550308", cityName: "São Paulo", zipCode: "01001000", stateRegistration: "110042490114" };
  let environment: "HOMOLOGATION" | "PRODUCTION" = "HOMOLOGATION", current: ReturnType<typeof signNfe>, calls = 0;
  t.mock.method(https, "request", (options, callback) => {
    calls++; assert.equal(options.hostname, environment === "PRODUCTION" ? "nfe.fazenda.sp.gov.br" : "homologacao.nfe.fazenda.sp.gov.br");
    assert.equal(options.path, "/ws/nfeautorizacao4.asmx"); assert.equal(options.rejectUnauthorized, true);
    const req = new EventEmitter(); Object.assign(req, { end(body: string) {
      const tpAmb = environment === "PRODUCTION" ? "1" : "2";
      assert.match(body, /<cUF>35<\/cUF>/); assert.match(body, new RegExp(`<tpAmb>${tpAmb}</tpAmb>`));
      const result = `<retEnviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>${tpAmb}</tpAmb><verAplic>SP-fixture</verAplic><cStat>104</cStat><xMotivo>Lote processado</xMotivo><cUF>35</cUF><dhRecbto>2026-11-30T10:00:01-03:00</dhRecbto>${fixtureNfeProtocol(current.key, current.digest).replace("<tpAmb>2", `<tpAmb>${tpAmb}`)}</retEnviNFe>`;
      const res = Readable.from([Buffer.from(`<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4">${result}</nfeResultMsg></s:Body></s:Envelope>`)]);
      Object.assign(res, { statusCode: 200, headers: { "content-type": "application/soap+xml" } }); callback(res);
    } }); return req;
  });
  for (const env of ["HOMOLOGATION", "PRODUCTION"] as const) {
    environment = env;
    current = signNfe(createNfeDraft(nfeInput, sp, sp, 10, "2026-11-30T10:00:00-03:00", "12345678", env, "15").xml, key, env);
    assert.ok(current.key.startsWith("35")); assert.equal(validateSignedNfe(current.xml, env).state, "SP");
    const client = nfeTransport(loadHomologationCredential(fixture.issued.pfx, fixture.issued.password), env, "SP");
    const reply = await client.request({ kind: "authorize", xml: current.xml, lot: "10" });
    assert.equal(readNfePrint(authorizedNfe(current.xml, reply.protocolXml!, env).xml, env).issuer.uf, "SP");
  }
  const before = calls;
  const spClient = nfeTransport(loadHomologationCredential(fixture.issued.pfx, fixture.issued.password), "HOMOLOGATION", "SP");
  await assert.rejects(spClient.request({ kind: "authorize", xml: signed.xml, lot: "1" }), { code: "certificate-holder-mismatch" });
  await assert.rejects(spClient.request({ kind: "lookup", key: signed.key }), { code: "certificate-holder-mismatch" });
  assert.equal(calls, before);
});

test("production NF-e explicitly binds real recipient, payment, signature, protocol and DANFE to tpAmb 1", async () => {
  const draft = createNfeDraft(nfeInput, nfeParty, { ...nfeParty, name: "DESTINATARIO FICTICIO DO TESTE LOCAL", document: "11111111000191" }, 1,
    "2026-11-30T10:00:00-03:00", "12345678", "PRODUCTION", "15");
  const prod = signNfe(draft.xml, key, "PRODUCTION");
  assert.throws(() => validateSignedNfe(prod.xml), { code: "nfe-homologation-only" });
  assert.throws(() => validateSignedNfe(signed.xml, "PRODUCTION"), { code: "nfe-production-only" });
  const protocol = fixtureNfeProtocol(prod.key, prod.digest).replace("<tpAmb>2", "<tpAmb>1");
  const result = authorizedNfe(prod.xml, protocol, "PRODUCTION");
  assert.throws(() => authorizedNfe(prod.xml, fixtureNfeProtocol(prod.key, prod.digest), "PRODUCTION"), { code: "invalid-nfe-protocol" });
  assert.equal(readNfePrint(result.xml, "PRODUCTION").recipient.name, "DESTINATARIO FICTICIO DO TESTE LOCAL");
  assert.match(draft.xml.toString(), /<tPag>15<\/tPag><vPag>10.00/);
  assert.doesNotMatch(draft.xml.toString(), /TESTE DE INTEGRACAO/);
  assert.equal((await danfeHomologationPdf(draft.xml, false, "PRODUCTION")).subarray(0, 5).toString(), "%PDF-");
  assert.equal((await danfeHomologationPdf(result.xml, false, "PRODUCTION")).subarray(0, 5).toString(), "%PDF-");
  const forged = Buffer.from(result.xml.toString().replace(prod.digest, "AAAAAAAAAAAAAAAAAAAAAAAAAAA="));
  await assert.rejects(danfeHomologationPdf(forged, false, "PRODUCTION"));
  assert.throws(() => createNfeDraft(nfeInput, nfeParty, nfeParty, 1, "2026-11-30T10:00:00-03:00", "12345678", "PRODUCTION"), { code: "nfe-payment-required" });
});

test("production transport pins official SVRS endpoints and cannot authorize a homologation XML", async t => {
  const draft = createNfeDraft(nfeInput, nfeParty, nfeParty, 1, "2026-11-30T10:00:00-03:00", "12345678", "PRODUCTION", "90");
  const prod = signNfe(draft.xml, key, "PRODUCTION"); let calls = 0;
  t.mock.method(https, "request", (options, callback) => {
    calls++; assert.equal(options.hostname, "nfe.svrs.rs.gov.br"); assert.equal(options.servername, options.hostname); assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.path, "/ws/NfeAutorizacao/NFeAutorizacao4.asmx");
    const req = new EventEmitter(); Object.assign(req, { end(body: string) {
      assert.match(body, /<tpAmb>1<\/tpAmb>/); assert.doesNotMatch(body, /<tpAmb>2/);
      const response = `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4"><retEnviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>1</tpAmb><verAplic>SVRS-fixture</verAplic><cStat>104</cStat><xMotivo>Lote processado</xMotivo><cUF>42</cUF><dhRecbto>2026-11-30T10:00:01-03:00</dhRecbto>${fixtureNfeProtocol(prod.key, prod.digest).replace("<tpAmb>2", "<tpAmb>1")}</retEnviNFe></nfeResultMsg></s:Body></s:Envelope>`;
      const res = Readable.from([Buffer.from(response)]); Object.assign(res, { statusCode: 200, headers: { "content-type": "application/soap+xml" } }); callback(res);
    } }); return req;
  });
  const client = nfeTransport(loadHomologationCredential(fixture.issued.pfx, fixture.issued.password), "PRODUCTION");
  await assert.rejects(client.request({ kind: "authorize", xml: signed.xml, lot: "1" }), { code: "nfe-production-only" });
  assert.equal(calls, 0);
  const reply = await client.request({ kind: "authorize", xml: prod.xml, lot: "1" });
  assert.equal(authorizedNfe(prod.xml, reply.protocolXml!, "PRODUCTION").protocol, "142260000000001"); assert.equal(calls, 1);
});

test("NF-e 55 binds key, amount, A1 signature and latest official XSD to SC homologation", () => {
  const info = validateSignedNfe(signed.xml);
  assert.equal(info.key, signed.key);
  assert.equal(info.fingerprint, key.fingerprint);
  assert.equal(nfeCheckDigit(signed.key.slice(0, 43)), signed.key[43]);
  assert.equal(nfeItemAmount("0.3333", "10.00"), 333n);
  assert.equal(nfeItemAmount("1.005", "1.00"), 101n);
  const data = readNfePrint(signed.xml);
  assert.equal(data.total.vNF, "10.00");
  assert.equal(data.issuer.city, "Balneário Piçarras");
  assert.match(data.issuer.address, /Sala de teste/);
  assert.match(data.recipient.name, /SEM VALOR FISCAL/);
  const proc = authorizedNfe(signed.xml, accepted.protocolXml);
  assert.equal(proc.protocol, "142260000000001");
  assert.equal(readNfePrint(proc.xml).protocol, proc.protocol);
});

test("NF-e rejects production, other models, tampering, invalid XSD, and foreign protocols", () => {
  const edit = (before: string, after: string) => Buffer.from(signed.xml.toString().replace(before, after));
  assert.throws(() => validateSignedNfe(edit("<tpAmb>2", "<tpAmb>1")), { code: "nfe-homologation-only" });
  assert.throws(() => validateSignedNfe(edit("<mod>55", "<mod>65")), { code: "nfe-homologation-only" });
  assert.throws(() => validateSignedNfe(edit("Produto fictício", "Alterado")), { code: "invalid-nfe-signature" });
  assert.throws(() => validateSignedNfe(edit("<NCM>85044090</NCM>", "")), { code: "nfe-invalid-schema" });
  assert.throws(() => validateSignedNfe(Buffer.from('<!DOCTYPE NFe SYSTEM "file:///secret">' + signed.xml)), { code: "invalid-nfe-xml" });
  assert.throws(() => authorizedNfe(signed.xml, accepted.protocolXml.replace(signed.digest, "AAAAAAAAAAAAAAAAAAAAAAAAAAA=")), { code: "invalid-nfe-protocol" });
  assert.throws(() => authorizedNfe(signed.xml, accepted.protocolXml.replace("<tpAmb>2", "<tpAmb>1")), { code: "invalid-nfe-protocol" });
  assert.throws(() => createNfeDraft(nfeInput, { ...nfeParty, taxRegime: "LUCRO_REAL" }, nfeParty, 1), { code: "nfe-advanced-xml-required" });
  assert.equal(nfeDraftInput.safeParse({ ...nfeInput, environment: "PRODUCTION" }).success, false);
});

test("NF-e reserves once before POST and subsequent attempts reconcile without resending", async () => {
  let reserved = false, authorizations = 0, lookups = 0;
  const remote = transport(async (op) => {
    if (op.kind === "lookup") { lookups++; return notFound; }
    assert.equal(reserved, true); authorizations++; return accepted;
  });
  const claim = async () => { if (reserved) return false; reserved = true; return true; };
  const first = await processNfeHomologation(signed.xml, remote, claim, true);
  assert.equal(first.state, "AUTHORIZED");
  const second = await processNfeHomologation(signed.xml, remote, claim, true);
  assert.equal(second.state, "INDETERMINATE");
  assert.equal(authorizations, 1); assert.equal(lookups, 2);
});

test("ambiguous NF-e sends stay reserved and recover the matching protocol by lookup only", async () => {
  let reserved = false, sent = 0;
  const remote = transport(async (op) => {
    if (op.kind === "lookup") return sent ? { ...accepted, code: "100" } : notFound;
    sent++; throw new Error("Timeout after server may have authorized");
  });
  const first = await processNfeHomologation(signed.xml, remote, async () => { reserved = true; return true; }, true);
  assert.equal(reserved, true); assert.equal(first.state, "INDETERMINATE");
  const recovered = await processNfeHomologation(signed.xml, remote, async () => { throw new Error("No claim during reconcile"); }, false);
  assert.equal(recovered.state, "AUTHORIZED"); assert.equal(sent, 1);
  await assert.rejects(processNfeHomologation(signed.xml, { ...remote, identity: { ...remote.identity, cnpj: "11111111000191" } }, async () => true, true), { code: "certificate-holder-mismatch" });
});

test("NF-e reconciliation on an unused key never sends; the DANFE PDF remains clearly a test", async () => {
  let sends = 0;
  const result = await processNfeHomologation(signed.xml, transport(async (op) => { if (op.kind === "authorize") sends++; return notFound; }), async () => true, false);
  assert.equal(result.state, "INDETERMINATE"); assert.equal(sends, 0);
  const preview = await danfeHomologationPdf(fixture.draft.xml);
  assert.equal(preview.subarray(0, 5).toString(), "%PDF-");
  assert.ok(preview.length > 3000);
  const pdf = await danfeHomologationPdf(authorizedNfe(signed.xml, accepted.protocolXml).xml);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
});

test("NF-e SOAP uses only fixed SC homologation services, mTLS and synchronous batches", async (t) => {
  const namespaces = "http://www.portalfiscal.inf.br/nfe/wsdl/";
  const soap = (ws: string, body: string) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><nfeResultMsg xmlns="${namespaces}${ws}">${body}</nfeResultMsg></s:Body></s:Envelope>`;
  const protocol = accepted.protocolXml.replace(' xmlns="http://www.portalfiscal.inf.br/nfe"', "");
  const response = soap("NFeAutorizacao4", `<retEnviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><verAplic>SVRS-fixture</verAplic><cStat>104</cStat><xMotivo>Lote processado</xMotivo><cUF>42</cUF><dhRecbto>2026-11-30T10:00:01-03:00</dhRecbto>${protocol}</retEnviNFe>`);
  const parsed = parseNfeReply(Buffer.from(response), "authorize");
  assert.equal(authorizedNfe(signed.xml, parsed.protocolXml!).protocol, "142260000000001");
  const paths: string[] = [];
  t.mock.method(https, "request", (options, callback) => {
    assert.equal(options.hostname, "nfe-homologacao.svrs.rs.gov.br");
    assert.equal(options.servername, options.hostname); assert.equal(options.rejectUnauthorized, true);
    paths.push(options.path);
    const req = new EventEmitter();
    Object.assign(req, { end(body: string) {
      assert.match(body, /<tpAmb>2<\/tpAmb>/);
      const sending = options.path.includes("Autorizacao");
      if (sending) { assert.match(body, /<indSinc>1<\/indSinc>/); assert.match(options.headers["Content-Type"], /nfeAutorizacaoLote/); }
      else { assert.match(body, new RegExp(`<chNFe>${signed.key}</chNFe>`)); assert.doesNotMatch(body, /<enviNFe/); }
      const res = Readable.from([Buffer.from(sending ? response : soap("NFeConsultaProtocolo4", `<retConsSitNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><cStat>217</cStat><xMotivo>Não consta na base</xMotivo></retConsSitNFe>`))]);
      Object.assign(res, { statusCode: 200, headers: { "content-type": "application/soap+xml; charset=utf-8" } }); callback(res);
    } }); return req;
  });
  const client = nfeHomologationTransport(loadHomologationCredential(fixture.issued.pfx, fixture.issued.password));
  assert.equal((await client.request({ kind: "lookup", key: signed.key })).code, "217");
  assert.equal((await client.request({ kind: "authorize", xml: signed.xml, lot: "1" })).code, "104");
  assert.deepEqual(paths, ["/ws/NfeConsulta/NfeConsulta4.asmx", "/ws/NfeAutorizacao/NFeAutorizacao4.asmx"]);
  await assert.rejects(client.request({ kind: "authorize", xml: Buffer.from(signed.xml.toString().replace("<tpAmb>2", "<tpAmb>1")), lot: "1" }), { code: "nfe-homologation-only" });
  assert.throws(() => parseNfeReply(Buffer.from(response.replace("<tpAmb>2", "<tpAmb>1")), "authorize"), { code: "invalid-nfe-response" });
});

test("DANFE uses the effective RTC rates from XML and preserves decimal precision", async () => {
  const rtc = `<IBSCBS><CST>200</CST><cClassTrib>200001</cClassTrib><gIBSCBS><vBC>10.00</vBC><gIBSUF><pIBSUF>0.1000</pIBSUF><gRed><pRedAliq>50.0000</pRedAliq><pAliqEfet>0.0500</pAliqEfet></gRed><vIBSUF>0.01</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0.0000</pIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>0.01</vIBS><gCBS><pCBS>0.9000</pCBS><vCBS>0.09</vCBS></gCBS></gIBSCBS></IBSCBS>`;
  const xml = Buffer.from(fixture.draft.xml.toString().replace("</imposto>", rtc + "</imposto>").replace("<vUnCom>5.00", "<vUnCom>5.0012345678"));
  const print = readNfePrint(xml);
  assert.equal(print.items[0].reform.ufRate, "0.0500");
  assert.equal(print.items[0].reform.cbsRate, "0.9000");
  assert.equal(print.items[0].unitPrice, "5.0012345678");
  const pdf = await danfeHomologationPdf(xml);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
});
