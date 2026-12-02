import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRegistrationRequest, errorMessage, RegistrationError, type PageAccess } from "../registrations/api";
import { CatalogPicker } from "../invoices/catalog-picker";
import { DateInput, DocumentInput } from "../formatted-inputs";
import { formatDocument } from "../format";
import { Icon } from "../ui";
import "./style.css";

type Intent = { action: string; customerQuery: string | null; customerName: string | null; document: string | null;
  serviceQuery: string | null; description: string | null; amount: string | null; date: string | null; month: string | null; page: string | null };
type Proposal = { id: string; requestKey: string; expiresAt: string; intent: Intent;
  customers: { id: string; name: string; federalTaxId: string }[]; services: { id: string; name: string; defaultAmount: string | null }[] };
type Config = { configured: boolean; canConfigure: boolean; connectionEditable: boolean; model: string; version?: string; source: string | null };
type Recognition = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; abort(): void;
  onresult: ((event: { results: { length: number; [index: number]: { [index: number]: { transcript: string } } } }) => void) | null;
  onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null };
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
const titles: Record<string, string> = { PREPARE_SERVICE_INVOICE: "Preparar nota de serviço", PREPARE_QUOTE: "Preparar orçamento", PREPARE_SERVICE_ORDER: "Preparar ordem de serviço", CREATE_CUSTOMER: "Cadastrar cliente", OPEN_PAGE: "Abrir área do sistema", UNSUPPORTED: "Este pedido precisa de uma ação manual" };
const messages: Record<string, string> = {
  "assistant-not-configured": "A proprietária da plataforma precisa conectar a API de IA antes do primeiro pedido.",
  "assistant-invalid-key": "Confira a chave e as permissões da API da OpenAI. Cole a chave somente neste campo protegido.",
  "assistant-model-unavailable": "O modelo informado não está disponível para esta chave.",
  "assistant-connection-unavailable": "A conexão de IA não está disponível. Confira o cofre e a configuração do servidor.",
  "assistant-connection-changed": "A conexão mudou. Atualize a página antes de salvar novamente.",
  "assistant-provider-unavailable": "A API de IA está indisponível ou sem créditos. Confira a conta da OpenAI e tente novamente.",
  "assistant-invalid-response": "Não foi possível interpretar esse pedido com segurança. Reescreva com o cliente, o valor e a descrição.",
  "assistant-sensitive-input": "Não coloque senhas, certificados ou chaves de API no pedido.",
  "assistant-rate-limited": "Aguarde alguns minutos antes de fazer outro pedido.", "assistant-daily-limit": "Esta empresa atingiu o limite de pedidos de IA das últimas 24 horas.",
  "assistant-request-pending": "Esse pedido já está em preparação. Aguarde e tente consultar novamente.",
};
const failure = (error: unknown) => error instanceof RegistrationError && error.code && messages[error.code] || errorMessage(error);
function amountValue(value: string) {
  const clean = value.trim(), normalized = clean.includes(",") ? clean.replaceAll(".", "").replace(",", ".") : clean;
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(normalized) || !/[1-9]/.test(normalized)) throw new Error("Informe um valor maior que zero, com no máximo duas casas decimais.");
  return normalized;
}

export function AssistantPage(access: PageAccess) {
  const request = useRegistrationRequest(access.organizationId, access.endSession);
  const [config, setConfig] = useState<Config>(), [revision, setRevision] = useState(0), [prompt, setPrompt] = useState("");
  const [proposal, setProposal] = useState<Proposal>(), [busy, setBusy] = useState(false), [error, setError] = useState(""), [listening, setListening] = useState(false);
  const recognition = useRef<Recognition | null>(null), requestKey = useRef(crypto.randomUUID()), sending = useRef(false);
  useEffect(() => {
    const abort = new AbortController(); request<Config>("assistant/config", { signal: abort.signal }).then(data => { if (!abort.signal.aborted) setConfig(data); })
      .catch(error => { if (!abort.signal.aborted) setError(failure(error)); }); return () => abort.abort();
  }, [request, revision]);
  useEffect(() => () => recognition.current?.abort(), []);
  function changePrompt(text: string) { requestKey.current = crypto.randomUUID(); setPrompt(text.slice(0, 1800)); setProposal(undefined); }
  function microphone() {
    if (listening) { recognition.current?.stop(); return; }
    const Constructor = (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition;
    if (!Constructor) { setError("Este navegador não oferece reconhecimento de voz. Digite o pedido ou use Chrome/Edge com suporte ao microfone."); return; }
    setError(""); const current = new Constructor(), previous = prompt; recognition.current = current;
    current.lang = "pt-BR"; current.continuous = false; current.interimResults = false;
    current.onresult = event => { changePrompt([previous, ...Array.from({ length: event.results.length }, (_, i) => event.results[i][0].transcript)].filter(Boolean).join(" ")); };
    current.onerror = event => { setListening(false); setError(event.error === "not-allowed" ? "Permita o acesso ao microfone no navegador para ditar o pedido." : "Não foi possível reconhecer a voz. Você pode digitar o pedido."); };
    current.onend = () => setListening(false);
    try { current.start(); setListening(true); } catch { setError("Não foi possível iniciar o microfone. Confira a permissão do navegador."); }
  }
  async function interpret(event: FormEvent) {
    event.preventDefault(); if (sending.current || !config?.configured || listening) return;
    sending.current = true; setBusy(true); setError(""); setProposal(undefined);
    try { setProposal(await request<Proposal>("assistant/proposals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt, requestKey: requestKey.current }) })); }
    catch (error) { setError(failure(error)); requestKey.current = crypto.randomUUID(); }
    finally { sending.current = false; setBusy(false); }
  }
  return <div className="registry assistant-page">
    <section className="assistant-hero"><span className="assistant-orb"><Icon name="message" /></span><div><span className="assistant-eyebrow">SUA ROTINA, EM UMA CONVERSA</span><h2>O que vamos preparar hoje?</h2><p>Escreva ou fale o que precisa. A assistente organiza o pedido e você confere os dados antes de continuar.</p></div></section>
    {error && <p role="alert" className="registry-error">{error}</p>}
    {config && !config.configured && <section className="registry-card assistant-pending"><strong>Conexão de IA pendente</strong><p>A integração está preparada. A proprietária da plataforma precisa cadastrar uma chave da API da OpenAI para habilitar os pedidos. Nenhuma chamada paga é feita enquanto a conexão estiver ausente.</p></section>}
    <form className="registry-card record-form assistant-composer" onSubmit={interpret}>
      <label>Seu pedido<textarea rows={4} value={prompt} maxLength={1800} disabled={busy || listening} onChange={e => changePrompt(e.target.value)} required placeholder={'Ex.: Prepare uma nota de serviço para a Fulltech, no valor de R$ 20,00, com a descrição “serviço realizado”.'} /></label>
      <div className="assistant-examples">{["Abra as notas emitidas de dezembro de 2026", "Prepare um orçamento para a Fulltech", "Abra os boletos da minha empresa"].map(example => <button key={example} type="button" className="button-secondary" disabled={busy || listening} onClick={() => changePrompt(example)}>{example}</button>)}</div>
      <div className="record-actions"><button type="submit" disabled={busy || listening || !config?.configured || prompt.trim().length < 3}>{busy ? "Interpretando pedido…" : "Preparar com a IA"}<Icon name="arrow" /></button><button type="button" className="button-secondary" disabled={busy} aria-pressed={listening} onClick={microphone}><Icon name="message" />{listening ? "Parar microfone" : "Falar no microfone"}</button></div>
      <small>O microfone usa o reconhecimento de voz do navegador e só preenche o texto. Confira antes de enviar. A API de IA recebe seu pedido; não informe senhas ou chaves. O catálogo e o cofre não são enviados automaticamente ao modelo.</small>
    </form>
    {proposal && <ProposalReview key={proposal.id} proposal={proposal} request={request} role={access.role} />}
    <section className="assistant-capabilities"><div><Icon name="document" /><strong>Notas para revisar</strong><p>Cliente, descrição, valor e data ficam visíveis antes de abrir a conferência fiscal.</p></div><div><Icon name="drafts" /><strong>Orçamentos e serviços</strong><p>Prepare propostas e ordens de serviço com os itens do seu catálogo.</p></div><div><Icon name="shield" /><strong>Você mantém o controle</strong><p>A assistente respeita os acessos e não transmite notas, gera boletos ou envia mensagens por conta própria.</p></div></section>
    {config?.canConfigure && <AssistantConnection config={config} request={request} onConnected={() => setRevision(value => value + 1)} />}
  </div>;
}

function ProposalReview({ proposal, request, role }: { proposal: Proposal; request: ReturnType<typeof useRegistrationRequest>; role: PageAccess["role"] }) {
  const { intent } = proposal, initial = proposal.customers.length === 1 ? proposal.customers[0] : undefined;
  const [customerId, setCustomerId] = useState(initial?.id ?? ""), [serviceId, setServiceId] = useState("");
  const [amount, setAmount] = useState(intent.amount?.replace(".", ",") ?? ""), [description, setDescription] = useState(intent.description ?? ""), [name, setName] = useState(intent.customerName ?? intent.customerQuery ?? "");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), applying = useRef(false);
  const isInvoice = intent.action === "PREPARE_SERVICE_INVOICE", isOrder = intent.action === "PREPARE_QUOTE" || intent.action === "PREPARE_SERVICE_ORDER";
  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (applying.current) return; if (new Date(proposal.expiresAt) <= new Date()) { setError("Este pedido expirou. Faça uma nova preparação."); return; }
    applying.current = true; setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    try {
      if (isInvoice) {
        const row = await request<{ id: string }>("invoices", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": proposal.requestKey }, body: JSON.stringify({ customerId, serviceId: serviceId || null, amount: amountValue(amount), serviceDescription: description }) });
        window.location.hash = "notas-fiscais?" + new URLSearchParams({ tipo: "servico", nova: "avulsa", nota: row.id, competencia: String(data.get("date")) });
      } else if (isOrder) {
        await request("commercial/orders", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": proposal.requestKey }, body: JSON.stringify({ kind: intent.action === "PREPARE_QUOTE" ? "QUOTE" : "SERVICE_ORDER", order: { customerId, note: description, dueOn: String(data.get("date") || "") || null, items: [{ type: "SERVICE", id: serviceId, quantity: 1, price: amountValue(amount) }] } }) });
        window.location.hash = intent.action === "PREPARE_QUOTE" ? "orcamentos" : "ordens-servico";
      } else if (intent.action === "CREATE_CUSTOMER") {
        await request("customers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, federalTaxId: String(data.get("document")) }) });
        window.location.hash = "clientes";
      }
    } catch (error) { setError(error instanceof Error && !(error instanceof RegistrationError) ? error.message : failure(error)); }
    finally { setBusy(false); applying.current = false; }
  }
  const canCreate = intent.action === "CREATE_CUSTOMER" ? ["OWNER", "ADMIN"].includes(role) : ["OWNER", "ADMIN", "OPERATOR"].includes(role);
  return <section className="registry-card assistant-review"><span className="assistant-eyebrow">CONFERÊNCIA DO PEDIDO</span><h2>{titles[intent.action] ?? "Conferir pedido"}</h2>
    {error && <p role="alert" className="registry-error">{error}</p>}
    {intent.action === "UNSUPPORTED" ? <p>Este comando não está disponível para seu perfil ou exige uma conferência manual. A assistente prepara notas de serviço, orçamentos, ordens de serviço e cadastros, ou abre a área correspondente para você continuar.</p> : intent.action === "OPEN_PAGE" ? <><p>Abrir a área solicitada não altera dados nem envia documentos.</p><a className="button" href={"#" + intent.page + (intent.page === "notas-fiscais" && intent.month ? "?mes=" + encodeURIComponent(intent.month) : "")}>Abrir área solicitada<Icon name="arrow" /></a></> : <form className="record-form" onSubmit={apply}>
      <fieldset disabled={busy || !canCreate}>
        {intent.action === "CREATE_CUSTOMER" ? <><label>Nome do cliente<input value={name} onChange={e => setName(e.target.value)} required maxLength={160} /></label><label>CPF ou CNPJ<DocumentInput name="document" defaultValue={intent.document ?? ""} required /></label></> : <>
          <CatalogPicker request={request} resource="customers" label="Cliente do pedido" value={customerId} initial={initial} onChange={customer => setCustomerId(customer?.id ?? "")} />
          {proposal.customers.length !== 1 && <p>Confirme o cliente correto. A assistente não escolhe entre nomes semelhantes.</p>}
          <CatalogPicker request={request} resource="services" label={isOrder ? "Serviço do catálogo" : "Serviço fiscal (opcional)"} value={serviceId} required={isOrder} onChange={service => {
            setServiceId(service?.id ?? ""); if (service && !amount && service.defaultAmount) setAmount(service.defaultAmount.replace(".", ","));
          }} />
          <label>{isOrder ? "Observações e descrição solicitada" : "Descrição do serviço"}<textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} maxLength={2000} required={isInvoice} /></label>
          <div className="assistant-review-grid"><label>Valor (R$)<input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" required maxLength={18} /></label><DateInput label={isInvoice ? "Competência (data da prestação)" : "Validade / prazo (opcional)"} name="date" defaultValue={intent.date ?? ""} required={isInvoice} /></div>
          {initial && <p>Documento do cliente sugerido: <strong>{formatDocument(initial.federalTaxId)}</strong>. Confira a seleção acima.</p>}
        </>}
        <label className="assistant-confirm"><input type="checkbox" required />Conferi os dados. Autorizo {isInvoice ? "salvar a preparação e abrir a revisão da DPS, sem transmitir a nota" : isOrder ? "criar este documento interno, sem enviar ao cliente ou gerar cobrança" : "cadastrar este cliente na minha empresa"}.</label>
      </fieldset>
      <button type="submit" disabled={busy || !canCreate || (isInvoice || isOrder) && !customerId || isOrder && !serviceId}>{busy ? "Preparando…" : isInvoice ? "Preparar e abrir revisão da DPS" : isOrder ? "Confirmar preparação" : "Confirmar cadastro"}</button>
      <p className="assistant-fine-print">A emissão fiscal é uma etapa posterior e exige os dados fiscais e a confirmação no fluxo de emissão. Nenhuma nota ou cobrança é transmitida por esta confirmação.</p>
    </form>}
  </section>;
}

function AssistantConnection({ config, request, onConnected }: { config: Config; request: ReturnType<typeof useRegistrationRequest>; onConnected: () => void }) {
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [apiKey, setApiKey] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [success, setSuccess] = useState(false);
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return; setBusy(true); setError(""); setSuccess(false);
    try {
      const form = new FormData(event.currentTarget);
      await request("assistant/connection", { method: "PUT", headers: { "Content-Type": "application/json", "If-Match": `"${config.version ?? "missing"}"` }, body: JSON.stringify({ apiKey, model: String(form.get("model")), shareWithSubscribers: true }) });
      setApiKey(""); setSuccess(true); onConnected();
    } catch (error) { setError(failure(error)); } finally { setBusy(false); }
  }
  async function disconnect() {
    if (busy || !confirmDisconnect) return; setBusy(true); setError("");
    try { await request("assistant/connection", { method: "DELETE", headers: { "If-Match": `"${config.version}"` } }); setApiKey(""); setConfirmDisconnect(false); setSuccess(false); onConnected(); }
    catch (error) { setError(failure(error)); } finally { setBusy(false); }
  }
  return <details className="registry-card assistant-connection" open={!config.configured || success}><summary>Configurar IA da plataforma · acesso de proprietária</summary>
    <p>A chave da API é diferente da senha do chat. Você configura uma chave da plataforma para atender às empresas assinantes; o uso é cobrado na conta da OpenAI conforme seu plano de API. Há limite de 100 pedidos por empresa a cada 24 horas e 30 a cada 15 minutos.</p>
    <ol><li>Acesse a <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">área de chaves da OpenAI</a>, crie uma conta/projeto e configure o faturamento conforme necessário.</li><li>Crie uma chave com acesso a Responses e leitura do modelo. Cole somente no campo abaixo.</li><li>Valide a conexão. A chave será cifrada no cofre; funcionários não conseguem vê-la.</li></ol>
    {error && <p className="registry-error" role="alert">{error}</p>}{success && <p className="registry-notice" role="status">Conexão de IA salva. Você já pode preparar um pedido.</p>}
    {config.connectionEditable ? <form className="record-form" autoComplete="off" onSubmit={connect}><label>Chave da API da OpenAI<input name="assistant_api_key" type="password" autoComplete="off" value={apiKey} onChange={e => setApiKey(e.target.value)} required minLength={20} maxLength={512} spellCheck={false} /></label><label>Modelo compatível com respostas estruturadas<input name="model" defaultValue={config.model} required maxLength={80} /></label><label className="assistant-confirm"><input type="checkbox" required />Autorizo usar esta conexão nos pedidos das empresas assinantes, com cobrança de uso na minha conta de API.</label><button disabled={busy}>{busy ? "Validando…" : "Validar e conectar IA"}</button></form> : <p>A conexão por este formulário depende do cofre do servidor. Chaves configuradas diretamente no Render são gerenciadas no Render.</p>}
    {config.configured && config.source === "PLATFORM" && config.version !== "missing" && <div className="record-form"><label className="assistant-confirm"><input type="checkbox" checked={confirmDisconnect} onChange={e => setConfirmDisconnect(e.target.checked)} />Quero desconectar a IA e interromper novos pedidos pela conexão da plataforma.</label><button type="button" className="button-secondary" disabled={busy || !confirmDisconnect} onClick={() => void disconnect()}>Desconectar IA da plataforma</button></div>}
  </details>;
}
