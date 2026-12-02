import { useState } from "react";
import { timestampLabel } from "../format";
import { errorMessage, jsonMutation, RegistrationError, type useRegistrationRequest } from "../registrations/api";

type Status = { environment: "HOMOLOGATION"; state: "SP" | "SC"; status: string; reason: string; available: boolean; checkedAt: string };
const messages: Record<string, string> = {
  "nfe-status-unreachable": "Não foi possível conectar à SEFAZ de testes com este A1. Confira o certificado e tente mais tarde.",
  "invalid-nfe-status-response": "A resposta recebida não confirmou a consulta da UF em homologação.",
  "valid-certificate-required": "Cadastre um A1 da empresa dentro da validade para testar a conexão.",
  "certificate-changed": "O certificado mudou. Recarregue a página antes de testar novamente.",
  "nfe-sc-only": "Esta consulta está disponível para empresas cadastradas em São Paulo ou Santa Catarina.",
  "homologation-busy": "Outra operação fiscal está em andamento. Aguarde antes de testar novamente.",
  "rate-limited": "Aguarde três minutos entre consultas à SEFAZ de testes.",
};

export function NfeHomologationStatus({ request, version }: { request: ReturnType<typeof useRegistrationRequest>; version: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Status>();
  const [error, setError] = useState("");
  async function check() {
    if (busy) return;
    setBusy(true); setError(""); setResult(undefined);
    try {
      const mutation = jsonMutation("POST", {});
      setResult(await request<Status>("certificates/nfe-homologation-status", {
        ...mutation, headers: { ...mutation.headers, "If-Match": `"${version}"` },
      }));
    } catch (failure) {
      setError(failure instanceof RegistrationError && failure.code && Object.hasOwn(messages, failure.code)
        ? messages[failure.code] : errorMessage(failure));
    } finally { setBusy(false); }
  }
  return <section className="registry-card">
    <span className="certificate-eyebrow">NF-e DE PRODUTOS · SP / SC · TESTES</span>
    <h2>Conexão com a SEFAZ em homologação</h2>
    <p>Consulte o serviço de NF-e com o A1 cadastrado. Este teste não transmite nota nem acessa a emissão em produção.</p>
    <p>A conexão não confirma o credenciamento da empresa. Prepare e revise o teste em <a href="#nfe-produtos">NF-e de produtos · testes</a>. A emissão em produção continua bloqueada.</p>
    {error && <p className="registry-error" role="alert">{error}</p>}
    {result && <div role="status">
      <p className={result.available ? "registry-notice" : "registry-error"}>
        {result.available ? "Conexão confirmada: serviço de testes em operação." : "A SEFAZ retornou uma indisponibilidade ou rejeição."}
      </p>
      <dl className="record-details"><dt>Ambiente</dt><dd>Homologação · {result.state}</dd>
        <dt>Retorno da SEFAZ</dt><dd>{result.status} · {result.reason}</dd>
        <dt>Processado em</dt><dd>{timestampLabel(result.checkedAt)}</dd></dl>
    </div>}
    <button type="button" disabled={busy} onClick={() => void check()}>{busy ? "Consultando SEFAZ…" : "Testar conexão NF-e (homologação)"}</button>
  </section>;
}
