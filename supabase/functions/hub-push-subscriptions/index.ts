import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { allowedEndpoint, authOptions, originEnvironment, subscriptionsTable } from "../_shared/hub-push.ts";

/* JWT-ul identifică proprietarul. Originea exactă stabilește mediul dispozitivului. */
Deno.serve(async (request) => {
  const origin = request.headers.get("Origin") ?? "";
  const environment = originEnvironment(origin);
  const headers = new Headers({ Vary: "Origin", "Cache-Control": "no-store" });
  const reply = (status: number, body: object) => Response.json(body, { status, headers });

  if (!environment) return reply(403, { code: "ORIGIN_DENIED" });
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "authorization, apikey, x-client-info, content-type");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply(405, { code: "METHOD_NOT_ALLOWED" });

  const token = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply(401, { code: "UNAUTHENTICATED" });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return reply(503, { code: "NOT_CONFIGURED" });

  try {
    const caller = createClient(url, anonKey, { auth: authOptions });
    const { data: { user }, error: authError } = await caller.auth.getUser(token);
    if (authError || !user || user.is_anonymous) return reply(401, { code: "UNAUTHENTICATED" });

    const input = await request.json().catch(() => null);
    const action = input?.action;
    if (!["status", "enable", "disable"].includes(action)) return reply(400, { code: "INVALID_ACTION" });

    const admin = createClient(url, serviceKey, { auth: authOptions });
    const endpoint = input.endpoint === null && action === "status" ? null : allowedEndpoint(input.endpoint);
    if (!endpoint && (action !== "status" || input.endpoint !== null)) return reply(400, { code: "INVALID_ENDPOINT" });

    // Revocarea rămâne posibilă pentru propriul abonament după retragerea accesului la modul.
    if (action === "disable") {
      const { error } = await admin.from(subscriptionsTable).delete()
        .eq("endpoint", endpoint!.href).eq("user_id", user.id).eq("origin", origin).eq("environment", environment);
      return error ? reply(503, { code: "UNAVAILABLE" }) : reply(200, {});
    }

    const { data: profile, error: profileError } = await admin.from("auth_profiles")
      .select("rol_id,permissions").eq("id", user.id).maybeSingle();
    if (profileError) return reply(503, { code: "UNAVAILABLE" });
    if (!profile || (Number(profile.rol_id) !== 1 && profile.permissions?.dezmembrari_solicitari !== true)) {
      return reply(403, { code: "ACCESS_DENIED" });
    }

    const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
    if (!/^[A-Za-z0-9_-]{87}$/.test(vapidPublicKey)) return reply(503, { code: "NOT_CONFIGURED" });
    if (action === "status") {
      if (!endpoint) return reply(200, { vapidPublicKey, enabled: false });
      const { data, error } = await admin.from(subscriptionsTable).select("dezmembrari_enabled,require_interaction")
        .eq("endpoint", endpoint.href).eq("user_id", user.id).eq("origin", origin)
        .eq("environment", environment).maybeSingle();
      return error ? reply(503, { code: "UNAVAILABLE" }) : reply(200, {
        vapidPublicKey, enabled: data?.dezmembrari_enabled === true, persistent: data?.require_interaction === true,
      });
    }

    const { p256dh, auth } = input.keys ?? {};
    if (typeof p256dh !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(p256dh) ||
        typeof auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(auth) ||
        typeof input.persistent !== "boolean") return reply(400, { code: "INVALID_SUBSCRIPTION" });
    const { data: saved, error } = await admin.rpc("hub_push_save_subscription", {
      p_endpoint: endpoint!.href, p_user_id: user.id, p_origin: origin, p_environment: environment,
      p_p256dh: p256dh, p_auth: auth, p_require_interaction: input.persistent,
    });
    if (error) return reply(503, { code: "UNAVAILABLE" });
    return saved ? reply(200, { enabled: true, persistent: input.persistent }) : reply(409, { code: "ENDPOINT_IN_USE" });
  } catch {
    return reply(503, { code: "UNAVAILABLE" });
  }
});
