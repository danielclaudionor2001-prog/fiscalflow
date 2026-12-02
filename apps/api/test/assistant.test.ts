import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { assistantIntent, containsAssistantSecret, createAssistantVault, createOpenAiAssistant, type AssistantIntent } from "../src/assistant/provider.ts";
import { emissionMonthFilter, invoiceMonth } from "../src/invoices/month-folders.ts";

const intent: AssistantIntent = { action: "PREPARE_SERVICE_INVOICE", customerQuery: "Fulltech", customerName: null, document: null,
  serviceQuery: null, description: "serviço realizado", amount: "20.00", date: null, month: null, page: null };
const secret = "sk-test-assistant-" + randomBytes(25).toString("hex");
const response = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
const completed = (value: unknown) => ({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }] });

test("assistant credentials are encrypted and bound to the owning platform tenant and version", () => {
  const vault = createAssistantVault(randomBytes(32).toString("base64url"))!;
  const sealed = vault.seal("platform", "v1", secret);
  assert.equal(sealed.includes(Buffer.from(secret)), false);
  assert.equal(vault.open("platform", "v1", sealed), secret);
  assert.throws(() => vault.open("subscriber", "v1", sealed), { code: "assistant-connection-unavailable" });
  assert.throws(() => vault.open("platform", "v2", sealed), { code: "assistant-connection-unavailable" });
  sealed[sealed.length - 1] ^= 1;
  assert.throws(() => vault.open("platform", "v1", sealed), { code: "assistant-connection-unavailable" });
});

test("assistant calls only official OpenAI models/responses endpoints with a closed schema, no storage or execution tools", async () => {
  let calls = 0;
  const provider = createOpenAiAssistant((async (url, options) => {
    calls++; assert.equal(options?.redirect, "error"); assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer " + secret);
    if (String(url).endsWith("/models/gpt-4.1-mini")) return response({ id: "gpt-4.1-mini" });
    assert.equal(url, "https://api.openai.com/v1/responses"); const body = JSON.parse(String(options?.body));
    assert.equal(body.store, false); assert.equal(body.max_output_tokens, 1200); assert.equal(body.tools, undefined);
    assert.equal(body.text.format.strict, true); assert.equal(body.text.format.schema.additionalProperties, false);
    assert.equal(body.input.length, 1); assert.equal(body.input[0].content, "Prepare uma nota para Fulltech de R$ 20,00, serviço realizado");
    assert.match(body.instructions, /NÃO executa ações/); assert.doesNotMatch(JSON.stringify(body), /sealed|privateKey|certificate/);
    return response(completed(intent));
  }) as typeof fetch);
  await provider.validate(secret, "gpt-4.1-mini");
  assert.deepEqual(await provider.interpret(secret, "gpt-4.1-mini", "Prepare uma nota para Fulltech de R$ 20,00, serviço realizado", "2026-12-02"), intent);
  assert.equal(calls, 2);
});

test("assistant rejects secrets before network access and refuses unknown commands, incomplete output and leaked provider errors", async () => {
  let calls = 0;
  const noNetwork = createOpenAiAssistant((async () => { calls++; throw Error(secret); }) as typeof fetch);
  for (const prompt of ["Use " + secret, "senha: 123456", "$aact_prod_credential", "-----BEGIN PRIVATE KEY-----"]) {
    assert.equal(containsAssistantSecret(prompt), true);
    await assert.rejects(noNetwork.interpret(secret, "gpt-4.1-mini", prompt, "2026-12-02"), { code: "assistant-sensitive-input" });
  }
  assert.equal(calls, 0);
  for (const payload of [completed({ ...intent, action: "EXECUTE_SQL" }), completed({ ...intent, organizationId: "foreign" }), { status: "incomplete", output: [] },
    { status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: secret }] }] }]) {
    const provider = createOpenAiAssistant((async () => response(payload)) as typeof fetch);
    await assert.rejects(provider.interpret(secret, "gpt-4.1-mini", "Pedido normal", "2026-12-02"), { code: "assistant-invalid-response" });
  }
  await assert.rejects(noNetwork.validate(secret, "gpt-4.1-mini"), error => error instanceof Error && !error.message.includes(secret));
  assert.equal(assistantIntent.safeParse({ ...intent, date: "2026-02-30" }).success, false);
});

test("assistant never follows redirects and bounds provider payload size", async () => {
  for (const mock of [() => new Response("", { status: 302, headers: { location: "https://untrusted.invalid" } }),
    () => new Response("x".repeat(66_000), { headers: { "content-type": "application/json" } })]) {
    const provider = createOpenAiAssistant((async (_url, options) => { assert.equal(options?.redirect, "error"); return mock(); }) as typeof fetch);
    await assert.rejects(provider.interpret(secret, "gpt-4.1-mini", "Pedido normal", "2026-12-02"), { code: "assistant-provider-unavailable" });
  }
});

test("month folders use Brasília boundaries across year changes and historical daylight saving", () => {
  const december = emissionMonthFilter("2026-12").OR!;
  assert.equal(december[0].authorizedAt!.gte.toISOString(), "2026-12-01T03:00:00.000Z");
  assert.equal(december[0].authorizedAt!.lt.toISOString(), "2027-01-01T03:00:00.000Z");
  const past = emissionMonthFilter("2018-11").OR!;
  assert.equal(past[0].authorizedAt!.gte.toISOString(), "2018-11-01T03:00:00.000Z");
  assert.equal(past[0].authorizedAt!.lt.toISOString(), "2018-12-01T02:00:00.000Z");
  assert.equal(invoiceMonth.safeParse("2026-13").success, false);
  assert.equal(invoiceMonth.safeParse("2026-01' OR 1=1").success, false);
});
