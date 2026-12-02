import { randomInt } from "node:crypto";
import { z } from "zod";
import { nfeCheckDigit, nfeError, nfeNamespace, testRecipientName, xmlEscape } from "./nfe-xml.ts";

import { nfeTpAmb, type NfeEnvironment } from "./nfe-environment.ts";

import { supportedNfeState, nfeStateCodes } from "./nfe-state.ts";

const text = (max: number) => z.string().trim().min(1).max(max).refine((s) => !/[\u0000-\u001f]/.test(s));
const money = z.string().regex(/^(?:0|[1-9]\d{0,9})\.\d{2}$/);
const quantity = z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,4})?$/).refine((s) => Number(s) > 0);
export const nfeDraftInput = z.strictObject({
  idempotencyKey: z.uuid(), customerId: text(128), series: z.number().int().min(0).max(889),
  nature: text(60), finalConsumer: z.boolean(), presence: z.enum(["0", "1", "2", "3", "4", "9"]),
  recipientIeIndicator: z.enum(["1", "2", "9"]), taxesReviewed: z.literal(true),
  items: z.array(z.strictObject({
    code: text(60), description: text(120), ncm: z.string().regex(/^\d{8}$/),
    cfop: z.enum(["5101", "5102"]), unit: text(6), quantity, unitPrice: money.refine((s) => Number(s) > 0),
    origin: z.enum(["0", "1", "2", "3", "4", "5", "6", "7", "8"]),
    csosn: z.enum(["102", "103", "300", "400"]), pisCst: z.enum(["04", "05", "06", "07", "08", "09"]),
    cofinsCst: z.enum(["04", "05", "06", "07", "08", "09"]),
  })).min(1).max(100),
});
export const nfeProductionDraftInput = nfeDraftInput.extend({ number: z.number().int().min(1).max(999999999), payment: z.enum(["01", "15", "16", "17", "18", "90"]) });
export type NfeDraftInput = z.infer<typeof nfeDraftInput>;
export type NfeParty = {
  document: string; name: string; stateRegistration: string | null; cityIbgeCode: string | null; state: string | null;
  cityName: string | null; street: string | null; addressNumber: string | null; addressComplement?: string | null; neighborhood: string | null; zipCode: string | null;
};
export function nfeAddress(party: NfeParty) {
  if (!party.street || !party.addressNumber || !party.neighborhood || !party.cityName || !/^\d{7}$/.test(party.cityIbgeCode ?? "") ||
      !/^[A-Z]{2}$/.test(party.state ?? "") || !/^\d{8}$/.test(party.zipCode?.replace(/\D/g, "") ?? "")) throw nfeError("nfe-address-required");
  return `<xLgr>${xmlEscape(party.street)}</xLgr><nro>${xmlEscape(party.addressNumber)}</nro>` +
    `${party.addressComplement ? `<xCpl>${xmlEscape(party.addressComplement)}</xCpl>` : ""}<xBairro>${xmlEscape(party.neighborhood)}</xBairro><cMun>${party.cityIbgeCode}</cMun><xMun>${xmlEscape(party.cityName)}</xMun>` +
    `<UF>${party.state}</UF><CEP>${party.zipCode!.replace(/\D/g, "")}</CEP><cPais>1058</cPais><xPais>BRASIL</xPais>`;
}
const cents = (s: string) => BigInt(s.replace(".", ""));
const fixed = (n: bigint) => `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
export function nfeItemAmount(quantity: string, price: string) {
  const [whole, fraction = ""] = quantity.split(".");
  return (BigInt(whole + fraction.padEnd(4, "0")) * cents(price) + 5000n) / 10000n;
}

export function createNfeDraft(input: NfeDraftInput, issuer: NfeParty & { taxRegime: string | null }, customer: NfeParty, number: number,
  issuedAt = new Date(Date.now() - 3 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "-03:00"), numericCode = String(randomInt(0, 100_000_000)).padStart(8, "0"), environment: NfeEnvironment = "HOMOLOGATION", payment?: string) {
  if (environment === "PRODUCTION" && !["01", "15", "16", "17", "18", "90"].includes(payment ?? "")) throw nfeError("nfe-payment-required");
  const cnpj = issuer.document.replace(/\D/g, ""), recipient = customer.document.replace(/\D/g, "");
  if (!["MEI", "SIMPLES_NACIONAL"].includes(issuer.taxRegime ?? "") || issuedAt.slice(0, 4) !== "2026") throw nfeError("nfe-advanced-xml-required");
  if (!supportedNfeState(issuer.state, issuer.cityIbgeCode) || customer.state !== issuer.state || !supportedNfeState(customer.state, customer.cityIbgeCode)) throw nfeError("nfe-internal-sc-only");
  const stateCode = nfeStateCodes[issuer.state];
  if (!/^\d{14}$/.test(cnpj) || !/^\d{2,14}$/.test(issuer.stateRegistration?.replace(/\D/g, "") ?? "") ||
      ![11, 14].includes(recipient.length)) throw nfeError("nfe-registration-required");
  if (input.recipientIeIndicator === "1" && !/^\d{2,14}$/.test(customer.stateRegistration?.replace(/\D/g, "") ?? "")) throw nfeError("nfe-recipient-ie-required");
  if (issuer.taxRegime === "MEI" && input.items.some((item) => item.csosn !== "102")) throw nfeError("nfe-mei-csosn-required");
  const prefix = stateCode + issuedAt.slice(2, 4) + issuedAt.slice(5, 7) + cnpj + "55" + String(input.series).padStart(3, "0") + String(number).padStart(9, "0") + "1" + numericCode;
  const key = prefix + nfeCheckDigit(prefix);
  let amount = 0n;
  const items = input.items.map((item, index) => {
    const total = nfeItemAmount(item.quantity, item.unitPrice);
    if (total <= 0n) throw nfeError("nfe-invalid-amount");
    amount += total;
    return `<det nItem="${index + 1}"><prod><cProd>${xmlEscape(item.code)}</cProd><cEAN>SEM GTIN</cEAN>` +
      `<xProd>${xmlEscape(item.description)}</xProd><NCM>${item.ncm}</NCM><CFOP>${item.cfop}</CFOP>` +
      `<uCom>${xmlEscape(item.unit)}</uCom><qCom>${item.quantity}</qCom><vUnCom>${item.unitPrice}</vUnCom><vProd>${fixed(total)}</vProd>` +
      `<cEANTrib>SEM GTIN</cEANTrib><uTrib>${xmlEscape(item.unit)}</uTrib><qTrib>${item.quantity}</qTrib><vUnTrib>${item.unitPrice}</vUnTrib><indTot>1</indTot></prod>` +
      `<imposto><ICMS><ICMSSN102><orig>${item.origin}</orig><CSOSN>${item.csosn}</CSOSN></ICMSSN102></ICMS>` +
      `<PIS><PISNT><CST>${item.pisCst}</CST></PISNT></PIS><COFINS><COFINSNT><CST>${item.cofinsCst}</CST></COFINSNT></COFINS></imposto></det>`;
  }).join("");
  if (amount > 999_999_999_999_99n) throw nfeError("nfe-invalid-amount");
  const total = fixed(amount);
  const xml = `<?xml version="1.0" encoding="UTF-8"?><NFe xmlns="${nfeNamespace}"><infNFe Id="NFe${key}" versao="4.00">` +
    `<ide><cUF>${stateCode}</cUF><cNF>${numericCode}</cNF><natOp>${xmlEscape(input.nature)}</natOp><mod>55</mod><serie>${input.series}</serie><nNF>${number}</nNF>` +
    `<dhEmi>${issuedAt}</dhEmi><tpNF>1</tpNF><idDest>1</idDest><cMunFG>${issuer.cityIbgeCode}</cMunFG><tpImp>1</tpImp><tpEmis>1</tpEmis><cDV>${key[43]}</cDV>` +
    `<tpAmb>${nfeTpAmb(environment)}</tpAmb><finNFe>1</finNFe><indFinal>${input.finalConsumer ? 1 : 0}</indFinal><indPres>${input.presence}</indPres>` +
    `${["2", "3", "4", "9"].includes(input.presence) ? "<indIntermed>0</indIntermed>" : ""}<procEmi>0</procEmi><verProc>FiscalFloow-0.1</verProc></ide>` +
    `<emit><CNPJ>${cnpj}</CNPJ><xNome>${xmlEscape(issuer.name)}</xNome><enderEmit>${nfeAddress(issuer)}</enderEmit><IE>${issuer.stateRegistration!.replace(/\D/g, "")}</IE><CRT>${issuer.taxRegime === "MEI" ? "4" : "1"}</CRT></emit>` +
    `<dest><${recipient.length === 11 ? "CPF" : "CNPJ"}>${recipient}</${recipient.length === 11 ? "CPF" : "CNPJ"}>` +
    `<xNome>${environment === "HOMOLOGATION" ? testRecipientName : xmlEscape(customer.name)}</xNome><enderDest>${nfeAddress(customer)}</enderDest><indIEDest>${input.recipientIeIndicator}</indIEDest>` +
    `${input.recipientIeIndicator === "1" ? `<IE>${customer.stateRegistration!.replace(/\D/g, "")}</IE>` : ""}</dest>` + items +
    `<total><ICMSTot><vBC>0.00</vBC><vICMS>0.00</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet>` +
    `<vProd>${total}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS><vOutro>0.00</vOutro><vNF>${total}</vNF></ICMSTot></total>` +
    `<transp><modFrete>9</modFrete></transp><pag><detPag><tPag>${environment === "HOMOLOGATION" ? "90" : payment}</tPag><vPag>${environment === "HOMOLOGATION" || payment === "90" ? "0.00" : total}</vPag></detPag></pag>` +
    `<infAdic><infCpl>${environment === "HOMOLOGATION" ? "TESTE DE INTEGRACAO - SEM VALOR FISCAL. NAO REPRESENTA VENDA OU COBRANCA REAL." : "Documento preparado pelo Fiscal Floow. O DANFE depende de autorizacao de uso da SEFAZ."}</infCpl></infAdic></infNFe></NFe>`;
  return { xml: Buffer.from(xml), key, amount: total, number, series: input.series };
}
