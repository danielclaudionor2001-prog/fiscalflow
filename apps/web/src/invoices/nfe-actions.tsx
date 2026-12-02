import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage, RegistrationError, useRegistrationRequest, useRegistrationResponse, type PageAccess } from "../registrations/api";
import { timestampLabel } from "../format";

type Kind = "CANCEL" | "CCE" | "VOID";
type Action = { id: string; kind: Kind; status: string; series: number; first: number; last: number; sequence: number; year: number; updatedAt: string;
  protocol?: string; responseCode?: string; responseReason?: string; attemptedAt?: string; explanation?: string };
const kinds = { CANCEL: "Cancelamento", CCE: "Carta de correção", VOID: "Inutilização de numeração" };
const statuses: Record<string, string> = { DRAFT: "Preparado · sem envio", SIGNED: "Assinado · revisar", PENDING: "Consulta necessária", INDETERMINATE: "Resultado não confirmado", REGISTERED: "Registrado em homologação", REJECTED: "Rejeitado em homologação" };
const actionErrors: Record<string, string> = {
  "nfe-production-disabled": "O envio real está bloqueado no servidor. Preparar e assinar não transmite este evento.",
  "nfe-production-not-released": "A empresa não possui liberação válida de NF-e de produção. Confira a liberação e o A1 antes do primeiro envio.",
  "nfe-range-reserved": "A faixa já contém uma NF-e ou uma reserva de inutilização. Confira a série e os números antes de continuar.",
  "nfe-invalid-range": "Confira o ano e a série. A faixa deve ser crescente, com no máximo 10.000 números, sem números de produção.",
  "nfe-action-not-allowed": "Este evento não pode ser preparado ou enviado na situação atual. Confira se a NF-e está autorizada em homologação e se já existe cancelamento.",
  "nfe-changed": "O evento mudou. Feche e abra novamente a revisão antes de continuar.",
  "nfe-idempotency-conflict": "Esta preparação já foi usada com outros dados. Abra uma nova preparação e confira o histórico.",
  "nfe-invalid-action-schema": "O XML do evento não passou na validação oficial. Confira os dados antes de assinar.",
  "nfe-homologation-disabled": "O envio de homologação está desligado. Você pode preparar, assinar e baixar a prévia do evento.",
  "valid-certificate-required": "Cadastre um A1 vigente da própria empresa em Certificados.",
  "certificate-changed": "O A1 mudou. Antes do primeiro envio, assine novamente com o certificado atual.",
};
const message = (error: unknown) => error instanceof RegistrationError && error.code && actionErrors[error.code] || errorMessage(error);
export function NfeActionsPanel({ access, transmissionEnabled, lookupEnabled = transmissionEnabled, onChange, documents, production = false }: { production?: boolean; access: PageAccess; transmissionEnabled: boolean; lookupEnabled?: boolean;
  onChange: () => void; documents: { id: string; number: number; series: number; status: string }[] }) {
  const prefix = production ? "nfe-production" : "nfe-homologation";
  const statusLabel = (status: string) => production ? (statuses[status] ?? status).replace(" em homologação", "") : statuses[status] ?? status;
  const request = useRegistrationRequest(access.organizationId, access.endSession), response = useRegistrationResponse(access.organizationId, access.endSession);
  const [items, setItems] = useState<Action[]>([]), [page, setPage] = useState(1), [total, setTotal] = useState(0), [reload, setReload] = useState(0);
  const [kind, setKind] = useState<Kind | "">(""), [selected, setSelected] = useState<string>(), [detail, setDetail] = useState<Action>();
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [confirm, setConfirm] = useState(false);
  const key = useRef(crypto.randomUUID()), canManage = access.role === "OWNER";
  const fiscalYear = Number(new Intl.DateTimeFormat("en", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date()));
  useEffect(() => { const abort = new AbortController(); request<{ items: Action[]; total: number }>(`${prefix}/actions?page=${page}&limit=20`, { signal: abort.signal })
    .then((data) => { if (!abort.signal.aborted) { setItems(data.items); setTotal(data.total); } }).catch((e) => { if (!abort.signal.aborted) setError(message(e)); }); return () => abort.abort(); }, [request, reload, page]);
  useEffect(() => { setDetail(undefined); setConfirm(false); if (!selected) return; const abort = new AbortController(); request<Action>(`${prefix}/actions/${encodeURIComponent(selected)}`, { signal: abort.signal })
    .then((data) => { if (!abort.signal.aborted) setDetail(data); }).catch((e) => { if (!abort.signal.aborted) setError(message(e)); }); return () => abort.abort(); }, [request, selected, reload]);
  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!kind || busy) return; setBusy(true); setError(""); const form = new FormData(event.currentTarget);
    const input = { kind, idempotencyKey: key.current, explanation: form.get("explanation"), ...(kind === "VOID" ? { year: Number(form.get("year")), series: Number(form.get("series")), first: Number(form.get("first")), last: Number(form.get("last")) } : { documentId: form.get("documentId"), ...(kind === "CCE" && { confirmLegalLimits: true }) }) };
    try { const row = await request<Action>(prefix + "/actions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      setKind(""); setSelected(row.id); setPage(1); setReload((v) => v + 1); onChange();
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function act(operation: "sign" | "submit" | "reconcile") {
    if (!detail || busy || operation === "submit" && !confirm) return; setBusy(true); setError("");
    try { await request(`${prefix}/actions/${encodeURIComponent(detail.id)}/${operation}`, { method: "POST", headers: { "Content-Type": "application/json", "If-Match": `"${detail.updatedAt}"` }, body: JSON.stringify(operation === "submit" ? production ? { confirmProduction: true } : { confirmHomologation: true } : {}) }); setReload((v) => v + 1); setConfirm(false); onChange(); }
    catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function download() {
    if (!detail || busy) return; setBusy(true); setError("");
    try { const result = await response(`${prefix}/actions/${encodeURIComponent(detail.id)}/xml`), url = URL.createObjectURL(await result.blob());
      const a = document.createElement("a"); a.href = url; a.download = `NF-e-${detail.kind}-${detail.id}-${production ? "producao" : "homologacao"}.xml`; document.body.append(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const authorized = documents.filter((row) => row.status === "AUTHORIZED");
  return <section className="registry-card nfe-actions" aria-labelledby="nfe-actions-title"><div className="nfe-section-heading"><div><span className="certificate-eyebrow">{production ? "EVENTOS DA NF-e DE PRODUÇÃO" : "CICLO DE TESTES · SEM VALOR FISCAL"}</span><h2 id="nfe-actions-title">{production ? "Cancelamento, correção e numeração" : "Eventos de homologação"}</h2><p>{production ? "Prepare e revise eventos da NF-e. O envio exige liberação e confirmação individual. Cancelamento e correção obedecem aos prazos e limites da SEFAZ." : "Prepare, revise e acompanhe cancelamentos, cartas de correção e inutilizações somente do ambiente de testes."}</p></div><button type="button" className="button-secondary" disabled={busy} onClick={() => { setError(""); setReload((v) => v + 1); }}>Atualizar eventos</button></div>
    {error && <p className="registry-error" role="alert">{error}</p>}
    {canManage && <div className="record-actions">{(Object.keys(kinds) as Kind[]).map((value) => <button type="button" className="button-secondary" key={value} disabled={busy || value !== "VOID" && !authorized.length} onClick={() => { key.current = crypto.randomUUID(); setKind(value); setSelected(undefined); setError(""); }}>Preparar {kinds[value].toLowerCase()}</button>)}</div>}
    {canManage && !authorized.length && <p>Cancelamento e carta de correção exigem uma NF-e autorizada no ambiente selecionado, na página atual do histórico.</p>}
    {kind && <form className="record-form" onSubmit={prepare}><h3>{kinds[kind]} · preparar sem enviar</h3>
      {kind === "VOID" ? <><p>{production ? "A faixa de produção ficará reservada. Confira os números que não foram utilizados em nenhum outro emissor antes de preparar." : "A faixa informada fica reservada para este teste e não poderá ser usada para preparar outras NF-e. Não informe números de produção."}</p><div className="nfe-form-grid">
        <label>Ano<input name="year" type="number" min={2026} max={fiscalYear} defaultValue={fiscalYear} required /></label><label>{production ? "Série de produção" : "Série de teste"}<input name="series" type="number" min={0} max={889} required /></label>
        <label>Número inicial<input name="first" type="number" min={1} max={999999999} required /></label><label>Número final<input name="last" type="number" min={1} max={999999999} required /></label></div></> :
        <label>{production ? "NF-e autorizada em produção" : "NF-e autorizada em homologação"}<select name="documentId" required defaultValue=""><option value="">Selecione</option>{authorized.map((row) => <option key={row.id} value={row.id}>NF-e {row.number} · Série {row.series}</option>)}</select></label>}
      <label>{kind === "CCE" ? "Texto completo da correção" : "Justificativa"}<textarea name="explanation" minLength={15} maxLength={kind === "CCE" ? 1000 : 255} rows={4} required /></label>
      {kind === "CCE" && <label className="nfe-consent"><input type="checkbox" required />A correção não altera impostos, valores, quantidades, identidade do remetente/destinatário nem datas de emissão/saída. O texto consolida todas as correções anteriores.</label>}
      <div className="record-actions"><button disabled={busy}>Preparar evento · sem enviar</button><button type="button" className="button-secondary" disabled={busy} onClick={() => setKind("")}>Cancelar preparação</button></div>
    </form>}
    {detail && <div className="nfe-action-review"><h3>{kinds[detail.kind]} · {statusLabel(detail.status)}</h3><dl className="record-details"><dt>{production ? "Referência da NF-e" : "Referência de teste"}</dt><dd>{detail.year} · Série {detail.series} · {detail.first === detail.last ? `NF-e ${detail.first}` : `Números ${detail.first} a ${detail.last}`}{detail.kind === "CCE" && ` · Correção ${detail.sequence}`}</dd><dt>Texto para conferência</dt><dd className="nfe-action-text">{detail.explanation}</dd>{detail.protocol && <><dt>{production ? "Protocolo do evento" : "Protocolo de homologação"}</dt><dd>{detail.protocol}</dd></>}</dl>
      {detail.responseReason && <p role="status">{detail.responseCode} · {detail.responseReason}</p>}
      <div className="record-actions"><button type="button" className="button-secondary" disabled={busy} onClick={() => void download()}>Baixar XML do evento</button>
        {canManage && ["DRAFT", "SIGNED"].includes(detail.status) && !detail.attemptedAt && <button type="button" disabled={busy} onClick={() => void act("sign")}>Assinar evento · sem enviar</button>}
        {canManage && lookupEnabled && detail.kind !== "VOID" && ["SIGNED", "PENDING", "INDETERMINATE"].includes(detail.status) && <button type="button" className="button-secondary" disabled={busy} onClick={() => void act("reconcile")}>Consultar evento · sem reenviar</button>}
        <button type="button" className="button-secondary" onClick={() => setSelected(undefined)}>Fechar evento</button></div>
      {canManage && transmissionEnabled && detail.status === "SIGNED" && !detail.attemptedAt && <div className="nfe-send-confirm"><label className="nfe-consent"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} disabled={busy} />{production ? "Conferi os dados e autorizo somente este evento em produção, com efeitos fiscais." : "Conferi os dados e autorizo somente este evento em homologação."}</label><button type="button" disabled={busy || !confirm} onClick={() => void act("submit")}>{production ? "Enviar somente este evento em produção" : "Enviar evento somente para homologação"}</button></div>}
      {detail.kind === "VOID" && detail.attemptedAt && detail.status === "INDETERMINATE" && <p className="registry-notice">Confira a inutilização no portal da SEFAZ. Este sistema não repetirá a solicitação e não considera a faixa inutilizada sem protocolo confirmado.</p>}
    </div>}
    <div className="nfe-test-list">{items.map((item) => <button type="button" className="nfe-test-row" key={item.id} disabled={busy} onClick={() => { setSelected(item.id); setKind(""); }}><span><strong>{kinds[item.kind]} · Série {item.series} · {item.first}{item.last !== item.first && ` a ${item.last}`}</strong><small>{timestampLabel(item.updatedAt)}</small></span><span>{statusLabel(item.status)}</span></button>)}</div>
    {!items.length && <p>{production ? "Nenhum evento de produção preparado." : "Nenhum evento de teste preparado."}</p>}
    {(page > 1 || page * 20 < total) && <div className="record-actions"><button type="button" disabled={busy || page === 1} onClick={() => setPage((v) => v - 1)}>Eventos anteriores</button><span>Página {page}</span><button type="button" disabled={busy || page * 20 >= total} onClick={() => setPage((v) => v + 1)}>Próximos eventos</button></div>}
  </section>;
}
