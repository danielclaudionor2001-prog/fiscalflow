import { useCallback, useEffect, useState } from "react";
import { automaticMessages } from "./automatic-schedules";
import { RegistrationError, errorMessage } from "../registrations/api";

type Row = { id: string; customerName: string; contractName: string; amount: string; serviceDescription: string; status: string; reason?: string; invoiceId?: string;
  fiscalData?: { serie: string; cLocPrestacao: string; cTribNac: string; cTribMun?: string; cNBS?: string; opSimpNac: string; tpRetISSQN: string; totTrib: { pTotTribSN?: string; pTotTrib?: { pTotTribFed: string; pTotTribEst: string; pTotTribMun: string }; indTotTrib?: string } } };
type Preview = { period: string; competence: string; count: number; total: string; blocked: number; reviewHash: string; items: Row[] };
type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
const labels: Record<string, string> = { READY: "Pronta para emissão", CHECK_REQUIRED: "Conferência necessária", QUEUED: "Na fila", PROCESSING: "Em processamento", PENDING: "Aguardando SEFIN", AUTHORIZED: "Nota autorizada", REJECTED: "Rejeitada", BLOCKED: "Bloqueada" };
const messages: Record<string, string> = { ...automaticMessages,
  "monthly-batch-possible-duplicate": "Há uma nota autorizada ou em processamento para este cliente, serviço e valor no mês. Confira antes de emitir outra.",
  "monthly-batch-changed": "O lote mudou desde a revisão. Confira novamente os itens e o total antes de autorizar.",
  "monthly-batch-empty": "Nenhuma mensalidade nova está pronta. Confira os resultados e as pendências abaixo.",
  "monthly-batch-limit": "Este lote excede o limite de 200 contratos. Entre em contato com o suporte para dividir a conferência.",
};
const message = (e: unknown) => e instanceof RegistrationError && e.code && messages[e.code] || errorMessage(e);
const money = (value: string) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value));
export function MonthlyBatchPanel({ request, close, saved, kind = "MENSALIDADE" }: { request: Request; close: () => void; saved: () => void; kind?: "MENSALIDADE" | "MODERNIZACAO" }) {
  const modernization = kind === "MODERNIZACAO", noun = modernization ? "modernizações" : "mensalidades";
  const path = "schedules/monthly-production-batch";
  const [preview, setPreview] = useState<Preview>(), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [confirmed, setConfirmed] = useState(false);
  const refresh = useCallback(async () => { setConfirmed(false); setPreview(undefined); try { setPreview(await request<Preview>(path + (modernization ? "?kind=MODERNIZACAO" : ""))); } catch (e) { setError(message(e)); } }, [request, modernization]);
  useEffect(() => { void refresh(); }, [refresh]);
  async function submit() {
    if (!preview || !confirmed || busy) return; setBusy(true); setError("");
    try {
      const result = await request<{ queued: number; total: string }>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ period: preview.period, reviewHash: preview.reviewHash, confirmMonthlyProduction: true, ...(modernization && { kind }) }) });
      setNotice(`${result.queued} ${noun}, no total de ${money(result.total)}, autorizadas e colocadas na fila. Acompanhe a confirmação de cada nota abaixo.`); saved();
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); await refresh(); }
  }
  return <section className="registry-card monthly-batch" aria-labelledby="monthly-batch-title"><span className="schedules-eyebrow">NFS-e · PRODUÇÃO · CONFERÊNCIA DO LOTE</span><h2 id="monthly-batch-title">{modernization ? "Modernizações deste mês" : "Mensalidades deste mês"}</h2>
    <p>Esta autorização vale somente para a competência exibida. As programações dos próximos meses continuam com a configuração atual.</p>
    {error && <p className="registry-error" role="alert">{error}</p>}{notice && <p className="registry-notice" role="status">{notice}</p>}
    {!preview && !error && <p role="status">Conferindo contratos, A1, dados fiscais e notas já registradas…</p>}
    {preview && <><dl className="record-details"><dt>Competência</dt><dd>{preview.competence.split("-").reverse().join("/")}</dd><dt>Notas novas prontas</dt><dd>{preview.count}</dd><dt>Total das notas novas</dt><dd><strong>{money(preview.total)}</strong></dd><dt>Contratos com pendência cadastral</dt><dd>{preview.blocked}</dd></dl>
      <p role="status">{["AUTHORIZED", "QUEUED", "PROCESSING", "PENDING", "REJECTED", "BLOCKED"].map(status => `${labels[status]}: ${preview.items.filter(item => item.status === status).length}`).join(" · ")}</p>
      <p>Notas com execução já registrada não são recriadas. Retornos incertos ficam em consulta; o sistema não repete o envio da mesma DPS.</p>
      <div className="monthly-batch-scroll"><table><thead><tr><th>Cliente / contrato</th><th>Valor</th><th>Situação</th><th>Descrição e dados fiscais</th></tr></thead><tbody>{preview.items.map((item) => <tr key={item.id}><td><strong>{item.contractName || item.customerName}</strong>{item.contractName && <small>{item.customerName}</small>}</td><td>{money(item.amount)}</td><td>{labels[item.status] ?? item.status}{item.reason && <p>{messages[item.reason] ?? "Confira os dados cadastrais e fiscais desta mensalidade."}</p>}</td><td><details><summary>Conferir</summary><p>{item.serviceDescription}</p>{item.fiscalData && <dl><dt>Série</dt><dd>{item.fiscalData.serie}</dd><dt>Código nacional / municipal</dt><dd>{item.fiscalData.cTribNac} / {item.fiscalData.cTribMun || "Não informado"}</dd><dt>NBS</dt><dd>{item.fiscalData.cNBS || "Não informado"}</dd><dt>Simples Nacional / retenção de ISS</dt><dd>{item.fiscalData.opSimpNac} / {item.fiscalData.tpRetISSQN}</dd><dt>Tributos aproximados</dt><dd>{JSON.stringify(item.fiscalData.totTrib)}</dd></dl>}</details></td></tr>)}</tbody></table></div>
      {preview.count > 0 && <div className="monthly-batch-consent"><label><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={busy} />Conferi as {preview.count} {noun} prontas, descrições, clientes, valores e dados fiscais. Autorizo emitir essas NFS-e reais, totalizando {money(preview.total)}, somente nesta competência.</label><button type="button" disabled={!confirmed || busy} onClick={() => void submit()}>{busy ? "Registrando autorização…" : `Autorizar e emitir ${preview.count} ${noun} deste mês`}</button></div>}
    </>}
    <div className="record-actions"><button type="button" className="button-secondary" disabled={busy} onClick={() => { setError(""); void refresh(); }}>Atualizar conferência e resultados</button><button type="button" className="button-secondary" disabled={busy} onClick={close}>Fechar lote</button><a className="button button-secondary" href="#notas-fiscais">Ver notas fiscais e PDFs</a></div>
  </section>;
}
