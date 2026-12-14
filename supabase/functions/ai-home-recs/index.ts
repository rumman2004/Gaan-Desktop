import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

type PoolProvider = {
  provider_id: string;
  provider_kind: string;
  base_url: string;
  model: string;
  label: string;
  api_key: string;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function parseJson(text: string): unknown {
  const clean = text.replace(/```(?:json)?\s*([\s\S]*?)```/gi, "$1").trim();
  try {
    return JSON.parse(clean);
  } catch {
    const start = clean.indexOf("{");
    const end = clean.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(clean.slice(start, end + 1));
    throw new Error("invalid model JSON");
  }
}

async function requestModel(provider: PoolProvider, systemPrompt: string, userPrompt: string): Promise<string> {
  const base = provider.base_url.replace(/\/+$/, "");
  const allowedHost: Record<string, string> = {
    gemini: "generativelanguage.googleapis.com",
    nvidia: "integrate.api.nvidia.com",
    openrouter: "openrouter.ai",
    groq: "api.groq.com",
    cohere: "api.cohere.com",
    openai: "api.openai.com",
  };
  const parsedBase = new URL(base);
  if (parsedBase.protocol !== "https:" || parsedBase.hostname !== allowedHost[provider.provider_kind] || parsedBase.username || parsedBase.password) {
    throw new Error("provider endpoint is not permitted");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    let url: string;
    let headers: Record<string, string> = { "Content-Type": "application/json" };
    let body: Record<string, unknown>;

    if (provider.provider_kind === "gemini") {
      const model = encodeURIComponent(provider.model);
      url = `${base}/models/${model}:generateContent`;
      headers["x-goog-api-key"] = provider.api_key;
      body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.7, maxOutputTokens: 1600 },
      };
    } else if (provider.provider_kind === "cohere") {
      url = base.endsWith("/v2") ? `${base}/chat` : `${base}/v2/chat`;
      headers.Authorization = `Bearer ${provider.api_key}`;
      body = {
        model: provider.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.7,
        max_tokens: 1600,
      };
    } else {
      url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
      headers.Authorization = `Bearer ${provider.api_key}`;
      body = {
        model: provider.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.7,
        max_tokens: 1600,
      };
    }

    const result = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: controller.signal, redirect: "error" });
    if (!result.ok) throw new Error(`provider returned ${result.status}`);
    const payload = await result.json();
    const text = provider.provider_kind === "gemini"
      ? payload?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text ?? "").join("")
      : provider.provider_kind === "cohere"
        ? payload?.message?.content?.map((part: { text?: string }) => part.text ?? "").join("")
        : payload?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("provider response was empty");
    return text;
  } finally {
    clearTimeout(timeout);
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return response({ error: "method_not_allowed" }, 405);
  const contentLength = Number(request.headers.get("Content-Length") ?? 0);
  if (contentLength > 12_000) return response({ error: "request_too_large" }, 413);

  const authorization = request.headers.get("Authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return response({ error: "authentication_required" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return response({ error: "service_unavailable" }, 503);

  let input: { systemPrompt?: unknown; userPrompt?: unknown };
  try {
    input = await request.json();
  } catch {
    return response({ error: "invalid_request" }, 400);
  }
  const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.trim() : "";
  const userPrompt = typeof input.userPrompt === "string" ? input.userPrompt.trim() : "";
  if (!systemPrompt || !userPrompt || systemPrompt.length > 2_000 || userPrompt.length > 8_000) {
    return response({ error: "invalid_request" }, 400);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !userData.user) return response({ error: "authentication_required" }, 401);

  // The RPC reads auth.uid(), so it must run with the caller's verified JWT.
  const { data: reserved, error: quotaError } = await userClient.rpc("reserve_ai_user_request");
  if (quotaError) return response({ error: "service_unavailable" }, 503);
  if (reserved !== true) return response({ error: "quota_unavailable" }, 429);

  const serviceClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: providers, error: providerError } = await serviceClient.rpc("pool_pick", {
    preferred_kind: null,
    excluded_provider_ids: [],
  });
  const provider = (providers as PoolProvider[] | null)?.[0];
  if (providerError || !provider?.api_key || !provider.base_url || !provider.model) {
    return response({ error: "provider_unavailable" }, 503);
  }

  try {
    const raw = await requestModel(provider, systemPrompt, userPrompt);
    const parsed = parseJson(raw);
    return response({ data: parsed, provider: provider.provider_kind, model: provider.model });
  } catch {
    // Keep provider details, credentials and upstream response bodies out of client errors/logs.
    return response({ error: "recommendation_unavailable" }, 502);
  }
});
