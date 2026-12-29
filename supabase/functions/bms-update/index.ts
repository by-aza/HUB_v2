export {};

declare const EdgeRuntime: { waitUntil(task: Promise<void>): void };

type AlertClaim = { threshold: 50 | 20 | 10; soc: number; claim_id: string };

/* Numele bateriilor din HUB și severitățile pentru fiecare prag SOC. */
const batteryNames = { 1: "15sep2026", 2: "csn1" };
const severities = { 50: "Avertizare", 20: "Alertă severă", 10: "Alertă critică" };
const alertTimeoutMs = 5_000;

/* Livrarea este confirmată numai dacă Telegram răspunde cu ok: true. */
async function sendBatteryAlert(token: string, chatId: string, batteryId: 1 | 2, alert: AlertClaim) {
 const soc = String(alert.soc).replace(".", ",");
 const message = `${severities[alert.threshold]} — bateria ${batteryNames[batteryId]}. SOC la declanșare: ${soc}% (sub ${alert.threshold}%).`;
 try {
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
   method: "POST",
   headers: { "Content-Type": "application/json" },
   body: JSON.stringify({ chat_id: chatId, text: message }),
   signal: AbortSignal.timeout(alertTimeoutMs),
   redirect: "error",
  });
  if (response.ok && (await response.json())?.ok === true) return true;
 } catch {
  // Excepția poate include URL-ul cu tokenul Telegram.
 }
 console.warn("bms-update: Telegram delivery failed", { batteryId, threshold: alert.threshold });
 return false;
}

/* RPC-urile de alertare folosesc cheia de server, separat de scrierea telemetriei. */
async function processBatteryAlerts(rows: Record<string, unknown>[], url: string, key: string) {
 const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
 const chatIds = [...new Set((Deno.env.get("TELEGRAM_CHAT_ID") || "").split(",").map(id => id.trim()).filter(id => /^-?\d+$/.test(id)))];
 const rpc = (name: string, args: object) => fetch(url + "/rest/v1/rpc/" + name, {
  method: "POST",
  headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
  body: JSON.stringify(args),
  signal: AbortSignal.timeout(alertTimeoutMs),
 });

 await Promise.all(rows.map(async ({ id, online, soc, updated_at }) => {
  if (!online || typeof soc !== "number" || (id !== 1 && id !== 2)) return;
  try {
   const response = await rpc("bms_claim_alerts", {
    p_battery_id: id, p_soc: soc, p_reading_at: updated_at,
   });
   if (!response.ok) throw new Error("claim");
   const alerts: AlertClaim[] = await response.json();
   if (alerts.length && (!token || !chatIds.length)) {
    console.warn("bms-update: Telegram configuration missing");
   }

   for (const alert of alerts) {
    const results = token ? await Promise.all(chatIds.map(async chatId => {
     if (await sendBatteryAlert(token, chatId, id, alert)) return true;
     return await sendBatteryAlert(token, chatId, id, alert);
    })) : [];
    // Shared alert state: avoid repeatedly notifying successful recipients.
    const delivered = results.some(Boolean);
    if (delivered && !results.every(Boolean)) {
     console.warn("bms-update: partial Telegram delivery", { batteryId: id, threshold: alert.threshold, delivered: results.filter(Boolean).length, total: results.length });
    }
    const args = {
     p_battery_id: id, p_threshold: alert.threshold, p_claim_id: alert.claim_id, p_delivered: delivered,
    };
    // Repetă confirmarea o dată cu același ID dacă răspunsul bazei s-a pierdut.
    const finish = async () => (await rpc("bms_finish_alert", args)).ok;
    if (!await finish().catch(() => false) && !await finish().catch(() => false)) {
     console.warn("bms-update: alert state update failed", { batteryId: id, threshold: alert.threshold });
    }
   }
  } catch {
   console.warn("bms-update: alert claim failed", { batteryId: id });
  }
 }));
}


/* Generator: separate daily alerts; no change to standard SOC alerts. */
function generatorKinds(rows: Record<string, unknown>[], readingAt: string): string[] {
 const parts = new Intl.DateTimeFormat("en-GB", {timeZone:"Europe/Bucharest", weekday:"short", hour:"2-digit", minute:"2-digit", hourCycle:"h23"}).formatToParts(new Date(readingAt));
 const part = (type: string) => parts.find(x => x.type === type)?.value;
 if (!["Mon","Tue","Wed","Thu","Fri"].includes(part("weekday") || "")) return [];
 const minute = Number(part("hour")) * 60 + Number(part("minute"));
 const low = rows.filter(r => r.online === true && typeof r.soc === "number" && typeof r.current === "number" && r.current <= 0.5);
 if (!low.some(r => Number(r.soc) < 45)) return [];
 if (minute >= 1020 && minute < 1030) return ["final"];
 if (minute < 960 || minute >= 1020) return [];
 return low.some(r => Number(r.soc) < 40) ? ["45","40"] : ["45"];
}

async function processGeneratorAlerts(rows: Record<string, unknown>[], url: string, key: string, readingAt: string) {
 const kinds = generatorKinds(rows, readingAt);
 if (!kinds.length) return;
 const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
 const chatIds = [...new Set((Deno.env.get("TELEGRAM_CHAT_ID") || "").split(",").map(id => id.trim()).filter(id => /^-?\d+$/.test(id)))];
 if (!token || !chatIds.length) return;
 const rpc = (name: string, args: object) => fetch(url + "/rest/v1/rpc/" + name, {
  method:"POST", headers:{apikey:key, Authorization:"Bearer "+key,"Content-Type":"application/json"},
  body:JSON.stringify(args), signal:AbortSignal.timeout(alertTimeoutMs)
 });
 const status = rows.map(r => {
  const name = r.id === 1 ? batteryNames[1] : batteryNames[2];
  return name + ": " + (r.online === true ? String(r.soc).replace(".",",") + "% (" + (Number(r.current)>0.5?"încărcare":Number(r.current)<-0.5?"descărcare":"repaus") + ")" : "offline");
 }).join("\n");
 for (const kind of kinds) {
  try {
   const response = await rpc("bms_claim_generator",{p_kind:kind,p_reading_at:readingAt});
   if (!response.ok) throw new Error("claim");
   const claim = await response.json();
   if (typeof claim !== "string" || !claim) continue;
   const title = kind === "45" ? "🟡 Verificare baterii – sub 45%" : kind === "40" ? "🟠 Atenționare generator – sub 40%" : "⚠️ Verificare finală – ora 17:00";
   const advice = kind === "40" ? "Verificați necesitatea pornirii generatorului pentru încărcarea bateriilor înainte de plecare." : kind === "final" ? "Mai este aproximativ o oră până la încheierea programului. Verificați rezerva pentru noapte." : "Nivel redus înainte de încheierea programului. Verificați rezerva de energie.";
   const message = title + "\n" + status + "\n" + advice;
   const send = async (chatId: string) => {
    try {
     const res = await fetch("https://api.telegram.org/bot"+token+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:chatId,text:message}),signal:AbortSignal.timeout(alertTimeoutMs),redirect:"error"});
     return res.ok && (await res.json())?.ok === true;
    } catch { return false; }
   };
   const results = await Promise.all(chatIds.map(async id => await send(id) || await send(id)));
   if (!results.every(Boolean)) console.warn("bms-update: generator Telegram delivery incomplete",{kind,delivered:results.filter(Boolean).length,total:results.length});
   const finish = async () => (await rpc("bms_finish_generator",{p_claim_id:claim,p_delivered:results.some(Boolean)})).ok;
   if (!await finish().catch(()=>false) && !await finish().catch(()=>false)) console.warn("bms-update: generator finish failed",{kind});
  } catch { console.warn("bms-update: generator alert failed",{kind}); }
 }
}

/* ESP32: diagnosticele se validează câmp cu câmp, separat de telemetria bateriilor.
   Valorile invalide devin NULL; întoarce null doar dacă "esp" lipsește (firmware vechi) sau nu e obiect. */
function parseEspStatus(esp: unknown, updatedAt: string): Record<string, unknown> | null {
 if (!esp || typeof esp !== "object" || Array.isArray(esp)) return null;
 const e = esp as Record<string, unknown>;
 const num = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;
 const int = (v: unknown, min: number, max: number) => { const n = num(v, min, max); return n !== null && Number.isInteger(n) ? n : null; };
 const ip = typeof e.ip === "string" && e.ip.length <= 15 && /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(e.ip) ? e.ip : null;
 /* Uptime: număr (sau șir numeric) în secunde; valorile fracționare se rotunjesc în jos. */
 const rawUptime = typeof e.uptime === "string" && e.uptime.trim() !== "" ? Number(e.uptime) : e.uptime;
 const uptimeNum = num(rawUptime, 0, 315_360_000);
 const uptime = uptimeNum === null ? null : Math.floor(uptimeNum);
 if (uptime === null && e.uptime != null) console.warn("bms-update: esp32 uptime rejected", { type: typeof e.uptime });
 return {
  id: 1,
  temperature: num(e.temperature, -40, 150),
  rssi: int(e.rssi, -127, 0),
  uptime_seconds: uptime,
  ip,
  updated_at: updatedAt,
 };
}

/* Scrie ultima stare ESP32 în esp32_status; erorile nu se propagă către telemetrie sau alerte. */
async function writeEspStatus(row: Record<string, unknown>, url: string, key: string) {
 try {
  const r = await fetch(url + "/rest/v1/esp32_status?on_conflict=id", {
   method: "POST",
   headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
   body: JSON.stringify(row),
   signal: AbortSignal.timeout(alertTimeoutMs),
  });
  if (!r.ok) console.warn("bms-update: esp32 status write failed", { status: r.status });
 } catch {
  console.warn("bms-update: esp32 status write failed");
 }
}

/* Importul jurnalelor folosește același token și scrie separat pentru fiecare BMS. */
type LogbookBatch = { id?: unknown; reported_count?: unknown; entries?: unknown };
async function importLogbooks(batches: (LogbookBatch | null)[], url: string, key: string) {
 const ids = batches.map(batch => batch?.id);
 if (batches.length < 1 || batches.length > 2 || new Set(ids).size !== ids.length ||
     ids.some(id => id !== 1 && id !== 2)) {
  return Response.json({ error: "logbook ids" }, { status: 400 });
 }
 const results = await Promise.all(batches.map(async batch => {
  const { id, reported_count, entries } = batch ?? {};
  if (typeof reported_count !== "number" || !Number.isInteger(reported_count) ||
      reported_count < 0 || reported_count > 0xFFFFFFFF ||
      !Array.isArray(entries) || entries.length > 50) return false;
  try {
   const response = await fetch(url + "/rest/v1/rpc/bms_import_logbook", {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ p_battery_id: id, p_reported_count: reported_count, p_entries: entries }),
    signal: AbortSignal.timeout(5_000),
   });
   if (response.ok) return true;
   console.warn("bms-update: logbook import failed", { batteryId: id, status: response.status });
  } catch {
   console.warn("bms-update: logbook import failed", { batteryId: id });
  }
  return false;
 }));
 const synced = ids.filter((_, index) => results[index]);
 return Response.json({ ok: synced.length === ids.length, synced },
   { status: synced.length === ids.length ? 200 : 502 });
}

Deno.serve(async (req) => {
 /* Autentifică dispozitivul cu același token și păstrează răspunsurile existente. */
 const reply = (status: number, body: object) => Response.json(body, {status});
 if (req.method !== "POST") return reply(405,{error:"method"});
 const secret = Deno.env.get("BMS_DEVICE_TOKEN");
 if (!secret || secret.length < 32) return reply(503,{error:"not configured"});
 const supplied = req.headers.get("x-bms-token") || "";
 const enc = new TextEncoder();
 const a = new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(secret)));
 const b = new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(supplied)));
 let diff=0; for(let i=0;i<a.length;i++) diff |= a[i]^b[i];
 if(diff) return reply(401,{error:"unauthorized"});
 try {
 /* Validează ambele citiri înainte de a scrie telemetria. */
 const raw=await req.text();
 if(raw.length>4096) return reply(413,{error:"payload"});
 const data=JSON.parse(raw);
 /* Cererea separată de jurnal păstrează corpul original de telemetrie și intervalul său. */
 if (Array.isArray(data?.logbooks)) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  if (!key || !url) return reply(503, { error: "database configuration" });
  return await importLogbooks(data.logbooks, url, key);
 }
 if(!Array.isArray(data)||data.length!==2||!data.every(x=>x && typeof x==="object")||!data.some(x=>x.id===1)||!data.some(x=>x.id===2)) return reply(400,{error:"battery ids"});
 const fields=["soc","voltage","current","power","temperature","remaining_capacity","cell_delta"];
 const now=new Date().toISOString();
 const rows=[];
 for(const x of data){
 if(typeof x.online!=="boolean") return reply(400,{error:"online"});
 const row: Record<string,unknown>={id:x.id,online:x.online,updated_at:now};
 for(const f of fields){
 const v=x[f];
 if(x.online && (typeof v!=="number"||!Number.isFinite(v))) return reply(400,{error:f});
 if(x.online && f==="soc" && (v<0||v>100)) return reply(400,{error:f});
 row[f]=x.online?v:null;
 }
 rows.push(row);
 }
 /* Scrie ultima stare în bms_status înainte de a programa alertele. */
 const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 const url=Deno.env.get("SUPABASE_URL");
 if(!key||!url) return reply(503,{error:"database configuration"});
 /* Diagnosticele ESP32 (bateria 1) se scriu independent, în fundal, înaintea telemetriei. */
 try {
  const espRow=parseEspStatus(data.find(x=>x.id===1)?.esp, now);
  if(espRow) EdgeRuntime.waitUntil(writeEspStatus(espRow, url, key));
 } catch {
  console.warn("bms-update: esp32 diagnostics skipped");
 }
 const r=await fetch(url+"/rest/v1/bms_status?on_conflict=id",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(rows)});
 if(!r.ok) return reply(502,{error:"database update"});
 try {
  EdgeRuntime.waitUntil(processBatteryAlerts(rows, url, key).catch(() => {
   console.warn("bms-update: alert processing failed");
  }));
  EdgeRuntime.waitUntil(processGeneratorAlerts(rows, url, key, now).catch(() => { console.warn("bms-update: generator processing failed"); }));
 } catch {
  console.warn("bms-update: alert scheduling failed");
 }
 return reply(200,{ok:true});
 } catch {return reply(400,{error:"invalid request"});}
});
