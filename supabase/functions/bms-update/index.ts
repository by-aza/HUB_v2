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
 const chatId = Deno.env.get("TELEGRAM_CHAT_ID");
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
   if (alerts.length && (!token || !chatId)) {
    console.warn("bms-update: Telegram configuration missing");
   }

   for (const alert of alerts) {
    const delivered = !!(token && chatId) && await sendBatteryAlert(token, chatId, id, alert);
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
 const r=await fetch(url+"/rest/v1/bms_status?on_conflict=id",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(rows)});
 if(!r.ok) return reply(502,{error:"database update"});
 try {
  EdgeRuntime.waitUntil(processBatteryAlerts(rows, url, key).catch(() => {
   console.warn("bms-update: alert processing failed");
  }));
 } catch {
  console.warn("bms-update: alert scheduling failed");
 }
 return reply(200,{ok:true});
 } catch {return reply(400,{error:"invalid request"});}
});
