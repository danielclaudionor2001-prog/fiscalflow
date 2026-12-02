import { supportedNfeState } from "./nfe-state.ts";

type Company = { cnpj: string | null; state: string | null; cityIbgeCode: string | null; cityName: string | null;
  taxRegime: string | null; stateRegistration: string | null; street: string | null; addressNumber: string | null;
  neighborhood: string | null; zipCode: string | null };
type Certificate = { validFrom: Date; validUntil: Date } | null;
export const nfeCalendarYear = (now: Date) => Number(new Intl.DateTimeFormat("en", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(now));

// Local prerequisites only. No status here is evidence of SEFAZ taxpayer accreditation.
export function nfeReadiness(company: Company, certificate: Certificate, vaultEnabled: boolean, now = new Date()) {
  const address = Boolean(company.street && company.addressNumber && company.neighborhood && company.cityName && /^\d{8}$/.test(company.zipCode?.replace(/\D/g, "") ?? ""));
  const checks = [
    { id: "issuer", label: "CNPJ do emitente", complete: /^\d{14}$/.test(company.cnpj?.replace(/[./-]/g, "") ?? ""), href: "#organizacao" },
    { id: "location", label: "UF e município IBGE de São Paulo ou Santa Catarina", complete: supportedNfeState(company.state, company.cityIbgeCode), href: "#organizacao" },
    { id: "address", label: "Endereço completo e CEP do emitente", complete: address, href: "#organizacao" },
    { id: "registration", label: "Inscrição estadual informada", complete: /^\d{2,14}$/.test(company.stateRegistration?.replace(/\D/g, "") ?? ""), href: "#organizacao" },
    { id: "regime", label: "Regime tributário informado", complete: Boolean(company.taxRegime), href: "#organizacao" },
    { id: "vault", label: "Cofre de certificados disponível", complete: vaultEnabled, href: "#certificados" },
    { id: "certificate", label: "A1 cadastrado e dentro da validade", complete: Boolean(certificate && certificate.validFrom <= now && certificate.validUntil > now), href: "#certificados" },
  ];
  return { checks, localReady: checks.every((check) => check.complete), productionEnabled: false as const,
    accreditation: "NOT_VERIFIED" as const, pafNfce: "NOT_VERIFIED" as const,
    formSupported: ["MEI", "SIMPLES_NACIONAL"].includes(company.taxRegime ?? "") && nfeCalendarYear(now) === 2026,
    certificateExpiresAt: certificate?.validUntil.toISOString() ?? null,
    externalChecks: [company.state === "SP" ? "Confirmar inscrição estadual e credenciamento NF-e na SEFAZ-SP com a contabilidade." : "Confirmar inscrição estadual e credenciamento no SAT/SC com a contabilidade.",
      company.state === "SP" ? "Conferir se a operação é NF-e modelo 55; este módulo não emite NFC-e modelo 65." : "Verificar se a empresa está sujeita ao PAF-NFC-e; este módulo não implementa PAF-NFC-e.",
      "Conferir produtos, destinatário e tributação da operação, inclusive IBS/CBS quando exigidos.",
      "Obter autorização de teste na SEFAZ autorizadora da UF e conferir protocolo, XML e DANFE antes de encerrar a homologação."] };
}
