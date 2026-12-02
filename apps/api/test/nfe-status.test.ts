import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import https from "node:https";
import { Readable } from "node:stream";
import { createSecureContext } from "node:tls";
import { test } from "node:test";
import { checkNfeScService, nfeScStatusEndpoint, nfeScStatusRequest, parseNfeScStatus } from "../src/fiscal/nfe-status.ts";

const credential = { cnpj: "00000000000000", fingerprint: "local-fixture", secureContext: createSecureContext() };
const result = (status = "107") => `<retConsStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">` +
  `<tpAmb>2</tpAmb><verAplic>SVRS-test</verAplic><cStat>${status}</cStat><xMotivo>Serviço em teste</xMotivo>` +
  `<cUF>42</cUF><dhRecbto>2026-11-30T12:00:00-03:00</dhRecbto></retConsStatServ>`;
const envelope = (payload = result()) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>` +
  `<nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4">${payload}</nfeResultMsg></s:Body></s:Envelope>`;

test("São Paulo status only contacts SEFAZ-SP homologation and binds the response to UF 35", async t => {
  t.mock.method(https, "request", (url, options, callback) => {
    assert.equal(url, "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx"); assert.equal(options.rejectUnauthorized, true);
    const req = new EventEmitter(); Object.assign(req, { end(body: string) {
      assert.match(body, /<cUF>35<\/cUF>/); assert.match(body, /<tpAmb>2<\/tpAmb>/); assert.doesNotMatch(body, /<enviNFe/);
      const res = Readable.from([Buffer.from(envelope().replace("<cUF>42", "<cUF>35"))]);
      Object.assign(res, { statusCode: 200, headers: { "content-type": "application/soap+xml" } }); callback(res);
    } }); return req;
  });
  assert.equal((await checkNfeScService(credential, "SP")).state, "SP");
  assert.throws(() => parseNfeScStatus(Buffer.from(envelope()), "SP"), { code: "invalid-nfe-status-response" });
});

test("NF-e status distinguishes server availability from rejection in SC homologation", () => {
  const parsed = parseNfeScStatus(Buffer.from(envelope()));
  assert.deepEqual(parsed, { environment: "HOMOLOGATION", state: "SC", status: "107", reason: "Serviço em teste",
    available: true, checkedAt: "2026-11-30T12:00:00-03:00" });
  for (const status of ["108", "109", "252", "289", "280"]) {
    assert.equal(parseNfeScStatus(Buffer.from(envelope(result(status)))).available, false);
  }
});

test("NF-e status rejects production, wrong UF, SOAP faults, duplicate fields and hostile XML", () => {
  const xml = envelope();
  const invalid = [xml.replace("<tpAmb>2", "<tpAmb>1"), xml.replace("<cUF>42", "<cUF>35"),
    xml.replace('versao="4.00"', 'versao="3.10"'), xml.replace("</tpAmb>", "</tpAmb><tpAmb>2</tpAmb>"),
    xml.replace("<cStat>107</cStat>", "<cStat><value>107</value></cStat>"), xml.replace("2026-11-30T12:00:00-03:00", "invalid"),
    envelope(result() + result()), xml.replace("</s:Body>", "<s:Fault/></s:Body>"),
    xml.replace("http://www.portalfiscal.inf.br/nfe\"", "https://attacker.invalid/\""),
    `<!DOCTYPE x [<!ENTITY secret SYSTEM "file:///secret">]>${xml}`, "<malformed>", "x".repeat(32769), "",
  ];
  for (const input of invalid) assert.throws(() => parseNfeScStatus(Buffer.from(input)), { code: "invalid-nfe-status-response" });
  assert.throws(() => parseNfeScStatus(Buffer.from([0xff, 0xfe])), { code: "invalid-nfe-status-response" });
});

test("NF-e transport only sends the fixed SC status request to the official homologation host", async (t) => {
  let calls = 0;
  t.mock.method(https, "request", (url, options, callback) => {
    calls++;
    assert.equal(url, nfeScStatusEndpoint);
    assert.match(url, /^https:\/\/nfe-homologacao\.svrs\.rs\.gov\.br\//);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.method, "POST");
    assert.equal(options.agent.options.secureContext, credential.secureContext);
    assert.match(options.headers["Content-Type"], /nfeStatusServicoNF/);
    const req = new EventEmitter();
    Object.assign(req, { end(body: string) {
      assert.equal(body, nfeScStatusRequest);
      assert.match(body, /<tpAmb>2<\/tpAmb><cUF>42<\/cUF><xServ>STATUS<\/xServ>/);
      assert.doesNotMatch(body, /<NFe|<enviNFe|<CNPJ/);
      const res = Readable.from([Buffer.from(envelope())]);
      Object.assign(res, { statusCode: 200, headers: { "content-type": "application/soap+xml; charset=utf-8" } });
      callback(res);
    } });
    return req;
  });
  assert.equal((await checkNfeScService(credential)).available, true);
  assert.equal(calls, 1);
});

test("NF-e transport does not follow redirects or expose network errors", async (t) => {
  t.mock.method(https, "request", (_url, _options, callback) => {
    const req = new EventEmitter();
    Object.assign(req, { end() {
      const res = Readable.from([]);
      Object.assign(res, { statusCode: 302, headers: { location: "https://production.invalid/", "content-type": "text/xml" } });
      callback(res);
    } });
    return req;
  });
  await assert.rejects(checkNfeScService(credential), { code: "nfe-status-unreachable" });
});
