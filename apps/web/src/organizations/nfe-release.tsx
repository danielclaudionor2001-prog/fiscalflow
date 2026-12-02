import { useEffect, useState, type FormEvent } from "react";
import { errorMessage, useRegistrationRequest, type PageAccess } from "../registrations/api";

type Release = { released: boolean; localReady: boolean; homologated: boolean; accreditationReference: string | null;
  homologations: { id: string; number: number; series: number; protocol: string }[] };

export function NfeCompanyRelease({ access, company, close }: { access: Pick<PageAccess, "organizationId" | "endSession">;
  company: { id: string; legalName: string }; close: () => void }) {
  const request = useRegistrationRequest(access.organizationId, access.endSession);
  const [view, setView] = useState<Release>(), [error, setError] = useState(""), [busy, setBusy] = useState(false), [reload, setReload] = useState(0);
  const path = `platform/companies/${encodeURIComponent(company.id)}/nfe-production`;
  useEffect(() => {
    const abort = new AbortController();
    request<Release>(path, { signal: abort.signal }).then(setView).catch(e => { if (!abort.signal.aborted) setError(errorMessage(e)); });
    return () => abort.abort();
  }, [request, path, reload]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !view) return;
    const form = new FormData(event.currentTarget); setBusy(true); setError("");
    try {
      await request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(view.released ? { enabled: false } : {
        enabled: true, accredited: true, pafReviewed: true, taxesReviewed: true,
        homologationDocumentId: form.get("homologation"), accreditationReference: form.get("reference"),
      }) });
      setView(undefined); setReload(v => v + 1);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }
  return <section className="registry-card record-form" aria-labelledby="nfe-release-title">
    <h2 id="nfe-release-title">Liberação de NF-e de produtos</h2><strong>{company.legalName}</strong>
    <p>Esta permissão é separada da NFS-e de serviços. Não cria nem transmite notas. O bloqueio geral de produção no servidor também precisa estar liberado antes do primeiro envio.</p>
    {error && <p className="registry-error" role="alert">{error}</p>}
    {!view && !error && <p role="status">Conferindo cadastro e homologação…</p>}
    {view && <form className="record-form" onSubmit={save}>
      <p><strong>{view.released ? "Liberação registrada" : "Emissão bloqueada"}</strong> · {view.localReady ? "Cadastro e A1 completos" : "Há pendências no cadastro ou no A1"}</p>
      {view.accreditationReference && <p>Conferência registrada: {view.accreditationReference}</p>}
      {!view.released && <>
        <label>NF-e autorizada na homologação da própria empresa<select name="homologation" required disabled={busy || !view.homologations.length}><option value="">Selecione a autorização conferida</option>{view.homologations.map(note => <option key={note.id} value={note.id}>NF-e {note.number} · Série {note.series} · Protocolo {note.protocol}</option>)}</select></label>
        {!view.homologations.length && <p>Primeiro conclua uma autorização de NF-e em homologação com o A1 desta empresa. Status de serviço 107 não substitui esse teste.</p>}
        <label>Referência da conferência com o responsável / contador<textarea name="reference" minLength={10} maxLength={500} required disabled={busy} placeholder="Data, responsável e referência da consulta ao portal da SEFAZ da UF (SAT em SC). Não inclua senhas ou chaves." /></label>
        <label><input type="checkbox" required disabled={busy} />Confirmei a inscrição estadual e o credenciamento para NF-e de produção no SAT/SC com o responsável.</label>
        <label><input type="checkbox" required disabled={busy} />Conferi a aplicabilidade de PAF-NFC-e. Este módulo não emite NFC-e modelo 65 nem implementa PAF-NFC-e.</label>
        <label><input type="checkbox" required disabled={busy} />A operação, os produtos, a numeração e os tributos foram revisados e a homologação foi conferida.</label>
      </>}
      <div className="record-actions"><button disabled={busy || !view.released && (!view.localReady || !view.homologations.length)}>{busy ? "Salvando…" : view.released ? "Bloquear emissão de NF-e" : "Confirmar liberação de NF-e desta empresa"}</button><button type="button" className="button-secondary" disabled={busy} onClick={close}>Fechar</button></div>
    </form>}
  </section>;
}
