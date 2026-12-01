import { nfeNs, openNfeXml, xmlValue } from "../src/fiscal/nfe-xml.ts";
import type { NfeActionKind } from "../src/fiscal/nfe-actions.ts";
export function fixtureActionReply(xml: Buffer, kind: NfeActionKind, code = kind === "VOID" ? "102" : "135") {
  const doc = openNfeXml(xml);
  try {
    const v = (field: string) => xmlValue(doc, `/*/*/n:${field}`);
    if (kind === "VOID") return `<retInutNFe xmlns="${nfeNs.n}" versao="4.00"><infInut><tpAmb>2</tpAmb><verAplic>SVRS-fixture</verAplic><cStat>${code}</cStat><xMotivo>Fixture local de homologacao</xMotivo><cUF>42</cUF>` +
      ["ano", "CNPJ", "mod", "serie", "nNFIni", "nNFFin"].map((field) => `<${field}>${v(field)}</${field}>`).join("") + `<dhRecbto>2026-12-01T10:00:00-03:00</dhRecbto><nProt>142260000000002</nProt></infInut></retInutNFe>`;
    return `<retEvento xmlns="${nfeNs.n}" versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>SVRS-fixture</verAplic><cOrgao>42</cOrgao><cStat>${code}</cStat><xMotivo>Fixture local de homologacao</xMotivo><chNFe>${v("chNFe")}</chNFe><tpEvento>${v("tpEvento")}</tpEvento><xEvento>${kind === "CANCEL" ? "Cancelamento" : "Carta de Correcao"}</xEvento><nSeqEvento>${v("nSeqEvento")}</nSeqEvento><dhRegEvento>2026-12-01T10:00:00-03:00</dhRegEvento><nProt>142260000000002</nProt></infEvento></retEvento>`;
  } finally { doc.dispose(); }
}
