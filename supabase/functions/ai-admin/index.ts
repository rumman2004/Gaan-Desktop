import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PROVIDERS = {
  gemini: { model: "gemini-3.5-flash-lite", base: "https://generativelanguage.googleapis.com/v1beta", rpm: 15, rpd: 500, doc: "https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite" },
  openrouter: { model: "openrouter/free", base: "https://openrouter.ai/api/v1", rpm: 20, rpd: 50, doc: "https://openrouter.ai/collections/free-models" },
  groq: { model: "openai/gpt-oss-120b", base: "https://api.groq.com/openai/v1", rpm: 10, rpd: 100, doc: "https://console.groq.com/docs/rate-limits" },
} as const;
type FreeProvider = keyof typeof PROVIDERS;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const token = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return reply({ error: "unauthorized" }, 401);
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const userClient = createClient(url, anon, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return reply({ error: "unauthorized" }, 401);
  const { data: isAdmin, error: adminError } = await userClient.rpc("is_admin");
  if (adminError || isAdmin !== true) return reply({ error: "forbidden" }, 403);

  let body: { apiKey?: unknown; name?: unknown; provider?: unknown };
  try { body = await req.json(); } catch { return reply({ error: "invalid_request" }, 400); }
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (typeof body.provider !== "string" || !Object.hasOwn(PROVIDERS, body.provider)) return reply({ error: "invalid_provider" }, 400);
  const providerKind = body.provider as FreeProvider;
  const config = PROVIDERS[providerKind];
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 100) : `GAAN ${providerKind}`;
  if (!apiKey || apiKey.length > 4096) return reply({ error: "invalid_request" }, 400);

  // Validate before saving. Never log the key or an upstream response body.
  let probe: Response;
  try {
    const prompt = "Return only this JSON: {\"ok\":true}";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    let url = "";
    let payload: unknown;
    if (providerKind === "gemini") {
      url = `${config.base}/models/${config.model}:generateContent`;
      headers["x-goog-api-key"] = apiKey;
      payload = { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", maxOutputTokens: 16 } };
    } else {
      url = `${config.base}/chat/completions`;
      headers.Authorization = `Bearer ${apiKey}`;
      payload = { model: config.model, messages: [{ role: "user", content: prompt }], max_tokens: 32, temperature: 0.1 };
    }
    probe = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10000), headers, body: JSON.stringify(payload) });
  } catch { return reply({ error: "provider_unreachable" }, 502); }
  if (!probe.ok) return reply({ error: probe.status === 401 || probe.status === 403 ? "provider_key_rejected" : probe.status === 429 ? "provider_quota_limited" : "provider_validation_failed" }, 422);

  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: endpointError } = await admin.from("provider_defaults").upsert({
    provider_kind: providerKind, base_url: config.base, request_format: providerKind === "gemini" ? "gemini_generate" : providerKind === "cohere" ? "cohere_chat" : "openai_chat",
    starting_rpm: config.rpm, starting_rpd: config.rpd,
    source_url: config.doc,
    verified_on: "2026-12-15", enabled: true,
  });
  if (endpointError) return reply({ error: "catalog_setup_failed" }, 503);
  const { error: modelError } = await admin.from("provider_free_models").upsert({
    provider_kind: providerKind, model: config.model,
    source_url: config.doc,
    verified_on: "2026-12-15", enabled: true,
  });
  if (modelError) return reply({ error: "catalog_setup_failed" }, 503);

  const { data: providerId, error: addError } = await admin.rpc("ai_pool_add_provider", {
    p_provider_name: name || providerKind, p_provider_kind: providerKind, p_provider_base_url: config.base,
    p_provider_model: config.model, p_provider_api_key: apiKey, p_provider_priority: 100, p_provider_weight: 1,
  });
  if (addError || !providerId) return reply({ error: "provider_store_failed" }, 503);
  const { error: enableError } = await admin.from("ai_providers").update({
    enabled: true, validation_status: "valid", learned_rpm: config.rpm, learned_rpd: config.rpd, last_validated_at: new Date().toISOString(),
  }).eq("id", providerId);
  if (enableError) {
    await admin.rpc("ai_pool_remove_provider", { provider_id: providerId });
    return reply({ error: "provider_activation_failed" }, 503);
  }
  return reply({ provider: providerKind, model: config.model, status: "validated" });
});
