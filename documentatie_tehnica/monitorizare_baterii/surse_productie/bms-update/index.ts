Deno.serve(async (req) => {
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
 const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 const url=Deno.env.get("SUPABASE_URL");
 if(!key||!url) return reply(503,{error:"database configuration"});
 const r=await fetch(url+"/rest/v1/bms_status?on_conflict=id",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(rows)});
 if(!r.ok) return reply(502,{error:"database update"});
 return reply(200,{ok:true});
 } catch {return reply(400,{error:"invalid request"});}
});