import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.95.0";
import { buildPushPayload, type VapidKeys } from "npm:@block65/webcrypto-web-push@2.0.0";
import { allowedEndpoint, authOptions, configuredOrigins, originEnvironment, subscriptionsTable, validBigintId } from "../_shared/hub-push.ts";

type Delivery = {
  request_id: string; endpoint: string; user_id: string; origin: string;
  p256dh: string; auth: string; require_interaction: boolean;
};

/* Acceptăm numai evenimentele publicate pentru Solicitări Dezmembrări. */
const requestEventKinds = new Set([
  "request-created", "request-claimed", "part-observation-changed", "part-status-updated", "search-completed",
  "request-unclaimed-reminder",
]);

type RequestEvent = {
  kind: string; eventId: string; settingsRevision: string; sourceOrigin: string; reminderMinutes: number | null;
};

/* Secretul dedicat autentifică exclusiv apelul server-server. */
function authorizedDispatch(actual: string, expected: string): boolean {
  if (expected.length < 32 || actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  return difference === 0;
}

/* Conținutul notificării este generic, inclusiv pe ecranul blocat. */
async function send(admin: SupabaseClient, row: Delivery, vapid: VapidKeys, event: RequestEvent) {
  const url = allowedEndpoint(row.endpoint);
  if (!url || !validBigintId(row.request_id)) return "failed";
  try {
    const payload = await buildPushPayload({
      data: { kind: event.kind, eventId: event.eventId, requestId: row.request_id, persistent: row.require_interaction,
        ...(event.reminderMinutes === null ? {} : { reminderMinutes: event.reminderMinutes }) },
      options: { ttl: 300, urgency: "normal" },
    }, { endpoint: url.href, expirationTime: null, keys: { p256dh: row.p256dh, auth: row.auth } }, vapid);
    // O preluare sau o finalizare după revendicare anulează reminderul chiar înainte de expediere.
    if (event.reminderMinutes !== null) {
      const { data: sendable, error } = await admin.rpc("hub_push_reminder_sendable", {
        p_event_id: event.eventId, p_settings_revision: event.settingsRevision, p_source_origin: event.sourceOrigin,
        p_reminder_minutes: event.reminderMinutes,
      });
      if (error) return "failed";
      if (sendable !== true) return "skipped";
    }
    const response = await fetch(url, { ...payload, redirect: "error", signal: AbortSignal.timeout(6000) });
    await response.body?.cancel();
    if (response.status === 404 || response.status === 410) {
      const { error } = await admin.from(subscriptionsTable).delete().eq("endpoint", row.endpoint)
        .eq("user_id", row.user_id).eq("origin", row.origin).eq("p256dh", row.p256dh).eq("auth", row.auth);
      return error ? "failed" : "expired";
    }
    return response.ok ? "accepted" : "failed";
  } catch {
    return "failed";
  }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return Response.json({ code: "METHOD_NOT_ALLOWED" }, { status: 405 });
  if (!authorizedDispatch(request.headers.get("X-HUB-Dispatch-Secret") ?? "", Deno.env.get("HUB_PUSH_DISPATCH_SECRET") ?? "")) {
    return Response.json({ code: "UNAUTHENTICATED" }, { status: 401 });
  }
  const input = await request.json().catch(() => null);
  const kind = input?.kind;
  const eventId = input?.eventId;
  const settingsRevision = input?.settingsRevision;
  const sourceOrigin = input?.sourceOrigin;
  const reminderMinutes = kind === "request-unclaimed-reminder" ? input?.reminderMinutes : null;
  if (typeof kind !== "string" || !requestEventKinds.has(kind) || !validBigintId(eventId) ||
      !validBigintId(settingsRevision) || typeof sourceOrigin !== "string" ||
      (kind === "request-unclaimed-reminder" &&
        (!Number.isInteger(reminderMinutes) || reminderMinutes < 1 || reminderMinutes > 2147483647))) {
    return Response.json({ code: "INVALID_EVENT" }, { status: 400 });
  }

  // Sursa stocată la creare stabilește mediul. Fără o origine recunoscută nu expediem.
  const environment = originEnvironment(sourceOrigin);
  if (!environment) return Response.json({ code: "ORIGIN_DENIED" }, { status: 403 });
  const flag = environment === "production" ? "HUB_PUSH_PRODUCTION_DISPATCH_ENABLED" : "HUB_PUSH_PREVIEW_DISPATCH_ENABLED";
  if (Deno.env.get(flag) !== "true") return Response.json({ code: "DISPATCH_DISABLED" });
  const origins = configuredOrigins(environment).filter((origin) => originEnvironment(origin) === environment);
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT");
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!origins.length || !url || !key || !subject || !publicKey || !privateKey) {
    return Response.json({ code: "NOT_CONFIGURED" }, { status: 503 });
  }

  const admin = createClient(url, key, { auth: authOptions });
  const totals = { accepted: 0, expired: 0, failed: 0 };
  const event: RequestEvent = { kind, eventId, settingsRevision, sourceOrigin, reminderMinutes };
  try {
    // Fiecare lot este autorizat din nou, inclusiv după orice schimbare de mod în timpul expedierii.
    while (true) {
      const claim = {
        p_event_id: eventId, p_settings_revision: settingsRevision, p_source_origin: sourceOrigin,
        p_environment: environment, p_origins: origins,
      };
      // Solicitarea nouă rămâne compatibilă cu RPC-ul instalat înaintea extinderii.
      const { data, error } = await (kind === "request-created"
        ? admin.rpc("hub_push_claim_created", claim)
        : admin.rpc("hub_push_claim_event", {
          ...claim, p_event_kind: kind,
          ...(reminderMinutes === null ? {} : { p_reminder_minutes: reminderMinutes }),
        }));
      if (error || !data) return Response.json({ code: "UNAVAILABLE", ...totals }, { status: 503 });
      const rows = data as Delivery[];
      if (!rows.length) break;
      const outcomes = await Promise.all(rows.map((row) =>
        send(admin, row, { subject, publicKey, privateKey }, event)));
      for (const outcome of outcomes) {
        if (outcome !== "skipped") totals[outcome]++;
      }
    }
    return Response.json(totals, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ code: "UNAVAILABLE", ...totals }, { status: 503 });
  }
});
