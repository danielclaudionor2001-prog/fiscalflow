export type NfeReadiness = { localReady: boolean; formSupported: boolean; productionEnabled: false; certificateExpiresAt: string | null;
  checks: { id: string; label: string; complete: boolean; href: string }[]; externalChecks: string[] };

export function NfeReadinessPanel({ readiness }: { readiness: NfeReadiness }) {
  return <section className="registry-card nfe-readiness" aria-labelledby="nfe-readiness-title">
    <div className="nfe-section-heading"><div><span className="certificate-eyebrow">ANTES DO PRIMEIRO TESTE</span><h2 id="nfe-readiness-title">Preparação da empresa</h2><p>Confira o cadastro e o A1 sem transmitir documentos à SEFAZ.</p></div>
      <span className="nfe-status">{readiness.localReady ? "Cadastro local completo" : "Há dados para conferir"}</span></div>
    <ul className="nfe-checks">{readiness.checks.map((check) => <li key={check.id} data-complete={check.complete}><span aria-hidden="true">{check.complete ? "✓" : "!"}</span><div><strong>{check.label}</strong><small>{check.complete ? "Informado no sistema" : "Pendente"}</small></div><a href={check.href}>Conferir</a></li>)}</ul>
    <details><summary>O que confirmar com a contabilidade</summary><ul>{readiness.externalChecks.map((check) => <li key={check}>{check}</li>)}</ul><p>Credenciamento e PAF-NFC-e: ainda não verificados. Cadastro completo ou serviço em operação não comprovam autorização da empresa.</p></details>
    {!readiness.formSupported && <p className="registry-notice">Para o regime ou período desta empresa, use <strong>Importar XML</strong> com a tributação revisada pela contabilidade. O formulário simplificado continua limitado às operações descritas na tela.</p>}
    <p><strong>Produção bloqueada.</strong> Esta conferência não ativa envio, não registra credenciamento e não cria notas ou cobranças.</p>
  </section>;
}
