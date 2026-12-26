import {neon,getSession,iso,validUuid,uuid,fetchAll} from "./client.js?v=5.64.1";

// ---------------------------------------------------------------------------
// AI Operations <-> tabelas ai_* (antes o módulo era só localStorage e
// as tabelas da migration ai-operations.sql ficavam órfãs).
// Formato local preservado: campos extras do app (icon, task, chief,
// mode, jev, project, agent por nome, decision) viajam em config/input
// jsonb; ids locais não-uuid viram uuid na primeira sincronização e o
// módulo persiste os ids novos no cache local.
// ---------------------------------------------------------------------------
const aiAgentRow=(a,owner,extra={})=>({id:validUuid(a.id)?a.id:uuid(),owner_id:owner,name:a.name||"Agente",role:a.role||"",status:["idle","working","approval","blocked","error"].includes(a.status)?a.status:"idle",autonomy:["manual","assisted","autonomous"].includes(a.autonomy)?a.autonomy:"manual",tools:Array.isArray(a.tools)?a.tools:[],config:{icon:a.icon||"●",task:a.task||"",chief:!!a.chief,...extra},active:true,deleted_at:null,updated_at:new Date().toISOString()});
export async function loadAiOperations(){
 const s=await getSession();if(!s)return null;
 const [agents,tasks,activity]=await Promise.all([
  fetchAll(()=>neon.from("ai_agents").select("*").is("deleted_at",null).order("created_at").order("id")),
  fetchAll(()=>neon.from("ai_tasks").select("*").is("deleted_at",null).order("created_at").order("id")),
  neon.from("ai_activity_logs").select("*").order("created_at",{ascending:false}).limit(100).then(r=>{if(r.error)throw r.error;return r.data||[]})
 ]);
 if(!agents.length&&!tasks.length)return null;
 const chief=agents.find(a=>a.config?.chief)||agents[0];
 const agentName=id=>agents.find(a=>a.id===id)?.name||"";
 return{
  mode:chief?.config?.mode||"assisted",
  decisionEngine:chief?.config?.decisionEngine||"jev",
  jev:chief?.config?.jev||undefined,
  agents:agents.map(a=>({id:a.id,name:a.name,role:a.role,icon:a.config?.icon||"●",status:a.status,task:a.config?.task||"",tools:a.tools||[],autonomy:a.autonomy,chief:!!a.config?.chief})),
  tasks:tasks.map(x=>({id:x.id,title:x.title,description:x.description||"",project:x.input?.project||"",agent:x.input?.agent||agentName(x.assigned_agent_id),status:x.status,priority:x.priority,decision:x.input?.decision||undefined,createdAt:Date.parse(x.created_at)||Date.now()})),
  activity:activity.slice(0,100).map(x=>({id:x.id,text:x.message,at:Date.parse(x.created_at)||Date.now(),kind:x.metadata?.kind||x.event_type||"system"}))
 };
}
export async function saveAiOperations(data){
 const s=await getSession();if(!s)throw new Error("Sessão necessária");const owner=s.user.id;
 const agentRows=(data.agents||[]).map(a=>aiAgentRow(a,owner,a.chief?{mode:data.mode||"assisted",decisionEngine:data.decisionEngine||"jev",jev:data.jev||null}:{}));
 for(let i=0;i<agentRows.length;i+=200){const r=await neon.from("ai_agents").upsert(agentRows.slice(i,i+200),{onConflict:"id"});if(r.error)throw r.error}
 // Agente removido localmente vira soft-delete (não some sem rastro).
 const keep=new Set(agentRows.map(a=>a.id));
 const current=await fetchAll(()=>neon.from("ai_agents").select("id").is("deleted_at",null).order("id"));
 for(const row of current)if(!keep.has(row.id)){const r=await neon.from("ai_agents").update({active:false,deleted_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",row.id).eq("owner_id",owner);if(r.error)throw r.error}
 const byName=new Map(agentRows.map(a=>[a.name,a.id]));
 const taskRows=(data.tasks||[]).map(x=>({id:validUuid(x.id)?x.id:uuid(),owner_id:owner,title:x.title||"Tarefa",description:x.description||"",assigned_agent_id:byName.get(x.agent)||null,status:["backlog","running","approval","done","blocked","failed"].includes(x.status)?x.status:"backlog",priority:["low","normal","high","critical"].includes(x.priority)?x.priority:"normal",input:{project:x.project||"",agent:x.agent||"",decision:x.decision||null},output:{},deleted_at:null,updated_at:new Date().toISOString(),completed_at:x.status==="done"?new Date().toISOString():null}));
 for(let i=0;i<taskRows.length;i+=200){const r=await neon.from("ai_tasks").upsert(taskRows.slice(i,i+200),{onConflict:"id"});if(r.error)throw r.error}
 const keepTasks=new Set(taskRows.map(x=>x.id));
 const currentTasks=await fetchAll(()=>neon.from("ai_tasks").select("id").is("deleted_at",null).order("id"));
 for(const row of currentTasks)if(!keepTasks.has(row.id)){const r=await neon.from("ai_tasks").update({deleted_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",row.id).eq("owner_id",owner);if(r.error)throw r.error}
 const activityRows=(data.activity||[]).slice(0,100).map(x=>({id:validUuid(x.id)?x.id:uuid(),owner_id:owner,event_type:x.kind||"system",message:x.text||"",metadata:{kind:x.kind||"system"},created_at:iso(x.at)}));
 for(let i=0;i<activityRows.length;i+=200){const r=await neon.from("ai_activity_logs").upsert(activityRows.slice(i,i+200),{onConflict:"id",ignoreDuplicates:true});if(r.error)throw r.error}
 return{agents:agentRows.map(a=>a.id),tasks:taskRows.map(x=>x.id)};
}
