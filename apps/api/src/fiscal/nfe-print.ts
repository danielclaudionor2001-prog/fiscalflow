import PDFDocument from "pdfkit";
import bwipjs from "bwip-js";
import { authorizedNfe, nfeError, nfeNs, openNfeXml, xmlValue } from "./nfe-xml.ts";

import { nfeTpAmb, nfeEnvironmentError, type NfeEnvironment } from "./nfe-environment.ts";

export function readNfePrint(xml: Buffer, environment: NfeEnvironment = "HOMOLOGATION") {
  const doc = openNfeXml(xml);
  try {
    const prefix = doc.find("/n:nfeProc", nfeNs).length ? "/n:nfeProc" : "";
    const base = prefix + "/n:NFe/n:infNFe";
    if (doc.find(base, nfeNs).length !== 1 || xmlValue(doc, base + "/n:ide/n:tpAmb") !== nfeTpAmb(environment) ||
        xmlValue(doc, base + "/n:ide/n:mod") !== "55") throw nfeError(nfeEnvironmentError(environment));
    const v = (path: string) => xmlValue(doc, base + "/" + path.split("/").map((part) => "n:" + part).join("/"));
    const person = (path: string, addr: string) => ({ name: v(path + "/xNome"), document: v(path + "/CNPJ") || v(path + "/CPF"),
      ie: v(path + "/IE"), ieSt: v(path + "/IEST"), address: [v(path + "/" + addr + "/xLgr"), v(path + "/" + addr + "/nro"), v(path + "/" + addr + "/xCpl")].filter(Boolean).join(", "),
      neighborhood: v(path + "/" + addr + "/xBairro"), city: v(path + "/" + addr + "/xMun"), uf: v(path + "/" + addr + "/UF"),
      zip: v(path + "/" + addr + "/CEP"), phone: v(path + "/" + addr + "/fone") });
    const items = doc.find(base + "/n:det", nfeNs).map((_node, i) => {
      const p = `${base}/n:det[${i + 1}]/`, x = (path: string) => xmlValue(doc, p + path);
      const icms = "n:imposto/n:ICMS/*/", ipi = "n:imposto/n:IPI/n:IPITrib/";
      return { code: x("n:prod/n:cProd"), description: x("n:prod/n:xProd"), ncm: x("n:prod/n:NCM"),
        cst: x(icms + "n:orig") + (x(icms + "n:CSOSN") || x(icms + "n:CST")), cfop: x("n:prod/n:CFOP"),
        unit: x("n:prod/n:uCom"), quantity: x("n:prod/n:qCom"), unitPrice: x("n:prod/n:vUnCom"), total: x("n:prod/n:vProd"),
        base: x(icms + "n:vBC"), icms: x(icms + "n:vICMS"), ipi: x(ipi + "n:vIPI"), rate: x(icms + "n:pICMS"), ipiRate: x(ipi + "n:pIPI"),
        reform: { cst: x("n:imposto/n:IBSCBS/n:CST"), classification: x("n:imposto/n:IBSCBS/n:cClassTrib"), base: x("n:imposto/n:IBSCBS/n:gIBSCBS/n:vBC"),
          ufRate: x("n:imposto/n:IBSCBS/n:gIBSCBS/n:gIBSUF/n:gRed/n:pAliqEfet") || x("n:imposto/n:IBSCBS/n:gIBSCBS/n:gIBSUF/n:pIBSUF"), uf: x("n:imposto/n:IBSCBS/n:gIBSCBS/n:gIBSUF/n:vIBSUF"),
          cityRate: x("n:imposto/n:IBSCBS/n:gIBSCBS/n:gIBSMun/n:gRed/n:pAliqEfet") || x("n:imposto/n:IBSCBS/n:gIBSCBS/n:gIBSMun/n:pIBSMun"), city: x("n:imposto/n:IBSCBS/n:gIBSCBS/n:gIBSMun/n:vIBSMun"),
          cbsRate: x("n:imposto/n:IBSCBS/n:gIBSCBS/n:gCBS/n:gRed/n:pAliqEfet") || x("n:imposto/n:IBSCBS/n:gIBSCBS/n:gCBS/n:pCBS"), cbs: x("n:imposto/n:IBSCBS/n:gIBSCBS/n:gCBS/n:vCBS"),
          isBase: x("n:imposto/n:IS/n:vBCIS"), isRate: x("n:imposto/n:IS/n:pIS"), is: x("n:imposto/n:IS/n:vIS") },
        extra: [x("n:infAdProd"), x("n:prod/n:vDesc") && "Desconto: " + x("n:prod/n:vDesc"),
          x("n:imposto/n:PIS/*/n:CST") && "PIS CST " + x("n:imposto/n:PIS/*/n:CST"),
          x("n:imposto/n:COFINS/*/n:CST") && "COFINS CST " + x("n:imposto/n:COFINS/*/n:CST"),
          (x("n:prod/n:uTrib") !== x("n:prod/n:uCom") || Number(x("n:prod/n:qTrib")) !== Number(x("n:prod/n:qCom"))) && `Tributável: ${x("n:prod/n:qTrib")} ${x("n:prod/n:uTrib")} · Unitário ${x("n:prod/n:vUnTrib")}`,
        ].filter(Boolean).join(" · ") };
    });
    return { key: xmlValue(doc, base + "/@Id").slice(3), number: v("ide/nNF"), series: v("ide/serie"), issuedAt: v("ide/dhEmi"),
      exitAt: v("ide/dhSaiEnt"), nature: v("ide/natOp"), issuer: person("emit", "enderEmit"), recipient: person("dest", "enderDest"), items,
      total: Object.fromEntries(["vBC", "vICMS", "vBCST", "vST", "vProd", "vFrete", "vSeg", "vDesc", "vOutro", "vIPI", "vNF", "vTotTrib"].map((field) => [field, v("total/ICMSTot/" + field)])),
      crt: v("emit/CRT"),
      reform: { uf: v("total/IBSCBSTot/gIBS/gIBSUF/vIBSUF"), city: v("total/IBSCBSTot/gIBS/gIBSMun/vIBSMun"), cbs: v("total/IBSCBSTot/gCBS/vCBS"),
        is: v("total/ISTot/vIS"), ibsMono: v("total/IBSCBSTot/gMono/vIBSMono"), cbsMono: v("total/IBSCBSTot/gMono/vCBSMono"),
        ibsMonoRetained: v("total/IBSCBSTot/gMono/vIBSMonoReten"), cbsMonoRetained: v("total/IBSCBSTot/gMono/vCBSMonoReten") },
      liquidTotal: v("total/vNFTot"), additional: [v("infAdic/infAdFisco"), v("infAdic/infCpl")].filter(Boolean).join("\n"),
      freight: v("transp/modFrete"), carrier: [v("transp/transporta/xNome"), v("transp/transporta/CNPJ") || v("transp/transporta/CPF"), v("transp/transporta/IE"), v("transp/transporta/xEnder"), v("transp/transporta/xMun"), v("transp/transporta/UF"), v("transp/veicTransp/placa"), v("transp/veicTransp/UF"), v("transp/veicTransp/RNTC")].filter(Boolean).join(" · "),
      volumes: doc.find(base + "/n:transp/n:vol", nfeNs).map((_n, i) => ["qVol", "esp", "marca", "nVol", "pesoL", "pesoB"].map((field) => `${field}: ${xmlValue(doc, `${base}/n:transp/n:vol[${i + 1}]/n:${field}`)}`).join(" · ")).join("\n"),
      billing: [v("cobr/fat/nFat") && `Fatura ${v("cobr/fat/nFat")} · Original ${v("cobr/fat/vOrig")} · Desconto ${v("cobr/fat/vDesc")} · Líquido ${v("cobr/fat/vLiq")}`,
        ...doc.find(base + "/n:cobr/n:dup", nfeNs).map((_n, i) => ["nDup", "dVenc", "vDup"].map((field) => xmlValue(doc, `${base}/n:cobr/n:dup[${i + 1}]/n:${field}`)).join(" · "))].filter(Boolean).join("\n"),
      protocol: prefix ? xmlValue(doc, prefix + "/n:protNFe/n:infProt/n:nProt") : "",
      authorizedAt: prefix ? xmlValue(doc, prefix + "/n:protNFe/n:infProt/n:dhRecbto") : "",
    };
  } finally { doc.dispose(); }
}

export async function danfeHomologationPdf(xml: Buffer, cancelled = false, environment: NfeEnvironment = "HOMOLOGATION") {
  const data = readNfePrint(xml, environment), test = environment === "HOMOLOGATION";
  if (data.protocol) {
    const parsed = openNfeXml(xml);
    try {
      const note = parsed.get("/n:nfeProc/n:NFe", nfeNs), protocol = parsed.get("/n:nfeProc/n:protNFe", nfeNs);
      if (!note || !protocol) throw nfeError("invalid-nfe-protocol");
      authorizedNfe(Buffer.from(note.canonicalizeToString()), protocol.canonicalizeToString(), environment);
    } finally { parsed.dispose(); }
  }
  const barcode = await bwipjs.toBuffer({ bcid: "code128", text: data.key, scale: 3, height: 12, includetext: false, paddingwidth: 10 });
  const doc = new PDFDocument({ size: "A4", margin: 14, bufferPages: true, autoFirstPage: false,
    info: { Title: (test ? "DANFE de homologação - NF-e " : "DANFE - NF-e ") + data.number, Author: "Fiscal Floow", Subject: test ? "Sem valor fiscal" : data.protocol ? "NF-e autorizada" : "Prévia não autorizada" } });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => { doc.on("data", (b: Buffer) => chunks.push(b)); doc.once("end", () => resolve(Buffer.concat(chunks))); doc.once("error", reject); });
  const left = 14, width = 567, bottom = 804;
  let y = 14;
  const num = (s: string, digits = 2) => {
    if (!s) return "";
    if (!/^-?\d{1,15}(?:\.\d{1,10})?$/.test(s)) throw nfeError("nfe-invalid-amount");
    const [whole, fraction = ""] = s.split(".");
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + fraction.padEnd(digits, "0");
  };
  const documentNumber = (s: string) => s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5").replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  const date = (s: string) => s ? new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "";
  function text(value: string, x: number, top: number, w: number, size = 7, bold = false) {
    doc.fillColor("#111111").font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).text(value || "—", x, top, { width: w, lineGap: 1 });
  }
  function page() {
    doc.addPage(); y = 14;
    doc.lineWidth(0.5).strokeColor("#222222");
    doc.rect(left, y, width, 29).stroke();
    text("RECEBEMOS OS PRODUTOS CONSTANTES DA NF-e INDICADA ABAIXO" + (test ? " · HOMOLOGAÇÃO, SEM VALOR FISCAL" : ""), left + 4, y + 4, width - 100, 6);
    text(`NF-e ${data.number} · Série ${data.series}`, left + width - 120, y + 16, 116, 7, true);
    y += 34;
    doc.rect(left, y, width, 93).stroke();
    doc.moveTo(213, y).lineTo(213, y + 93).stroke(); doc.moveTo(302, y).lineTo(302, y + 93).stroke();
    text(data.issuer.name, left + 5, y + 8, 185, 9, true);
    text(`${data.issuer.address}\n${data.issuer.neighborhood}\n${data.issuer.city} / ${data.issuer.uf} · CEP ${data.issuer.zip}\n${data.issuer.phone}`, left + 5, y + 31, 185, 7);
    text("DANFE", 218, y + 5, 80, 15, true);
    text("Documento Auxiliar da\nNota Fiscal Eletrônica", 218, y + 25, 80, 6.5);
    text(`1 - SAÍDA\nNº ${data.number}\nSÉRIE ${data.series}`, 218, y + 48, 80, 8, true);
    doc.image(barcode, 307, y + 4, { width: 269, height: 34 });
    text("CHAVE DE ACESSO", 307, y + 41, 269, 6, true);
    text(data.key.match(/.{1,4}/g)!.join(" "), 307, y + 52, 269, 8, true);
    text(test ? "SEM VALOR FISCAL · AMBIENTE DE HOMOLOGAÇÃO" : "Consulta de autenticidade no portal nacional da NF-e", 307, y + 67, 269, 7, true);
    text(cancelled ? (test ? "CANCELADA EM HOMOLOGAÇÃO" : "NF-e CANCELADA") : data.protocol ? `Protocolo: ${data.protocol}` : "PRÉVIA · NÃO AUTORIZADA", 307, y + 80, 269, 7, true);
    y += 97;
  }
  function room(height: number) { if (y + height > bottom) page(); }
  function fields(entries: [string, string][], height = 29) {
    room(height); const w = width / entries.length;
    entries.forEach(([label, value], i) => {
      doc.rect(left + i * w, y, w, height).stroke();
      text(label, left + i * w + 3, y + 3, w - 6, 5.8, true);
      if (value) text(value, left + i * w + 3, y + 13, w - 6, 7);
    }); y += height;
  }
  function section(title: string) { room(18); text(title, left + 1, y + 5, width - 2, 7.5, true); y += 18; }
  function block(title: string, value: string) {
    if (!value) return;
    const pieces = value.split("\n").flatMap((line) => line.match(/.{1,400}/gu) ?? [""]);
    section(title);
    for (const part of pieces) {
      doc.font("Helvetica").fontSize(7);
      const height = Math.max(22, doc.heightOfString(part, { width: width - 8 }) + 10);
      room(height); doc.rect(left, y, width, height).stroke(); text(part, left + 4, y + 5, width - 8); y += height;
    }
  }
  page();
  fields([["NATUREZA DA OPERAÇÃO", data.nature], [test ? "PROTOCOLO DE AUTORIZAÇÃO · HOMOLOGAÇÃO" : "PROTOCOLO DE AUTORIZAÇÃO", data.protocol ? data.protocol + " · " + date(data.authorizedAt) : "PRÉVIA NÃO AUTORIZADA"]]);
  fields([["INSCRIÇÃO ESTADUAL", data.issuer.ie], ["IE DO SUBST. TRIBUTÁRIO", data.issuer.ieSt], ["CNPJ DO EMITENTE", documentNumber(data.issuer.document)], ["REGIME TRIBUTÁRIO · CRT", data.crt], ["REGIME IBS/CBS (RESERVADO)", ""]]);
  section("DESTINATÁRIO / REMETENTE");
  fields([["NOME / RAZÃO SOCIAL", data.recipient.name], ["CNPJ / CPF", documentNumber(data.recipient.document)], ["DATA / HORA DE EMISSÃO", date(data.issuedAt)]]);
  fields([["ENDEREÇO", data.recipient.address], ["BAIRRO", data.recipient.neighborhood], ["CEP", data.recipient.zip]]);
  fields([["MUNICÍPIO / UF", `${data.recipient.city} / ${data.recipient.uf}`], ["FONE", data.recipient.phone], ["INSCRIÇÃO ESTADUAL", data.recipient.ie], ["SAÍDA / ENTRADA", date(data.exitAt)]]);
  section("CÁLCULO DO IMPOSTO");
  fields([["BASE DE CÁLCULO DO ICMS", num(data.total.vBC)], ["VALOR DO ICMS", num(data.total.vICMS)], ["BASE ICMS ST", num(data.total.vBCST)], ["VALOR ICMS ST", num(data.total.vST)], ["TOTAL DOS PRODUTOS", num(data.total.vProd)]]);
  fields([["FRETE", num(data.total.vFrete)], ["SEGURO", num(data.total.vSeg)], ["DESCONTO", num(data.total.vDesc)], ["OUTRAS DESPESAS", num(data.total.vOutro)], ["IPI", num(data.total.vIPI)], ["TOTAL DA NOTA", num(data.total.vNF)]]);
  section("TOTAL DO IBS/CBS/IS");
  fields([["VALOR DA CBS", num(data.reform.cbs)], ["VALOR DO IBS UF", num(data.reform.uf)], ["VALOR DO IBS MUNICÍPIO", num(data.reform.city)], ["IMPOSTO SELETIVO", num(data.reform.is)]]);
  if (data.reform.ibsMono || data.reform.cbsMono || data.reform.ibsMonoRetained || data.reform.cbsMonoRetained) fields([["IBS MONOFÁSICO", num(data.reform.ibsMono)], ["CBS MONOFÁSICA", num(data.reform.cbsMono)], ["IBS MONOFÁSICO RETIDO", num(data.reform.ibsMonoRetained)], ["CBS MONOFÁSICA RETIDA", num(data.reform.cbsMonoRetained)]]);
  if (data.liquidTotal) fields([["TOTAL COM NOVOS TRIBUTOS", num(data.liquidTotal)]]);
  fields([["TRIBUTOS APROXIMADOS", num(data.total.vTotTrib)], ["MODALIDADE DO FRETE", data.freight === "9" ? "9 - Sem ocorrência de transporte" : data.freight]]);
  block("FATURA / DUPLICATAS", data.billing);
  block("TRANSPORTADOR / VOLUMES TRANSPORTADOS", [data.carrier, data.volumes].filter(Boolean).join("\n"));
  section("DADOS DOS PRODUTOS / SERVIÇOS");
  const cols = [36, 153, 37, 23, 25, 18, 36, 42, 43, 37, 34, 30, 27, 26];
  const labels = ["CÓDIGO", "DESCRIÇÃO DO PRODUTO / SERVIÇO", "NCM", "CST /\nCSOSN", "CFOP", "UN", "QTD.", "V. UNIT.", "V. TOTAL", "BC ICMS", "V. ICMS", "V. IPI", "% ICMS", "% IPI"];
  function row(values: string[], height: number, head = false) {
    let x = left;
    values.forEach((value, i) => { doc.rect(x, y, cols[i], height).stroke(); text(value, x + 2, y + 4, cols[i] - 4, head ? 5 : 5.7, head); x += cols[i]; });
    y += height;
  }
  room(45); row(labels, 25, true);
  for (const item of data.items) {
    const description = item.description + (item.extra ? "\n" + item.extra : "");
    doc.font("Helvetica").fontSize(5.7);
    const values = [item.code, description, item.ncm, item.cst, item.cfop, item.unit, num(item.quantity, 4), num(item.unitPrice, 4), num(item.total),
      num(item.base), num(item.icms), num(item.ipi), num(item.rate), num(item.ipiRate)];
    const height = Math.max(23, ...values.map((value, i) => doc.heightOfString(value, { width: cols[i] - 4, lineGap: 1 }) + 10));
    const taxHeight = (item.reform.cst ? 58 : 0) + (item.reform.is ? 29 : 0);
    if (y + height + taxHeight > bottom) { page(); section("DADOS DOS PRODUTOS / SERVIÇOS · CONTINUAÇÃO"); row(labels, 25, true); }
    row(values, height);
    if (item.reform.cst) {
      fields([["CST IBS/CBS", item.reform.cst], ["CLASSIFICAÇÃO IBS/CBS", item.reform.classification], ["BASE IBS/CBS", num(item.reform.base)]]);
      fields([["% IBS UF (EFETIVA SE RED.)", num(item.reform.ufRate, 4)], ["VALOR IBS UF", num(item.reform.uf)], ["% IBS MUN. (EFETIVA SE RED.)", num(item.reform.cityRate, 4)], ["VALOR IBS MUNICÍPIO", num(item.reform.city)], ["% CBS (EFETIVA SE RED.)", num(item.reform.cbsRate, 4)], ["VALOR CBS", num(item.reform.cbs)]]);
    }
    if (item.reform.is) fields([["BASE DO IMPOSTO SELETIVO", num(item.reform.isBase)], ["ALÍQUOTA DO IS", num(item.reform.isRate, 4)], ["VALOR DO IS", num(item.reform.is)]]);
  }
  block("DADOS ADICIONAIS / INFORMAÇÕES COMPLEMENTARES", data.additional);
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    if (test || cancelled || !data.protocol) doc.save().fillColor("#C5C5C5").opacity(0.18).font("Helvetica-Bold").fontSize(30).rotate(-34, { origin: [120, 530] })
      .text(cancelled ? (test ? "CANCELADA · HOMOLOGAÇÃO" : "NF-e CANCELADA") : test ? "HOMOLOGAÇÃO · SEM VALOR FISCAL" : "PRÉVIA NÃO AUTORIZADA", 63, 502, { width: 550, lineBreak: false }).restore();
    doc.fillColor("#333333").font("Helvetica").fontSize(6).text(`Fiscal Floow · ${test ? "DANFE de testes · SEM VALOR FISCAL" : data.protocol ? "DANFE" : "PRÉVIA NÃO AUTORIZADA"} · Folha ${i + 1}/${range.count}`, left, 816, { width, align: "right", lineBreak: false });
  }
  doc.end(); return result;
}
