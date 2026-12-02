// Environment is selected by the server route, never by a document or request body.
export type NfeEnvironment = "HOMOLOGATION" | "PRODUCTION";
export const nfeTpAmb = (environment: NfeEnvironment) => environment === "PRODUCTION" ? "1" : "2";
export const nfeEnvironmentError = (environment: NfeEnvironment) => environment === "PRODUCTION" ? "nfe-production-only" : "nfe-homologation-only";
