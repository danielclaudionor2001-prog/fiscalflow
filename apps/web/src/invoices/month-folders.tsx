import { useEffect, useState } from "react";
import { useRegistrationRequest, type PageAccess } from "../registrations/api";
import { Icon } from "../ui";
import "./month-folders.css";

type Folder = { month: string; count: number; amount?: string };
export function InvoiceMonthFolders({ organizationId, endSession, path, value, onChange, revision = 0, includesPreparations = false }:
  Pick<PageAccess, "organizationId" | "endSession"> & { path: string; value?: string; onChange: (month?: string) => void; revision?: number; includesPreparations?: boolean }) {
  const request = useRegistrationRequest(organizationId, endSession);
  const [items, setItems] = useState<Folder[]>([]), [year, setYear] = useState(""), [error, setError] = useState(false);
  useEffect(() => {
    const abort = new AbortController(); setError(false);
    request<{ items: Folder[] }>(path, { signal: abort.signal }).then(data => {
      if (abort.signal.aborted) return;
      setItems(data.items); setYear(current => current || value?.slice(0, 4) || data.items[0]?.month.slice(0, 4) || "");
    }).catch(() => { if (!abort.signal.aborted) setError(true); });
    return () => abort.abort();
  }, [request, path, revision]);
  const years = [...new Set(items.map(item => item.month.slice(0, 4)))];
  return <section className="invoice-folders" aria-label="Pastas de notas por mês">
    <div className="invoice-folders-heading"><div><h3>Pastas por mês</h3><p>Mês da emissão em Brasília{includesPreparations && "; para documentos pendentes, mês da preparação"}. As notas canceladas continuam no histórico.</p></div>
      <div className="record-actions"><button type="button" className="button-secondary" aria-pressed={!value} onClick={() => onChange(undefined)}>Todas as notas</button>
        {years.length > 1 && <label>Ano<select value={year} onChange={e => setYear(e.target.value)}>{years.map(item => <option key={item}>{item}</option>)}</select></label>}</div></div>
    {error && <p role="status">Não foi possível carregar as pastas. Você pode continuar consultando a lista de notas.</p>}
    <div className="invoice-folder-grid">{items.filter(item => item.month.startsWith(year)).map(item => <button key={item.month} type="button" className="invoice-folder" aria-pressed={value === item.month} onClick={() => onChange(item.month)}>
      <span className="invoice-folder-symbol"><Icon name="folder" /></span><span><strong>{new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "America/Sao_Paulo" }).format(new Date(item.month + "-01T12:00:00Z"))}</strong>
        <small>{item.count} {item.count === 1 ? "documento" : "documentos"}{item.amount && ` · ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(item.amount))}`}</small></span><Icon name="arrow" /></button>)}</div>
    {value && <p className="invoice-folder-active">Pasta aberta: <strong>{value.split("-").reverse().join("/")}</strong></p>}
  </section>;
}
