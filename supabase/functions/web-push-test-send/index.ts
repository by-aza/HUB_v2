import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildPushPayload, type VapidKeys } from "@block65/webcrypto-web-push";

const table = "web_push_test_subscriptions";
const batchSize = 10;
const authOptions = { persistSession: false, autoRefreshToken: false };
type Subscription = { endpoint: string; p256dh: string; auth: string };

/* Lista de servicii push native și restricțiile pentru URL-urile primite din DB. */
function allowedEndpoint(endpoint: string): URL | null {
  const url = URL.parse(endpoint);
  if (!url || url.href !== endpoint || url.protocol !== "https:" || url.port ||
      url.username || url.password || url.hash || url.pathname === "/") {
    return null;
  }

  const host = url.hostname;
  const allowed =
    (host === "fcm.googleapis.com" && /^\/(fcm\/send|wp)\/.+/.test(url.pathname)) ||
    (host === "updates.push.services.mozilla.com" && /^\/wpush\/v[12]\/.+/.test(url.pathname)) ||
    /^[a-z0-9-]+\.push\.apple\.com$/.test(host) ||
    /^[a-z0-9-]+\.notify\.windows\.com$/.test(host);
  return allowed ? url : null;
}

/* Expediere VAPID cu timeout, fără redirecturi și fără a returna datele abonamentului. */
async function sendToDevice(
  client: SupabaseClient,
  userId: string,
  row: Subscription,
  vapid: VapidKeys,
  sentAt: string,
): Promise<"accepted" | "expired" | "failed"> {
  const url = allowedEndpoint(row.endpoint);
  if (!url) return "failed";
  try {
    const payload = await buildPushPayload(
      { data: { sentAt }, options: { ttl: 300, urgency: "normal" } },
      { endpoint: url.href, expirationTime: null, keys: { p256dh: row.p256dh, auth: row.auth } },
      vapid,
    );
    const response = await fetch(url, {
      ...payload,
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    await response.body?.cancel();

    if (response.status === 404 || response.status === 410) {
      // Cheile vechi protejează o reînregistrare concurentă de la ștergere.
      const { error } = await client.from(table).delete()
        .eq("user_id", userId).eq("endpoint", row.endpoint)
        .eq("p256dh", row.p256dh).eq("auth", row.auth);
      return error ? "failed" : "expired";
    }
    return response.ok ? "accepted" : "failed";
  } catch {
    return "failed";
  }
}

/* Endpoint HUB autentificat, disponibil doar de la originea de test configurată. */
Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  const headers = new Headers({ Vary: "Origin", "Cache-Control": "no-store" });
  const reply = (status: number, body: object) => Response.json(body, { status, headers });

  if (!origin || origin !== Deno.env.get("WEB_PUSH_TEST_ORIGIN")) {
    return reply(403, { code: "ORIGIN_DENIED" });
  }
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "authorization, apikey, x-client-info, content-type");
  headers.set("Access-Control-Expose-Headers", "Retry-After");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply(405, { code: "METHOD_NOT_ALLOWED" });

  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply(401, { code: "UNAUTHENTICATED" });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const subject = Deno.env.get("VAPID_SUBJECT");
    const vapidPublic = Deno.env.get("VAPID_PUBLIC_KEY");
    const vapidPrivate = Deno.env.get("VAPID_PRIVATE_KEY");
    if (!url || !publicKey || !serviceKey || !subject || !vapidPublic || !vapidPrivate) {
      return reply(503, { code: "NOT_CONFIGURED" });
    }
    const vapid = { subject, publicKey: vapidPublic, privateKey: vapidPrivate };

    // Clientul apelantului aplică RLS la citire și la curățarea abonamentelor.
    const client = createClient(url, publicKey, {
      auth: authOptions,
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: { user }, error: authError } = await client.auth.getUser(token);
    if (authError || !user || user.is_anonymous) return reply(401, { code: "UNAUTHENTICATED" });

    // Clientul privilegiat apelează exclusiv limita atomică pentru ID-ul validat.
    const admin = createClient(url, serviceKey, { auth: authOptions });
    const { data: claimed, error: limitError } = await admin.rpc("web_push_test_claim_send", {
      p_user_id: user.id,
    });
    if (limitError) return reply(503, { code: "RATE_LIMIT_UNAVAILABLE" });
    if (!claimed) {
      headers.set("Retry-After", "30");
      return reply(429, { code: "RATE_LIMITED" });
    }

    /* Marcaj UTC comun trimiterii de test și loturilor de abonamente. */
    const sentAt = new Date().toISOString();
    /* Loturi mici cu cursor, inclusiv atunci când un abonament expirat este șters. */
    const totals = { accepted: 0, expired: 0, failed: 0 };
    let cursor = "";
    while (true) {
      const { data, error } = await client.from(table).select("endpoint,p256dh,auth")
        .eq("user_id", user.id).gt("endpoint", cursor)
        .order("endpoint").limit(batchSize);
      if (error || !data) return reply(503, { code: "SUBSCRIPTIONS_UNAVAILABLE", sentAt, ...totals });

      const outcomes = await Promise.all(data.map((row) => sendToDevice(client, user.id, row, vapid, sentAt)));
      for (const outcome of outcomes) totals[outcome]++;
      if (data.length < batchSize) break;
      cursor = data[data.length - 1].endpoint;
    }
    return reply(200, { sentAt, ...totals });
  } catch {
    return reply(500, { code: "SEND_FAILED" });
  }
});
