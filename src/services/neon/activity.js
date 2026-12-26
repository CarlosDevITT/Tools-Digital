import {neon,getSession,iso,validUuid} from "./client.js?v=5.64.0";

export async function listActivity(){const s=await getSession();if(!s)return[];const r=await neon.from("activity_logs").select("*").eq("owner_id",s.user.id).order("created_at",{ascending:false}).limit(100);if(r.error)throw r.error;return r.data||[]}
export async function addActivity(module,action,label="",metadata={}){const s=await getSession();if(!s)return;const r=await neon.from("activity_logs").insert({owner_id:s.user.id,module,action,label,metadata});if(r.error)throw r.error}
// Retry da atividade local (td:activity): upsert ignorando duplicatas
// pelo id local, para a fila offline subir sem duplicar no Neon.
export async function pushActivity(rows=[]){const s=await getSession();if(!s)return false;const clean=(rows||[]).filter(x=>validUuid(x?.id)).slice(0,100).map(x=>({id:x.id,owner_id:s.user.id,module:String(x.module||""),action:String(x.action||""),label:String(x.label||""),metadata:{},created_at:iso(x.at)}));for(let i=0;i<clean.length;i+=200){const r=await neon.from("activity_logs").upsert(clean.slice(i,i+200),{onConflict:"id",ignoreDuplicates:true});if(r.error)throw r.error}return true}
