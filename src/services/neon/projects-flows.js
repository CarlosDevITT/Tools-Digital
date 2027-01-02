import {neon,getSession,validUuid} from "./client.js?v=5.78.0";
import {forgetCloudDeletion} from "./sync-queue.js?v=5.78.0";

export async function listCloudProjects(){const s=await getSession();if(!s)return[];const r=await neon.from("projects").select("*").eq("owner_id",s.user.id).order("updated_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveCloudProject(input={}){
 const s=await getSession();if(!s)throw new Error("Sessão necessária");const projectLinks=Array.isArray(input.links)?input.links:(input.links&&typeof input.links==="object"?input.links:[]),row={owner_id:s.user.id,workspace_id:input.workspace_id||null,name:(input.name||"").trim(),description:(input.description||"").trim(),status:input.status||"active",links:projectLinks};if(!row.name)throw new Error("Nome obrigatório");const r=input.id?await neon.from("projects").update(row).eq("id",input.id).eq("owner_id",s.user.id).select("*").single():await neon.from("projects").insert(row).select("*").single();if(r.error)throw r.error;return r.data
}
export async function deleteCloudProject(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");const r=await neon.from("projects").delete().eq("id",id).eq("owner_id",s.user.id);if(r.error)throw r.error}
export async function listFlows(){const s=await getSession();if(!s)return[];const r=await neon.from("flows").select("*").eq("owner_id",s.user.id).order("updated_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveFlowDocument(flow){
 const s=await getSession();if(!s?.user?.id)throw new Error("Sessão indisponível para sincronizar o fluxo");
 const row={owner_id:s.user.id,name:flow.name||"Sem título",document:{xml:typeof flow.xml==="string"?flow.xml:"",legacy:{nodes:flow.nodes||[],edges:flow.edges||[]}}};
 if(validUuid(flow.id)){
  const updated=await neon.from("flows").update(row).eq("id",flow.id).eq("owner_id",s.user.id).select("*").maybeSingle();
  if(updated.error)throw updated.error;
  if(updated.data)return updated.data;
 }
 const created=await neon.from("flows").insert(row).select("*").single();
 if(created.error)throw created.error;
 return created.data
}
export async function deleteFlowDocument(id){if(!validUuid(id))return;const s=await getSession();if(!s)throw new Error("Sessão necessária");const r=await neon.from("flows").delete().eq("id",id).eq("owner_id",s.user.id);if(!r.error)forgetCloudDeletion("flows",id);if(r.error)throw r.error}

export async function migrateProjects(seed=[]){const s=await getSession();if(!s)return[];const current=await listCloudProjects();if(current.length)return current;for(const p of seed){const r=await neon.from("projects").insert({owner_id:s.user.id,name:p.name,description:p.description||"",status:(p.status||"").toLowerCase().includes("operacional")?"active":"active",links:(p.links||[]).map(([label,url])=>({label,url}))});if(r.error)throw r.error}return listCloudProjects()}
