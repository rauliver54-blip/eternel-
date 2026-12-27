import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const WEBHOOK_URL = "https://ctipekgzdbnlrtqexabn.supabase.co/functions/v1/telegram-admin";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!BOT_TOKEN || !WEBHOOK_SECRET) return json({ error: "telegram_secrets_missing" }, 503);

  const supplied = req.headers.get("x-setup-secret") ?? "";
  if (supplied.length !== WEBHOOK_SECRET.length) return json({ error: "unauthorized" }, 401);
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(supplied)),
    crypto.subtle.digest("SHA-256", enc.encode(WEBHOOK_SECRET)),
  ]);
  const aa = new Uint8Array(a);
  const bb = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  if (diff !== 0) return json({ error: "unauthorized" }, 401);

  try {
    const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: WEBHOOK_URL,
        secret_token: WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: false,
      }),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) {
      console.error("setWebhook failed", result?.error_code ?? response.status);
      return json({ ok: false, error: "telegram_webhook_registration_failed" }, 502);
    }
    return json({ ok: true, webhook_registered: true, endpoint: WEBHOOK_URL });
  } catch (error) {
    console.error("setWebhook request failed", error instanceof Error ? error.message : "unknown");
    return json({ ok: false, error: "telegram_api_unreachable" }, 502);
  }
});