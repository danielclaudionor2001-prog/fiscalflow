import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage, RegistrationError, useRegistrationRequest, useRegistrationResponse, type PageAccess } from "../registrations/api";
import { formatDocument, timestampLabel } from "../format";
import { Icon } from "../ui";
import "./nfe-products.css";
import { NfeReadinessPanel, type NfeReadiness } from "./nfe-readiness";
import { NfeActionsPanel } from "./nfe-actions";

import { InvoiceMonthFolders } from "./month-folders";

type Row = { id: string; accessKey: string; series: number; number: number; status: string; updatedAt: string; protocol?: string;
  responseCode?: string; responseReason?: string; attemptedAt?: string; customer: { name: string } };
type Details = Row & { summary: { nature: string; issuedAt: string; crt: string; issuer: { name: string; document: string }; recipient: { name: string; document: string };
  items: { code: string; description: string; quantity: string; unit: string; unitPrice: string; total: string; cst: string; cfop: string; ncm: string; reform?: { cst: string; classification: string } }[];
  total: { vNF: string; vBC: string; vICMS: string; vST: string }; reform?: { uf: string; city: string; cbs: string; is: string }; liquidTotal?: string } };
type Config = { preparationEnabled: boolean; transmissionEnabled: boolean; lookupEnabled?: boolean; productionAccess?: { released: boolean; homologated: boolean; localReady: boolean }; companySupported: boolean; state?: "SP" | "SC"; readiness?: NfeReadiness };
type Customer = { id: string; name: string; federalTaxId: string };
type Product = { id: string; sku: string; name: string; price: string; unit?: string; ncmCode?: string; cfopCode?: string; csosnCode?: string;
  icmsCst?: string; ibsCbsCst?: string; ibsCbsClassCode?: string; ibsStateRate?: string; ibsMunicipalRate?: string; cbsRate?: string };
type Item = { uiId: string; catalogId: string; code: string; description: string; quantity: string; unitPrice: string; unit: string; ncm: string; cfop: string; origin: string; csosn: string; pisCst: string; cofinsCst: string };
const newItem = (): Item => ({ uiId: crypto.randomUUID(), catalogId: "", code: "", description: "", quantity: "1", unitPrice: "", unit: "UN", ncm: "", cfop: "", origin: "", csosn: "", pisCst: "", cofinsCst: "" });
const needsXml = (product: Product) => Boolean(product.icmsCst || product.ibsCbsCst || product.ibsCbsClassCode || product.ibsStateRate || product.ibsMunicipalRate || product.cbsRate || product.cfopCode && !["5101", "5102"].includes(product.cfopCode) || product.csosnCode && !["102", "103", "300", "400"].includes(product.csosnCode));
function unitPrice(value: string) {
  const clean = value.trim(), normalized = clean.includes(",") && /^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(clean) ? clean.replaceAll(".", "").replace(",", ".") : clean;
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(normalized)) throw new RegistrationError(400, "nfe-unit-price");
  const [whole, fraction = ""] = normalized.split("."); return String(BigInt(whole)) + "." + fraction.padEnd(2, "0");
}
const labels: Record<string, string> = { DRAFT: "Rascunho de teste", SIGNED: "Assinada · revisar", PENDING: "Consulta necessária", INDETERMINATE: "Resultado não confirmado", AUTHORIZED: "Autorizada em homologação", REJECTED: "Rejeitada em homologação", CANCELLED: "Cancelada em homologação" };
const errors: Record<string, string> = {
  "nfe-production-disabled": "O envio real de NF-e está bloqueado no servidor. A preparação permanece disponível para revisão.",
  "nfe-production-not-released": "A empresa ainda não possui liberação válida de NF-e. Confira a homologação, o credenciamento e o A1 com a proprietária da plataforma.",
  "nfe-production-only": "Use um XML de produção (tpAmb=1) com os dados reais do destinatário. Não importe XML de teste nesta área.",
  "nfe-payment-required": "Selecione a forma de pagamento real da operação.",
  "nfe-sc-only": "A preparação de NF-e de produtos está em homologação para emitentes de São Paulo e Santa Catarina. O cadastro deve corresponder à UF e ao município reais da empresa.",
  "nfe-advanced-xml-required": "O formulário simplificado atende Simples/MEI em 2026. Para outro regime ou período, importe o XML de homologação com a tributação revisada.",
  "nfe-address-required": "Complete o endereço, município IBGE e CEP da empresa e do cliente nos cadastros.",
  "nfe-registration-required": "Confira o CNPJ, a inscrição estadual do emitente e o documento do destinatário.",
  "nfe-recipient-ie-required": "Para destinatário contribuinte, cadastre a inscrição estadual do cliente.",
  "nfe-internal-sc-only": "Este formulário atende vendas internas em SP ou SC. Para outra operação, use a importação de XML de homologação.",
  "nfe-recipient-mismatch": "O CPF/CNPJ do destinatário do XML deve corresponder ao cliente selecionado.",
  "nfe-mei-csosn-required": "Revise o CSOSN dos itens para o regime MEI com seu responsável fiscal.",
  "nfe-idempotency-conflict": "Essa solicitação já foi usada com outros dados. Reabra um novo teste para mudar as informações.",
  "nfe-number-used": "Esta série, número ou chave já está reservada nesta empresa. Confira a lista antes de criar outro teste.",
  "nfe-range-reserved": "Este número está reservado para inutilização de teste. Escolha outro número ou confira os eventos.",
  "nfe-unit-price": "Informe o preço unitário com até duas casas decimais, por exemplo 10,50. Nenhum arredondamento foi aplicado.",
  "nfe-changed": "O documento mudou. Abra novamente a revisão para conferir a situação atual.",
  "nfe-issuer-changed": "O emitente mudou desde a preparação. Revise o cadastro da organização e prepare um novo teste.",
  "nfe-homologation-only": "Use somente NF-e modelo 55 de SP ou SC em homologação, saída normal e DANFE retrato. O nome do destinatário deve ser o texto oficial de testes.",
  "nfe-invalid-schema": "O XML não atende ao esquema oficial PL 010h v1.03. Revise os campos e a tributação antes de assinar.",
  "invalid-nfe-xml": "Confira a estrutura, a chave e os campos do XML de homologação.",
  "nfe-already-signed": "Importe um XML de homologação ainda não assinado. O A1 da empresa fará a assinatura no cofre.",
  "nfe-homologation-disabled": "O envio de homologação ainda está desabilitado no servidor. Você pode revisar e baixar a prévia.",
  "certificate-holder-mismatch": "O emitente do XML e o A1 devem corresponder ao CNPJ da empresa aberta.",
  "valid-certificate-required": "Cadastre um A1 vigente desta empresa em Certificados para assinar ou consultar.",
  "certificate-changed": "O A1 mudou. Se ainda não houve envio, assine novamente antes de continuar.",
  "certificate-unavailable": "O cofre A1 está indisponível. Confira a configuração antes de assinar.",
  "homologation-busy": "Outra operação fiscal está em andamento. Aguarde alguns instantes.",
};
const message = (e: unknown) => e instanceof RegistrationError && e.code && Object.hasOwn(errors, e.code) ? errors[e.code] : errorMessage(e);
const money = (s: string) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(s));

export function NfeProductsPage(access: PageAccess) {
  const [environment, setEnvironment] = useState<"HOMOLOGATION" | "PRODUCTION">("HOMOLOGATION");
  return <><div className="nfe-environment-tabs" role="group" aria-label="Ambiente da NF-e">
    <button type="button" aria-pressed={environment === "HOMOLOGATION"} onClick={() => setEnvironment("HOMOLOGATION")}>Homologação · testes</button>
    <button type="button" aria-pressed={environment === "PRODUCTION"} onClick={() => setEnvironment("PRODUCTION")}>Produção · revisar liberação</button>
  </div><NfeEnvironmentPage key={access.organizationId + environment} {...access} environment={environment} /></>;
}

function NfeEnvironmentPage({ organizationId, role, endSession, environment }: PageAccess & { environment: "HOMOLOGATION" | "PRODUCTION" }) {
  const production = environment === "PRODUCTION", prefix = production ? "nfe-production" : "nfe-homologation";
  const statusLabel = (status: string) => production ? (labels[status] ?? status).replace(" de teste", "").replace(" em homologação", "") : labels[status] ?? status;
  const request = useRegistrationRequest(organizationId, endSession), response = useRegistrationResponse(organizationId, endSession);
  const [config, setConfig] = useState<Config>();
  const [month, setMonth] = useState<string>();
  const [rows, setRows] = useState<Row[]>([]), [page, setPage] = useState(1), [total, setTotal] = useState(0);
  const [reload, setReload] = useState(0), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"create" | "import" | null>(null), [items, setItems] = useState<Item[]>([newItem()]);
  const [customerQuery, setCustomerQuery] = useState(""), [customers, setCustomers] = useState<Customer[]>([]), [customer, setCustomer] = useState("");
  const [productQuery, setProductQuery] = useState(""), [products, setProducts] = useState<Product[]>([]);
  const [xml, setXml] = useState(""), [selectedId, setSelectedId] = useState<string>(), [detail, setDetail] = useState<Details>(), [confirm, setConfirm] = useState(false);
  const requestKey = useRef(crypto.randomUUID()), canManage = role === "OWNER";
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([request<Config>(prefix + "/config", { signal: controller.signal }),
      request<{ items: Row[]; total: number }>(`${prefix}/documents?page=${page}&limit=20${month ? "&month=" + encodeURIComponent(month) : ""}`, { signal: controller.signal })])
      .then(([cfg, list]) => { if (!controller.signal.aborted) { setConfig(cfg); setRows(list.items); setTotal(list.total); } })
      .catch((e) => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  }, [request, page, reload, prefix, month]);
  useEffect(() => {
    if (!mode) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const q = new URLSearchParams({ limit: "100", sort: "name_asc", ...(customerQuery.trim() && { q: customerQuery.trim() }) });
      request<{ items: Customer[] }>("customers?" + q, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setCustomers(data.items); })
        .catch((e) => { if (!controller.signal.aborted) setError(message(e)); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [request, customerQuery, mode]);
  useEffect(() => {
    if (mode !== "create") return; const controller = new AbortController();
    const timer = window.setTimeout(() => { const params = new URLSearchParams({ limit: "100", ...(productQuery.trim() && { q: productQuery.trim() }) });
      request<{ items: Product[] }>("products?" + params, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setProducts(data.items); })
        .catch((e) => { if (!controller.signal.aborted) setError(message(e)); }); }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [request, productQuery, mode]);
  useEffect(() => {
    setDetail(undefined); setConfirm(false);
    if (!selectedId) return;
    const controller = new AbortController();
    request<Details>(prefix + "/documents/" + encodeURIComponent(selectedId), { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setDetail(data); }).catch((e) => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  }, [request, selectedId, reload, prefix]);
  function open(mode: "create" | "import") {
    requestKey.current = crypto.randomUUID(); setMode(mode); setSelectedId(undefined); setError(""); setConfirm(false);
  }
  function changeItem(id: string, field: keyof Item, value: string) { setItems((current) => current.map((item) => item.uiId === id ? { ...item, [field]: value } : item)); }
  function selectProduct(itemId: string, id: string) {
    const product = products.find((entry) => entry.id === id);
    if (!product) { changeItem(itemId, "catalogId", ""); return; }
    if (needsXml(product)) { setError("Este produto tem parâmetros além do formulário simplificado. Use Importar XML com a tributação revisada para preservar todos os grupos fiscais."); return; }
    setItems((current) => current.map((item) => item.uiId === itemId ? { ...item, catalogId: id, code: product.sku, description: product.name.slice(0, 120),
      unitPrice: product.price, unit: product.unit ?? "", ncm: product.ncmCode ?? "", cfop: product.cfopCode ?? "", csosn: product.csosnCode ?? "" } : item));
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !mode) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const body = mode === "import" ? { idempotencyKey: requestKey.current, customerId: customer, taxesReviewed: true, xml } : {
        idempotencyKey: requestKey.current, customerId: customer, series: Number(form.get("series")), nature: form.get("nature"),
        finalConsumer: form.get("finalConsumer") === "1", presence: form.get("presence"), recipientIeIndicator: form.get("recipientIeIndicator"), taxesReviewed: true,
        ...(production && { payment: String(form.get("payment")), number: Number(form.get("number")) }),
        items: items.map(({ uiId: _id, catalogId: _catalog, ...item }) => ({ ...item, quantity: item.quantity.replace(",", "."), unitPrice: unitPrice(item.unitPrice) })),
      };
      const saved = await request<Row>(prefix + "/" + (mode === "import" ? "import" : "documents"), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      setSelectedId(saved.id); setMode(null); requestKey.current = crypto.randomUUID(); setItems([newItem()]); setXml(""); setPage(1); setReload((v) => v + 1);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function act(operation: "sign" | "submit" | "reconcile") {
    if (!detail || busy || (operation === "submit" && !confirm)) return;
    setBusy(true); setError("");
    try {
      await request<Row>(`${prefix}/documents/${encodeURIComponent(detail.id)}/${operation}`, {
        method: "POST", headers: { "Content-Type": "application/json", "If-Match": `"${detail.updatedAt}"` },
        body: JSON.stringify(operation === "submit" ? production ? { confirmProduction: true } : { confirmHomologation: true } : {}),
      }); setConfirm(false); setReload((v) => v + 1);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function download(file: "xml" | "pdf") {
    if (!detail || busy) return; setBusy(true); setError("");
    try {
      const result = await response(`${prefix}/documents/${encodeURIComponent(detail.id)}/${file}`);
      const url = URL.createObjectURL(await result.blob()); const a = document.createElement("a");
      a.href = url; a.download = `NF-e-${detail.series}-${detail.number}-${detail.status === "CANCELLED" ? production ? "cancelada" : "cancelada-homologacao" : detail.status === "AUTHORIZED" ? production ? "autorizada" : "homologacao" : "previa-nao-autorizada"}.${file}`;
      document.body.append(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const stateLabel = config?.state === "SP" ? "São Paulo" : config?.state === "SC" ? "Santa Catarina" : "São Paulo e Santa Catarina";
  return <div className="registry nfe-products">
    <section className="nfe-test-banner"><span className="nfe-test-icon"><Icon name="shield" /></span><div><strong>NF-e modelo 55 · {production ? `Produção · ${stateLabel}` : `Homologação · ${stateLabel}`}</strong><p>{production ? "Prepare e revise os dados da venda. A transmissão exige homologação concluída, credenciamento confirmado, liberação da empresa e confirmação individual. Preparar ou assinar não transmite a nota." : "Prepare, revise e teste notas de produtos. Todos os documentos desta área são de testes, sem valor fiscal."}</p></div></section>
    {error && <p role="alert" className="registry-error">{error}</p>}
    {config && !config.companySupported && <p className="registry-notice">A opção de notas de produto está disponível para consulta em todas as empresas. A preparação de NF-e está disponível para emitentes de São Paulo e Santa Catarina; a emissão em outras UFs não está liberada. Mantenha a UF e o município reais em <a href="#organizacao">Organização</a>.</p>}
    {!canManage && <p className="registry-notice">Seu perfil permite consultar e baixar os documentos de produto desta empresa. A preparação, a assinatura e o envio de testes de NF-e são reservados ao proprietário da empresa.</p>}
    {config && !config.transmissionEnabled && <p className="registry-notice">{production ? "Emissão real bloqueada. Confira o cadastro, o A1, a autorização de homologação e o credenciamento com a contabilidade. A proprietária da plataforma precisa registrar a liberação específica de NF-e; o servidor também mantém uma chave geral de bloqueio." : "O envio à SEFAZ de homologação está desligado. Você pode preparar a revisão e o DANFE de prévia; nenhum documento será transmitido."}</p>}
    {config?.readiness && <NfeReadinessPanel readiness={config.readiness} production={production} released={config.productionAccess?.released} />}
    <section className="registry-card nfe-workspace">
      <div className="nfe-section-heading"><div><span className="certificate-eyebrow">MERCADORIAS E PRODUTOS</span><h2>{production ? "Notas de produtos" : "Laboratório de NF-e"}</h2><p>XML, assinatura A1 e DANFE no mesmo fluxo de conferência.</p></div>
        {canManage && config?.companySupported && <div className="record-actions"><button type="button" disabled={busy} onClick={() => open("create")}><Icon name="plus" />{production ? "Preparar nota" : "Novo teste"}</button><button type="button" className="button-secondary" disabled={busy} onClick={() => open("import")}>Importar XML</button></div>}
      </div>
      {!config && !error && <p role="status">Carregando ambiente de testes…</p>}
      <div className="nfe-steps"><span>1. Preparar dados</span><span>2. Assinar e revisar</span><span>{production ? "3. Confirmar emissão" : "3. Testar na SEFAZ"}</span><span>4. Baixar XML e DANFE</span></div>
    </section>
    {mode && <form className="registry-card record-form nfe-editor" onSubmit={create}>
      <div className="nfe-section-heading"><h2>{mode === "import" ? production ? "Importar XML de produção para revisão" : "Importar XML de homologação" : production ? "Preparar venda interna" : "Novo teste de venda interna"}</h2><button type="button" className="button-secondary" disabled={busy} onClick={() => setMode(null)}>Fechar</button></div>
      <p>{mode === "create" ? "Formulário inicial para Simples/MEI em 2026: venda interna em SP ou SC, sem ST, sem crédito de ICMS, sem frete ou cobrança. Informe os códigos confirmados pelo responsável fiscal. Para outras operações, use XML revisado." : "Selecione o cliente e um XML NF-e 4.00 ainda não assinado, no ambiente selecionado, emitente da empresa e destinatário correspondente ao cliente. Em homologação, use a expressão oficial de testes. O XML será validado pelo esquema oficial antes do envio."}</p>
      <div className="nfe-form-grid"><label>Pesquisar cliente<input value={customerQuery} onChange={(e) => setCustomerQuery(e.target.value)} placeholder="Nome, CPF ou CNPJ" disabled={busy} /></label>
        <label>{production ? "Cliente destinatário" : "Cliente do teste"}<select required value={customer} onChange={(e) => setCustomer(e.target.value)} disabled={busy}><option value="">Selecione o cliente</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name} · {formatDocument(c.federalTaxId)}</option>)}</select></label></div>
      {mode === "import" ? <><label>Arquivo XML<input type="file" accept=".xml,application/xml,text/xml" disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; if (!file) return; if (file.size > 1024 * 1024) { setError("Selecione um XML de até 1 MB."); return; } void file.text().then(setXml).catch(() => setError("Não foi possível ler o arquivo.")); }} /></label><label>XML para conferência<textarea required rows={10} value={xml} onChange={(e) => setXml(e.target.value)} maxLength={1024 * 1024} spellCheck={false} disabled={busy} /></label></> : <>
        <div className="nfe-form-grid"><label>{production ? "Série de produção" : "Série de homologação"}<input name="series" type="number" min={0} max={889} defaultValue={1} required disabled={busy} /></label><label>Natureza da operação<input name="nature" maxLength={60} placeholder="Informe a natureza da operação de teste" required disabled={busy} /></label>
          <label>Consumidor final<select name="finalConsumer" defaultValue="" required disabled={busy}><option value="">Selecione</option><option value="1">Sim</option><option value="0">Não</option></select></label>
          <label>Presença do comprador<select name="presence" defaultValue="" required disabled={busy}><option value="">Selecione</option><option value="1">Presencial</option><option value="2">Internet</option><option value="3">Telefone</option><option value="4">Entrega em domicílio</option><option value="9">Outros</option><option value="0">Não se aplica</option></select></label>
          <label>Inscrição estadual do destinatário<select name="recipientIeIndicator" defaultValue="" required disabled={busy}><option value="">Selecione</option><option value="1">Contribuinte com IE cadastrada</option><option value="2">Contribuinte isento</option><option value="9">Não contribuinte</option></select></label></div>
        <p>A data e a hora de emissão serão registradas ao preparar o documento. A numeração é reservada por empresa e série, separada entre homologação, produção e NFS-e. Confira a última numeração usada em outros emissores antes de preparar produção; importe o XML revisado quando precisar informar o número.</p>
        {production && <><label>Número de produção confirmado com a contabilidade<input name="number" type="number" min={1} max={999999999} required disabled={busy} placeholder="Próximo número livre nesta série" /></label><label>Forma de pagamento informada na NF-e<select name="payment" defaultValue="" required disabled={busy}><option value="">Selecione a forma real</option><option value="01">Dinheiro</option><option value="15">Boleto bancário</option><option value="16">Depósito bancário</option><option value="17">PIX dinâmico</option><option value="18">Transferência / PIX estático</option><option value="90">Sem pagamento</option></select><small>A informação fiscal não gera boleto, PIX ou movimentação financeira.</small></label></>}
        <label>Pesquisar produto no catálogo<input value={productQuery} onChange={(e) => setProductQuery(e.target.value)} placeholder="Nome ou código do produto" disabled={busy} /></label>
        <p>O catálogo preenche somente os campos disponíveis neste formulário. Origem, PIS e COFINS exigem conferência. Produtos com IBS/CBS, ICMS de regime normal, ST ou outras operações usam XML revisado; seus parâmetros não serão descartados.</p>
        {items.map((item, index) => <fieldset className="nfe-item" key={item.uiId} disabled={busy}><legend>Produto {index + 1}</legend><div className="nfe-form-grid">
          <label>Produto cadastrado<select value={item.catalogId} onChange={(e) => selectProduct(item.uiId, e.target.value)}><option value="">Preencher manualmente</option>{products.map((product) => <option key={product.id} value={product.id} disabled={needsXml(product)}>{product.sku} · {product.name}{needsXml(product) && " · usar XML revisado"}</option>)}</select></label>
          {([['code', 'Código do produto'], ['description', 'Descrição'], ['ncm', 'NCM (8 dígitos)'], ['unit', 'Unidade'], ['quantity', 'Quantidade'], ['unitPrice', 'Valor unitário (R$)']] as const).map(([field, label]) => <label key={field}>{label}<input required value={item[field]} inputMode={['quantity', 'unitPrice'].includes(field) ? 'decimal' : undefined} maxLength={field === 'description' ? 120 : field === 'code' ? 60 : field === 'unit' ? 6 : field === 'ncm' ? 8 : 20} onChange={(e) => changeItem(item.uiId, field, e.target.value)} /></label>)}
          <label>CFOP<select required value={item.cfop} onChange={(e) => changeItem(item.uiId, "cfop", e.target.value)}><option value="">Selecione o código confirmado</option><option value="5101">5101 · Produção do estabelecimento</option><option value="5102">5102 · Mercadoria de terceiros</option></select></label>
          <label>Origem<select required value={item.origin} onChange={(e) => changeItem(item.uiId, "origin", e.target.value)}><option value="">Selecione</option>{["0", "1", "2", "3", "4", "5", "6", "7", "8"].map((code) => <option key={code} value={code}>{code}{code === "0" ? " · Nacional" : " · Conforme classificação fiscal"}</option>)}</select></label>
          <label>CSOSN<select required value={item.csosn} onChange={(e) => changeItem(item.uiId, "csosn", e.target.value)}><option value="">Selecione</option><option value="102">102 · Sem permissão de crédito</option><option value="103">103 · Isenção por faixa de receita</option><option value="300">300 · Imune</option><option value="400">400 · Não tributada</option></select></label>
          {([['pisCst', 'CST do PIS'], ['cofinsCst', 'CST da COFINS']] as const).map(([field, label]) => <label key={field}>{label}<select required value={item[field]} onChange={(e) => changeItem(item.uiId, field, e.target.value)}><option value="">Selecione</option>{["04", "05", "06", "07", "08", "09"].map((code) => <option key={code} value={code}>{code} · Conforme enquadramento confirmado</option>)}</select></label>)}
        </div>{items.length > 1 && <button type="button" className="button-secondary" onClick={() => setItems((all) => all.filter((i) => i.uiId !== item.uiId))}>Remover item</button>}</fieldset>)}
        <button type="button" className="button-secondary" disabled={busy || items.length >= 100} onClick={() => setItems((current) => [...current, newItem()])}><Icon name="plus" />Adicionar produto</button>
      </>}
      <label className="nfe-consent"><input type="checkbox" required disabled={busy} />{production ? "Conferi o cliente, a operação, os produtos, a tributação e a numeração para preparar a revisão. Nenhuma NF-e será transmitida nesta etapa." : "Conferi os documentos, endereços e enquadramento fiscal para este teste. Esta preparação não representa venda, cobrança ou emissão em produção."}</label>
      <button disabled={busy}>{busy ? "Preparando…" : "Preparar para revisão · sem enviar"}</button>
    </form>}
    {selectedId && !detail && !error && <p role="status">Abrindo conferência…</p>}
    {detail && <section className="registry-card nfe-review"><div className="nfe-section-heading"><div><span className="certificate-eyebrow">{production ? "CONFERÊNCIA DE PRODUÇÃO" : "CONFERÊNCIA · SEM VALOR FISCAL"}</span><h2>NF-e {detail.number} · Série {detail.series}</h2><span className={"nfe-status nfe-status-" + detail.status.toLowerCase()}>{statusLabel(detail.status)}</span></div><button type="button" className="button-secondary" onClick={() => setSelectedId(undefined)} disabled={busy}>Fechar revisão</button></div>
      <dl className="record-details"><dt>Emitente</dt><dd>{detail.summary.issuer.name} · {formatDocument(detail.summary.issuer.document)}</dd><dt>Cliente selecionado</dt><dd>{detail.customer.name} · {formatDocument(detail.summary.recipient.document)}</dd><dt>Natureza</dt><dd>{detail.summary.nature}</dd><dt>Emissão</dt><dd>{timestampLabel(detail.summary.issuedAt)}</dd><dt>Valor total</dt><dd><strong>{money(detail.summary.total.vNF)}</strong></dd><dt>{production ? "Chave de acesso" : "Chave de acesso de teste"}</dt><dd className="nfe-key">{detail.accessKey}</dd>{detail.protocol && <><dt>{production ? "Protocolo de autorização" : "Protocolo de homologação"}</dt><dd>{detail.protocol}</dd></>}</dl>
      <div className="nfe-table-scroll"><table><thead><tr><th>Produto</th><th>NCM / CFOP</th><th>CST / CSOSN</th><th>IBS/CBS · CST / classificação</th><th>Quantidade</th><th>Total</th></tr></thead><tbody>{detail.summary.items.map((item, i) => <tr key={i}><td>{item.code} · {item.description}</td><td>{item.ncm} / {item.cfop}</td><td>{item.cst}</td><td>{item.reform?.cst ? `${item.reform.cst} / ${item.reform.classification}` : "Não informado no XML"}</td><td>{item.quantity} {item.unit}</td><td>{money(item.total)}</td></tr>)}</tbody></table></div>
      <details className="nfe-tax-review"><summary>Conferir tributos e totais do XML</summary><p>Os valores abaixo são lidos do XML. A presença dos campos não comprova o enquadramento fiscal nem a aceitação pela SEFAZ.</p><dl className="record-details"><dt>CRT do emitente</dt><dd>{detail.summary.crt}</dd>
        {Object.entries({ "Base do ICMS": detail.summary.total.vBC, "ICMS": detail.summary.total.vICMS, "ICMS ST": detail.summary.total.vST,
          "IBS estadual": detail.summary.reform?.uf, "IBS municipal": detail.summary.reform?.city, "CBS": detail.summary.reform?.cbs, "Imposto seletivo": detail.summary.reform?.is, "Total líquido": detail.summary.liquidTotal }).map(([label, value]) => <div className="nfe-tax-pair" key={label}><dt>{label}</dt><dd>{value ? money(value) : "Não informado no XML"}</dd></div>)}</dl></details>
      {detail.responseReason && <p className={detail.status === "AUTHORIZED" ? "registry-notice" : "registry-error"} role="status">{detail.responseCode && detail.responseCode + " · "}{detail.responseReason}</p>}
      <div className="record-actions"><button type="button" className="button-secondary" disabled={busy} onClick={() => void download("pdf")}><Icon name="document" />{detail.status === "CANCELLED" ? production ? "Baixar DANFE cancelado" : "Baixar DANFE cancelado de homologação" : detail.status === "AUTHORIZED" ? production ? "Baixar DANFE em PDF" : "Baixar DANFE de homologação" : "Baixar prévia do DANFE"}</button><button type="button" className="button-secondary" disabled={busy} onClick={() => void download("xml")}>Baixar XML{!["AUTHORIZED", "CANCELLED"].includes(detail.status) && " de prévia"}</button>
        {canManage && ["DRAFT", "SIGNED"].includes(detail.status) && !detail.attemptedAt && <button type="button" disabled={busy || !config?.preparationEnabled} onClick={() => void act("sign")}>{busy ? "Processando…" : detail.status === "SIGNED" ? "Assinar novamente com o A1 atual" : "Assinar com A1 · sem enviar"}</button>}
        {canManage && (config?.lookupEnabled ?? config?.transmissionEnabled) && ["SIGNED", "PENDING", "INDETERMINATE"].includes(detail.status) && <button type="button" className="button-secondary" disabled={busy} onClick={() => void act("reconcile")}>Consultar resultado · sem reenviar</button>}
      </div>
      {canManage && detail.status === "SIGNED" && !detail.attemptedAt && config?.transmissionEnabled && <div className="nfe-send-confirm"><label className="nfe-consent"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} disabled={busy} />{production ? "Conferi o XML, a prévia e os dados reais. Autorizo emitir somente esta NF-e em produção, com validade fiscal." : "Conferi o XML e a prévia. Autorizo enviar somente esta NF-e ao ambiente de homologação, sem valor fiscal."}</label><button type="button" disabled={busy || !confirm} onClick={() => void act("submit")}>{busy ? "Consultando / processando…" : production ? "Emitir somente esta NF-e em produção" : "Enviar somente para homologação"}</button></div>}
      {["PENDING", "INDETERMINATE"].includes(detail.status) && <p>Uma tentativa já foi registrada. Use a consulta do resultado; este documento não será enviado novamente automaticamente.</p>}
    </section>}
    <section className="registry-card"><div className="nfe-section-heading"><h2>{production ? "Histórico de produção" : "Histórico de testes"} <small>({total})</small></h2><button type="button" className="button-secondary" disabled={busy} onClick={() => { setError(""); setReload((v) => v + 1); }}>Atualizar</button></div>
      <InvoiceMonthFolders organizationId={organizationId} endSession={endSession} path={prefix + "/documents/months"} value={month} revision={reload} includesPreparations onChange={value => { setMonth(value); setPage(1); }} />
      {config && !rows.length && <div className="nfe-empty"><Icon name="document" /><h3>{production ? "Nenhuma NF-e de produção preparada" : "Nenhuma NF-e de teste preparada"}</h3><p>Os ambientes têm históricos e numeração separados. Preparar não gera cobrança.</p></div>}
      <div className="nfe-test-list">{rows.map((row) => <button type="button" className="nfe-test-row" key={row.id} disabled={busy} onClick={() => { setMode(null); setSelectedId(row.id); setError(""); }}><span><strong>NF-e {row.number} · Série {row.series}</strong><small>{row.customer.name}</small></span><span className={"nfe-status nfe-status-" + row.status.toLowerCase()}>{statusLabel(row.status)}</span><span>Revisar →</span></button>)}</div>
      {(page > 1 || page * 20 < total) && <div className="record-actions registry-pagination"><button type="button" disabled={busy || page === 1} onClick={() => setPage((p) => p - 1)}>Anterior</button><span>Página {page}</span><button type="button" disabled={busy || page * 20 >= total} onClick={() => setPage((p) => p + 1)}>Próxima</button></div>}
    </section>
    {config?.companySupported && <NfeActionsPanel production={production} key={environment} access={{ organizationId, role, endSession }} transmissionEnabled={config.transmissionEnabled} lookupEnabled={config.lookupEnabled ?? config.transmissionEnabled} documents={rows} onChange={() => setReload((v) => v + 1)} />}
  </div>;
}
