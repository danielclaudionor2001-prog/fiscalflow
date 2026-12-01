import { useCallback, useEffect, useState } from "react";
import { civilDateLabel, timestampLabel } from "../format";
import { automaticMessages } from "./automatic-schedules";
import { RegistrationError, errorMessage } from "../registrations/api";

type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
type Row = { id: string; customerName: string; contractName: string; amount: string; serviceDescription: string; previousMonthDescription: boolean; status: string; reason?: string;
  fiscalData?: { serie: string; cLocPrestacao: string; cTribNac: string; cTribMun?: string; cNBS?: string; opSimpNac: string; tpRetISSQN: string; totTrib: unknown } };
type Preview = { period: string; competence: string; nextRunAt: string; count: number; total: string; blocked: number; enabled: number; reviewHash: string; items: Row[] };
const money = (value: string) => Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const messages: Record<string, string> = { ...automaticMessages,
  "monthly-batch-changed": "A programação mudou desde a conferência. Revise os dados e autorize novamente.",
  "monthly-batch-empty": "Nenhuma mensalidade nova está pronta para ativar. Confira as ativas e as pendências.",
  "monthly-batch-limit": "A conferência permite até 200 contratos por vez. Entre em contato com o suporte.",
  "automatic-future-period-required": "O início da programação precisa ser posterior ao mês atual. Atualize a conferência.",
};
const message = (error: unknown) => error instanceof RegistrationError && error.code && messages[error.code] || errorMessage(error);

export function FutureMonthlyBatchPanel({ request, close, saved }: { request: Request; close: () => void; saved: () => void }) {
  const [preview, setPreview] = useState<Preview>(), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false);
  const path = "schedules/monthly-automatic-batch";
  const refresh = useCallback(async () => {
    setConfirmed(false); setPreview(undefined);
    try { setPreview(await request<Preview>(path)); } catch (failure) { setError(message(failure)); }
  }, [request]);
  useEffect(() => { void refresh(); }, [refresh]);
  async function activate() {
    if (!preview || !confirmed || busy) return;
    setBusy(true); setError("");
    try {
      const result = await request<{ activated: number; total: string; nextRunAt: string }>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ period: preview.period, reviewHash: preview.reviewHash, confirmAutomaticProduction: true }) });
      setNotice(`${result.activated} mensalidades ativadas, total mensal de ${money(result.total)}. Primeira emissão: ${timestampLabel(result.nextRunAt)}. Nenhuma nota foi criada ou enviada agora.`);
      saved();
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); await refresh(); }
  }
  return <section className="registry-card monthly-batch" aria-labelledby="future-monthly-title">
    <span className="schedules-eyebrow">NFS-e · PROGRAMAÇÃO FUTURA</span><h2 id="future-monthly-title">Ativar próximas mensalidades</h2>
    <p>Emissão automática todo dia 1, às 8h de Brasília, a partir do próximo mês. A competência será o mês da emissão. Esta ativação não cria nem envia notas agora.</p>
    {error && <p role="alert" className="registry-error">{error}</p>}{notice && <p role="status" className="registry-notice">{notice}</p>}
    {!preview && !error && <p role="status">Conferindo mensalidades, descrições, dados fiscais e certificado…</p>}
    {preview && <>
      <dl className="record-details"><div><dt>Primeira emissão</dt><dd>{timestampLabel(preview.nextRunAt)}</dd></div><div><dt>Primeira competência</dt><dd>{civilDateLabel(preview.competence)}</dd></div><div><dt>Mensalidades prontas para ativar</dt><dd>{preview.count}</dd></div><div><dt>Valor mensal a ativar</dt><dd>{money(preview.total)}</dd></div><div><dt>Pendências cadastrais</dt><dd>{preview.blocked}</dd></div></dl>
      <p role="status">Automáticas ativas a partir desta competência: {preview.enabled}</p>
      <p>A descrição abaixo é a prévia da primeira emissão. Os contratos marcados com mês anterior atualizam essa referência por extenso a cada mês. Você pode pausar a programação; mudanças no cliente, serviço, valor ou dados fiscais exigem nova autorização.</p>
      <div className="monthly-batch-scroll"><table><thead><tr><th>Cliente / contrato</th><th>Valor mensal</th><th>Situação</th><th>Descrição e dados fiscais</th></tr></thead><tbody>{preview.items.map(item => <tr key={item.id}>
        <td><strong>{item.contractName || item.customerName}</strong>{item.contractName && <small>{item.customerName}</small>}</td><td>{money(item.amount)}</td><td>{item.status === "READY" ? "Pronta para agendar" : item.status === "ENABLED" ? "Automática ativa" : "Conferência necessária"}{item.reason && <p>{messages[item.reason] ?? "Confira os dados fiscais deste contrato."}</p>}</td>
        <td><details><summary>Conferir</summary><p>{item.serviceDescription}</p><p>{item.previousMonthDescription ? "Mês anterior atualizado automaticamente" : "Descrição fixa"}</p>{item.fiscalData && <dl><dt>Série</dt><dd>{item.fiscalData.serie}</dd><dt>Código nacional / municipal</dt><dd>{item.fiscalData.cTribNac} / {item.fiscalData.cTribMun || "Não informado"}</dd><dt>NBS</dt><dd>{item.fiscalData.cNBS || "Não informado"}</dd><dt>Município da prestação</dt><dd>{item.fiscalData.cLocPrestacao}</dd><dt>Simples / retenção de ISS</dt><dd>{item.fiscalData.opSimpNac} / {item.fiscalData.tpRetISSQN}</dd><dt>Tributos aproximados</dt><dd>{JSON.stringify(item.fiscalData.totTrib)}</dd></dl>}</details></td>
      </tr>)}</tbody></table></div>
      {preview.count > 0 && <div className="monthly-batch-consent"><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />Conferi as {preview.count} mensalidades, clientes, descrições, valores e dados fiscais. Autorizo emitir automaticamente todo dia 1, às 8h de Brasília, a partir de {civilDateLabel(preview.competence)}, no total mensal atual de {money(preview.total)}, sem revisão a cada mês.</label><button type="button" disabled={busy || !confirmed} onClick={() => void activate()}>{busy ? "Ativando programação…" : `Ativar emissão automática de ${preview.count} mensalidades`}</button></div>}
    </>}
    <div className="record-actions"><button type="button" className="button-secondary" disabled={busy} onClick={() => { setError(""); void refresh(); }}>Atualizar programação</button><button type="button" className="button-secondary" disabled={busy} onClick={close}>Fechar programação</button></div>
  </section>;
}
