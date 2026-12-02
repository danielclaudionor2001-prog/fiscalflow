import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { loadHomologationCredential } from "../src/fiscal/certificate.ts";
import { nfeHomologationTransport, parseNfeReply } from "../src/fiscal/nfe-transport.ts";
import { createNfeAction, nfeActionInfo, nfeActionInput, nfeActionResult, processNfeAction, signNfeAction, validateSignedNfeAction, type NfeActionKind } from "../src/fiscal/nfe-actions.ts";
import { nfeReadiness } from "../src/fiscal/nfe-readiness.ts";
import { nfeFixture, nfeParty } from "./nfe-fixture.ts";
import { fixtureActionReply } from "./nfe-actions-fixture.ts";
import { createNfeDraft } from "../src/fiscal/nfe-draft.ts";
import { nfeInput } from "./nfe-fixture.ts";
import { nfeTransport } from "../src/fiscal/nfe-transport.ts";
const fixture = nfeFixture(), now = new Date("2026-12-01T13:00:00Z");
const input = (kind: NfeActionKind) => nfeActionInput.parse({ kind, idempotencyKey: randomUUID(), explanation: "Teste local de evento de homologacao", ...(kind === "VOID" ? { year: 2026, series: 2, first: 10, last: 12 } : { documentId: "local", ...(kind === "CCE" && { confirmLegalLimits: true }) }) });
const create = (kind: NfeActionKind) => signNfeAction(createNfeAction(input(kind), fixture.key.cnpj, { accessKey: fixture.signed.key, protocol: "142260000000001" }, kind === "VOID" ? 0 : 1, now), kind, fixture.key);

test("São Paulo cancellation, CC-e and voiding bind UF 35 and use only SEFAZ-SP event services", async t => {
  const sp = { ...nfeParty, state: "SP", cityIbgeCode: "3550308", cityName: "São Paulo", zipCode: "01001000" };
  const note = createNfeDraft(nfeInput, sp, sp, 1, "2026-12-01T10:00:00-03:00", "12345678");
  const credential = loadHomologationCredential(fixture.issued.pfx, fixture.issued.password);
  let current: Buffer, currentKind: NfeActionKind = "CANCEL", environment: "HOMOLOGATION" | "PRODUCTION" = "HOMOLOGATION";
  t.mock.method(https, "request", (options, callback) => {
    assert.equal(options.hostname, environment === "HOMOLOGATION" ? "homologacao.nfe.fazenda.sp.gov.br" : "nfe.fazenda.sp.gov.br");
    assert.equal(options.path, currentKind === "VOID" ? "/ws/nfeinutilizacao4.asmx" : "/ws/nferecepcaoevento4.asmx");
    const req = new EventEmitter(); Object.assign(req, { end(body: string) {
      assert.match(body, /<(?:cUF|cOrgao)>35<\//);
      const tpAmb = environment === "PRODUCTION" ? "1" : "2", ws = currentKind === "VOID" ? "NFeInutilizacao4" : "NFeRecepcaoEvento4";
      const result = fixtureActionReply(current, currentKind).replaceAll("<tpAmb>2", `<tpAmb>${tpAmb}`).replaceAll("<cOrgao>42", "<cOrgao>35").replaceAll("<cUF>42", "<cUF>35");
      const payload = currentKind === "VOID" ? result : `<retEnvEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>1</idLote><tpAmb>${tpAmb}</tpAmb><verAplic>SP-fixture</verAplic><cOrgao>35</cOrgao><cStat>128</cStat><xMotivo>Lote processado</xMotivo>${result}</retEnvEvento>`;
      const res = Readable.from([Buffer.from(`<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/${ws}">${payload}</nfeResultMsg></s:Body></s:Envelope>`)]);
      Object.assign(res, { statusCode: 200, headers: { "content-type": "application/soap+xml" } }); callback(res);
    } }); return req;
  });
  for (const env of ["HOMOLOGATION", "PRODUCTION"] as const) for (const kind of ["CANCEL", "CCE", "VOID"] as const) {
    environment = env; currentKind = kind;
    const signed = signNfeAction(createNfeAction(input(kind), fixture.key.cnpj, { accessKey: note.key, protocol: "135260000000001" }, kind === "VOID" ? 0 : 1, now, env, "SP"), kind, fixture.key, env);
    current = signed.xml; assert.equal(validateSignedNfeAction(current, kind, env).state, "SP");
    const reply = await nfeTransport(credential, env, "SP").request({ kind: kind === "VOID" ? "void" : "event", actionKind: kind, xml: current });
    assert.equal(nfeActionResult(current, kind, reply.actionXml!, env).state, "REGISTERED");
  }
});

test("production cancellation, CC-e and voiding preserve their environment through signature and official processed-event XSD", () => {
  for (const kind of ["CANCEL", "CCE", "VOID"] as const) {
    const unsigned = createNfeAction(input(kind), fixture.key.cnpj, { accessKey: fixture.signed.key, protocol: "142260000000001" }, kind === "VOID" ? 0 : 1, now, "PRODUCTION");
    const signed = signNfeAction(unsigned, kind, fixture.key, "PRODUCTION");
    assert.equal(validateSignedNfeAction(signed.xml, kind, "PRODUCTION").cnpj, fixture.key.cnpj);
    assert.throws(() => validateSignedNfeAction(signed.xml, kind), { code: "nfe-homologation-only" });
    const reply = fixtureActionReply(signed.xml, kind).replace("<tpAmb>2", "<tpAmb>1");
    assert.equal(nfeActionResult(signed.xml, kind, reply, "PRODUCTION").state, "REGISTERED");
    assert.throws(() => nfeActionResult(signed.xml, kind, fixtureActionReply(signed.xml, kind), "PRODUCTION"), { code: "invalid-nfe-action-response" });
  }
});
test("SC homologation action signatures and official schemas bind cancellation, CC-e and voiding to their issuer", () => {
  for (const kind of ["CANCEL", "CCE", "VOID"] as const) {
    const signed = create(kind), info = validateSignedNfeAction(signed.xml, kind);
    assert.equal(info.cnpj, fixture.key.cnpj); assert.equal(info.fingerprint, fixture.key.fingerprint);
    const result = nfeActionResult(signed.xml, kind, fixtureActionReply(signed.xml, kind));
    assert.equal(result.state, "REGISTERED"); assert.equal(result.protocol, "142260000000002");
    assert.throws(() => validateSignedNfeAction(Buffer.from(signed.xml.toString().replace("<tpAmb>2", "<tpAmb>1")), kind));
    assert.throws(() => validateSignedNfeAction(Buffer.from(signed.xml.toString().replace("Teste local de evento", "Conteudo adulterado")), kind));
    assert.throws(() => nfeActionResult(signed.xml, kind, fixtureActionReply(signed.xml, kind).replace("<tpAmb>2", "<tpAmb>1")));
    assert.throws(() => nfeActionResult(signed.xml, kind, fixtureActionReply(signed.xml, kind).replace(kind === "VOID" ? "<nNFFin>12" : "<nSeqEvento>1", kind === "VOID" ? "<nNFFin>13" : "<nSeqEvento>2")));
  }
});
test("NF-e actions reject unsafe inputs and cannot select a production environment", () => {
  assert.equal(nfeActionInput.safeParse({ ...input("CANCEL"), environment: "PRODUCTION" }).success, false);
  assert.equal(nfeActionInput.safeParse({ ...input("CCE"), confirmLegalLimits: false }).success, false);
  assert.throws(() => createNfeAction({ ...input("VOID"), kind: "VOID", year: 2026, series: 1, first: 10, last: 9 }, fixture.key.cnpj, undefined, 0, now));
  assert.throws(() => createNfeAction(input("CANCEL"), "11111111000191", { accessKey: fixture.signed.key, protocol: "142260000000001" }, 1, now));
  assert.throws(() => createNfeAction(input("CCE"), fixture.key.cnpj, { accessKey: fixture.signed.key, protocol: "142260000000001" }, 21, now));
  assert.throws(() => nfeActionInfo(Buffer.from('<!DOCTYPE x SYSTEM "file:///secret"><evento/>'), "CCE"));
});
test("NF-e action ambiguity preserves one durable attempt and recovers only a matching event without resending", async () => {
  const signed = create("CCE"); let claimed = false, sends = 0, visible = false;
  const processed = nfeActionResult(signed.xml, "CCE", fixtureActionReply(signed.xml, "CCE"));
  const remote = { identity: { cnpj: fixture.key.cnpj, fingerprint: fixture.key.fingerprint }, async request(op: import("../src/fiscal/nfe-transport.ts").NfeOperation) {
    if (op.kind === "lookup") return { code: "100", reason: "Autorizada", ...(visible && { events: [processed.processedXml!] }) };
    sends++; throw new Error("Timeout after receipt");
  } };
  const claim = async () => { if (claimed) return false; claimed = true; return true; };
  assert.equal((await processNfeAction(signed.xml, "CCE", remote, claim, true)).state, "INDETERMINATE");
  assert.equal((await processNfeAction(signed.xml, "CCE", remote, claim, true)).state, "INDETERMINATE");
  visible = true;
  assert.equal((await processNfeAction(signed.xml, "CCE", remote, async () => { throw Error("No re-claim"); }, false)).state, "REGISTERED");
  assert.equal(sends, 1);
  remote.request = async () => ({ code: "100", reason: "Teste", events: [processed.processedXml!.replace("Teste local de evento", "Outro texto do evento")] });
  await assert.rejects(processNfeAction(signed.xml, "CCE", remote, claim, false));
});
test("NF-e voiding has no automatic retry or fabricated recovery protocol", async () => {
  const signed = create("VOID"); let sends = 0, claimed = false;
  const remote = { identity: { cnpj: fixture.key.cnpj, fingerprint: fixture.key.fingerprint }, async request() { sends++; throw Error("Timeout"); } };
  const claim = async () => { if (claimed) return false; claimed = true; return true; };
  assert.equal((await processNfeAction(signed.xml, "VOID", remote, claim, true)).state, "INDETERMINATE");
  const checked = await processNfeAction(signed.xml, "VOID", remote, claim, false); assert.equal(checked.state, "INDETERMINATE"); assert.equal(checked.protocol, undefined); assert.equal(sends, 1);
});
test("NF-e reconciliation accepts a matching event returned inside a namespaced SOAP lookup", async () => {
  const signed = create("CCE"), registered = nfeActionResult(signed.xml, "CCE", fixtureActionReply(signed.xml, "CCE"));
  const reply = parseNfeReply(Buffer.from(`<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4"><retConsSitNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><cStat>100</cStat><xMotivo>Autorizada</xMotivo>${registered.processedXml}</retConsSitNFe></nfeResultMsg></s:Body></s:Envelope>`), "lookup");
  const result = await processNfeAction(signed.xml, "CCE", { identity: fixture.key, request: async () => reply }, async () => { throw Error("No claim during lookup"); }, false);
  assert.equal(result.state, "REGISTERED");
});
test("NF-e readiness separates local A1 prerequisites from unverified accreditation and PAF status", () => {
  const company = { ...nfeParty, cnpj: nfeParty.document }, cert = { validFrom: new Date("2026-01-01"), validUntil: new Date("2027-01-01") };
  const ready = nfeReadiness(company, cert, true, now); assert.equal(ready.localReady, true); assert.equal(ready.productionEnabled, false); assert.equal(ready.accreditation, "NOT_VERIFIED"); assert.equal(ready.pafNfce, "NOT_VERIFIED");
  assert.equal(nfeReadiness(company, { ...cert, validUntil: now }, true, now).localReady, false);
  assert.equal(nfeReadiness({ ...company, state: "SP", street: null, taxRegime: "LUCRO_REAL" }, null, false, now).formSupported, false);
  assert.equal(nfeReadiness(company, cert, true, new Date("2027-01-01T02:59:59Z")).formSupported, true);
  assert.equal(nfeReadiness(company, cert, true, new Date("2027-01-01T03:00:00Z")).formSupported, false);
});

test("NF-e action SOAP pins only official SC homologation event and void services, validates responses and never follows redirects", async (t) => {
  const credential = loadHomologationCredential(fixture.issued.pfx, fixture.issued.password, { cnpj: fixture.key.cnpj, roots: [fixture.authority.root], intermediates: [] });
  const remote = nfeHomologationTransport(credential), paths: string[] = [];
  let current = create("CANCEL"), currentKind: NfeActionKind = "CANCEL", redirect = false;
  const soap = (kind: NfeActionKind) => { const ws = kind === "VOID" ? "NFeInutilizacao4" : "NFeRecepcaoEvento4";
    const result = fixtureActionReply(current.xml, kind), payload = kind === "VOID" ? result : `<retEnvEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>1</idLote><tpAmb>2</tpAmb><verAplic>SVRS-fixture</verAplic><cOrgao>42</cOrgao><cStat>128</cStat><xMotivo>Lote processado</xMotivo>${result}</retEnvEvento>`;
    return `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/${ws}">${payload}</nfeResultMsg></s:Body></s:Envelope>`; };
  t.mock.method(https, "request", (options, callback) => {
    assert.equal(options.hostname, "nfe-homologacao.svrs.rs.gov.br"); assert.equal(options.rejectUnauthorized, true); paths.push(options.path);
    const req = new EventEmitter(); Object.assign(req, { end(body: string) {
      assert.match(body, /<tpAmb>2<\/tpAmb>/); assert.doesNotMatch(body, /<tpAmb>1<\/tpAmb>/);
      assert.match(options.headers["Content-Type"], currentKind === "VOID" ? /nfeInutilizacaoNF/ : /nfeRecepcaoEvento/);
      const res = Readable.from([Buffer.from(soap(currentKind))]); Object.assign(res, { statusCode: redirect ? 302 : 200, headers: { "content-type": "application/soap+xml", location: "https://example.test/" } }); callback(res);
    } }); return req;
  });
  {
    for (const kind of ["CANCEL", "CCE", "VOID"] as const) {
      currentKind = kind; current = create(kind);
      const reply = await remote.request({ kind: kind === "VOID" ? "void" : "event", actionKind: kind, xml: current.xml });
      assert.equal(nfeActionResult(current.xml, kind, reply.actionXml!).state, "REGISTERED");
      assert.throws(() => parseNfeReply(Buffer.from(soap(kind).replaceAll("<tpAmb>2", "<tpAmb>1")), kind === "VOID" ? "void" : "event"));
    }
    assert.deepEqual(paths, ["/ws/recepcaoevento/recepcaoevento4.asmx", "/ws/recepcaoevento/recepcaoevento4.asmx", "/ws/nfeinutilizacao/nfeinutilizacao4.asmx"]);
    redirect = true;
    await assert.rejects(remote.request({ kind: "void", actionKind: "VOID", xml: current.xml })); assert.equal(paths.length, 4);
  }
});
