export const subscriptionsTable = "hub_push_subscriptions";
export const authOptions = { persistSession: false, autoRefreshToken: false };
export type PushEnvironment = "preview" | "production";

/* Originile exacte sunt configurate pe server, în liste disjuncte. */
export function configuredOrigins(environment: PushEnvironment): string[] {
  const name = environment === "production" ? "HUB_PUSH_PRODUCTION_ORIGINS" : "HUB_PUSH_PREVIEW_ORIGINS";
  return (Deno.env.get(name) ?? "").split(",").map((origin) => origin.trim()).filter((origin) => {
    const url = URL.parse(origin);
    return url?.protocol === "https:" && url.origin === origin;
  });
}

export function originEnvironment(origin: string): PushEnvironment | null {
  const production = configuredOrigins("production").includes(origin);
  const preview = configuredOrigins("preview").includes(origin);
  return production === preview ? null : production ? "production" : "preview";
}

/* Sunt acceptate serviciile native folosite de prototip, prin HTTPS și fără redirecturi. */
export function allowedEndpoint(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  const url = URL.parse(value);
  if (!url || url.href !== value || url.protocol !== "https:" || url.port ||
      url.username || url.password || url.hash || url.pathname === "/") return null;
  const host = url.hostname;
  const allowed =
    (host === "fcm.googleapis.com" && /^\/(fcm\/send|wp)\/.+/.test(url.pathname)) ||
    (host === "updates.push.services.mozilla.com" && /^\/wpush\/v[12]\/.+/.test(url.pathname)) ||
    /^[a-z0-9-]+\.push\.apple\.com$/.test(host) ||
    /^[a-z0-9-]+\.notify\.windows\.com$/.test(host);
  return allowed ? url : null;
}

export function validBigintId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
}
