import { FiscalError } from "./errors.ts";
export type NfeState = "SP" | "SC";
export const nfeStateCodes = { SP: "35", SC: "42" } as const;
export function supportedNfeState(state: string | null, cityIbgeCode: string | null): state is NfeState {
  return (state === "SP" || state === "SC") && new RegExp("^" + nfeStateCodes[state] + "\\d{5}$").test(cityIbgeCode ?? "");
}
export function nfeKeyState(key: string): NfeState {
  if (key.startsWith("35")) return "SP";
  if (key.startsWith("42")) return "SC";
  throw new FiscalError("nfe-state-not-supported", "A UF não está disponível para NF-e de produtos.");
}
