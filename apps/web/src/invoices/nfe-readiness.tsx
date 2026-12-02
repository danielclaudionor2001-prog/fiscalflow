export type NfeReadiness = { localReady: boolean; formSupported: boolean; productionEnabled: false; certificateExpiresAt: string | null;
  checks: { id: string; label: string; complete: boolean; href: string }[]; externalChecks: string[] };

export function NfeReadinessPanel({ readiness, production = false, released = false }: { readiness: NfeReadiness; production?: boolean; released?: boolean }) {
  return <section className="registry-card nfe-readiness" aria-labelledby="nfe-readiness-title">
    <div className="nfe-section-heading"><div><span className="certificate-eyebrow">{production ? "ANTES DA EMISSÃO REAL" : "ANTES DO PRIMEIRO TESTE"}</span><h2 id="nfe-readiness-title">Preparação da empresa</h2><p>Confira o cadastro e o A1 sem transmitir documentos à SEFAZ.</p></div>
      <span className="nfe-status">{readiness.localReady ? "Cadastro local completo" : "Há dados para conferir"}</span></div>
    <ul className="nfe-checks">{readiness.checks.map((check) => <li key={check.id} data-complete={check.complete}><span aria-hidden="true">{check.complete ? "✓" : "!"}</span><div><strong>{check.label}</strong><small>{check.complete ? "Informado no sistema" : "Pendente"}</small></div><a href={check.href}>Conferir</a></li>)}</ul>
    <details><summary>O que confirmar com a contabilidade</summary><ul>{readiness.externalChecks.map((check) => <li key={check}>{check}</li>)}</ul><p>{released ? "A plataforma registrou a conferência do credenciamento e da aplicabilidade de PAF-NFC-e com o responsável." : "Credenciamento e PAF-NFC-e: ainda não verificados."} Cadastro completo ou serviço em operação não comprovam autorização da empresa.</p></details>
    {!readiness.formSupported && <p className="registry-notice">Para o regime ou período desta empresa, use <strong>Importar XML</strong> com a tributação revisada pela contabilidade. O formulário simplificado continua limitado às operações descritas na tela.</p>}
    <p><strong>{production && released ? "Liberação da empresa registrada." : "Produção bloqueada."}</strong> Esta conferência não transmite notas nem cria cobranças. O envio real depende também da configuração do servidor e da confirmação de cada documento.</p>
  </section>;
}
