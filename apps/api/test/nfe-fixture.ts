import { loadTrustedA1 } from "../src/fiscal/certificate.ts";
import { createNfeDraft, type NfeDraftInput, type NfeParty } from "../src/fiscal/nfe-draft.ts";
import { signNfe } from "../src/fiscal/nfe-xml.ts";
import { testAuthority } from "./a1-fixture.ts";

export const nfeParty: NfeParty & { taxRegime: string } = { document: "00000000000000", name: "EMPRESA FICTICIA - TESTE LOCAL",
  stateRegistration: "250000000", cityIbgeCode: "4212809", state: "SC", cityName: "Balneário Piçarras", street: "Rua de testes",
  addressNumber: "100", addressComplement: "Sala de teste", neighborhood: "Centro", zipCode: "88380000", taxRegime: "SIMPLES_NACIONAL" };
export const nfeInput: NfeDraftInput = { idempotencyKey: "00000000-0000-4000-8000-000000000001", customerId: "fixture", series: 1,
  nature: "VENDA - TESTE SEM VALOR FISCAL", finalConsumer: true, presence: "1", recipientIeIndicator: "9", taxesReviewed: true,
  items: [{ code: "DEMO-01", description: "Produto fictício para teste local", ncm: "85044090", cfop: "5102", unit: "UN", quantity: "2", unitPrice: "5.00",
    origin: "0", csosn: "102", pisCst: "07", cofinsCst: "07" }] };
export function nfeFixture() {
  const authority = testAuthority(), issued = authority.issue(nfeParty.document);
  const key = loadTrustedA1(issued.pfx, issued.password, [authority.root], nfeParty.document);
  const draft = createNfeDraft(nfeInput, nfeParty, { ...nfeParty, document: "11111111000191" }, 1, "2026-11-30T10:00:00-03:00", "12345678");
  const signed = signNfe(draft.xml, key);
  return { authority, issued, key, draft, signed };
}
export function fixtureNfeProtocol(key: string, digest: string, status = "100") {
  return `<protNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SVRS-fixture</verAplic>` +
    `<chNFe>${key}</chNFe><dhRecbto>2026-11-30T10:00:01-03:00</dhRecbto><nProt>142260000000001</nProt>` +
    `<digVal>${digest}</digVal><cStat>${status}</cStat><xMotivo>Fixture local sem valor fiscal</xMotivo></infProt></protNFe>`;
}
