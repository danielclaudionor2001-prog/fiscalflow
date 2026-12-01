import { authorizedNfe, nfeError, validateSignedNfe } from "./nfe-xml.ts";
import { nfeProtocolOutcome, type NfeReply, type NfeTransport } from "./nfe-transport.ts";

export type NfeOutcome =
  | { state: "AUTHORIZED"; code: string; reason: string; processedXml: string; protocol: string; authorizedAt: Date }
  | { state: "REJECTED" | "INDETERMINATE"; code?: string; reason?: string };

function outcome(reply: NfeReply, xml: Buffer, key: string): NfeOutcome {
  const protocol = nfeProtocolOutcome(reply, key);
  if (protocol?.authorized && reply.protocolXml) {
    const result = authorizedNfe(xml, reply.protocolXml);
    return { state: "AUTHORIZED", code: protocol.code, reason: protocol.reason,
      processedXml: result.xml.toString("utf8"), protocol: result.protocol, authorizedAt: new Date(result.authorizedAt) };
  }
  if (protocol && !["204", "539"].includes(protocol.code)) return { state: "REJECTED", code: protocol.code, reason: protocol.reason };
  if (!protocol && !["100", "103", "104", "105", "106", "108", "109", "150", "204", "217", "539", "656", "999"].includes(reply.code)) {
    return { state: "REJECTED", code: reply.code, reason: reply.reason };
  }
  return { state: "INDETERMINATE", code: protocol?.code ?? reply.code, reason: protocol?.reason ?? reply.reason };
}

export async function processNfeHomologation(xml: Buffer, transport: NfeTransport, claim: () => Promise<boolean>, allowSubmission: boolean): Promise<NfeOutcome> {
  const info = validateSignedNfe(xml);
  if (info.cnpj !== transport.identity.cnpj) throw nfeError("certificate-holder-mismatch");
  // Lookup always precedes a potential first submission. A durable prior claim can never POST again.
  const lookup = await transport.request({ kind: "lookup", key: info.key });
  if (lookup.code !== "217" || lookup.protocolXml) return outcome(lookup, xml, info.key);
  if (!allowSubmission || !await claim()) return { state: "INDETERMINATE", code: lookup.code, reason: lookup.reason };
  try {
    return outcome(await transport.request({ kind: "authorize", xml, lot: String(info.number) }), xml, info.key);
  } catch {
    // The claim stays persisted. Reconciliation is read-only even when the service timed out before receiving the request.
    return { state: "INDETERMINATE" };
  }
}
