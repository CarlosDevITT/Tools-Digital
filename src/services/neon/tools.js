import {neon,getSession,makeCloudId,iso,fetchAll} from "./client.js?v=5.65.1";
import {writeOrQueue,softDeleteOp,isNetworkError} from "./sync-queue.js?v=5.65.1";

export async function listToolCockpitSnapshot(since=null){
 const s=await getSession();if(!s)return null;
 // Full: só ativos. Incremental: inclui soft-deletes (deleted_at
 // preenchido) para a exclusão feita em outro dispositivo propagar —
 // antes o filtro is(deleted_at,null) escondia a exclusão e a linha
 // ficava viva no cache até o próximo full sync.
 const after=q=>since?q.gt("updated_at",since):q.is("deleted_at",null);
 const [tools,stacks,quickLinks,checklists,knowledge]=await Promise.all([
  fetchAll(()=>after(neon.from("tool_catalog").select("*,tool_categories(name,slug),tool_tag_links(tool_tags(name,slug))")).order("id")),
  fetchAll(()=>after(neon.from("tool_stacks").select("*,tool_stack_items(tool_id,position)")).order("id")),
  fetchAll(()=>after(neon.from("tool_quick_links").select("id,tool_id,label,url,type,updated_at,deleted_at")).order("id")),
  fetchAll(()=>after(neon.from("tool_checklist_templates").select("id,tool_id,title,description,updated_at,deleted_at,tool_checklist_items(id,label,position)")).order("id")),
  fetchAll(()=>after(neon.from("tool_knowledge_entries").select("id,tool_id,title,error_code,tags,updated_at,deleted_at")).order("id"))
 ]);
 return{userId:s.user.id,email:s.user.email||"",tools,stacks,quickLinks,checklists,knowledge,serverTime:new Date().toISOString()}
}
export async function getToolKnowledgeEntry(id){const s=await getSession();if(!s)return null;const r=await neon.from("tool_knowledge_entries").select("id,tool_id,title,body,error_code,tags,updated_at").eq("id",id).maybeSingle();if(r.error)throw r.error;return r.data||null}

export async function searchToolKnowledge(query,limit=30){const s=await getSession();if(!s)return[];const q=String(query||"").trim().replace(/[,%()]/g," ");if(!q)return[];const pattern="%"+q+"%";const r=await neon.from("tool_knowledge_entries").select("id,tool_id,title,error_code,tags,updated_at").is("deleted_at",null).or(`title.ilike.${pattern},body.ilike.${pattern},error_code.ilike.${pattern}`).order("updated_at",{ascending:false}).limit(limit);if(r.error)throw r.error;return r.data||[]}

export async function saveToolKnowledgeEntry(entry){
 const s=await getSession();if(!s)throw new Error("Sessão necessária");
 const row={id:entry.id||makeCloudId(),owner_id:s.user.id,tool_id:entry.toolId||null,title:entry.title?.trim()||"Sem título",body:entry.body||"",error_code:entry.errorCode?.trim()||null,tags:(entry.tags||[]).map(x=>String(x).trim().toLowerCase()).filter(Boolean),updated_at:new Date().toISOString(),deleted_at:null};
 const {queued}=await writeOrQueue([{table:"tool_knowledge_entries",type:"upsert",payload:row,onConflict:"id"}]);return{...row,queued}
}
export async function deleteToolKnowledgeEntry(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_knowledge_entries",id,s.user.id)])}
export async function saveToolChecklistTemplate(input){
 const s=await getSession();if(!s)throw new Error("Sessão necessária");const id=input.id||makeCloudId();
 const items=(input.items||[]).map((label,position)=>({id:makeCloudId(),template_id:id,label:String(label).trim(),position})).filter(x=>x.label);
 const ops=[{table:"tool_checklist_templates",type:"upsert",payload:{id,owner_id:s.user.id,tool_id:input.toolId||null,title:input.title?.trim()||"Checklist",description:input.description||"",updated_at:new Date().toISOString(),deleted_at:null},onConflict:"id"},{table:"tool_checklist_items",type:"delete",filters:{template_id:id}}];
 if(items.length)ops.push({table:"tool_checklist_items",type:"upsert",payload:items,onConflict:"id"});
 const {queued}=await writeOrQueue(ops);return{id,queued,tool_checklist_items:items}
}
export async function startToolChecklist(templateId,itemIds=[]){
 const s=await getSession();if(!s)throw new Error("Sessão necessária");const runId=makeCloudId();
 let ids=(itemIds||[]).filter(Boolean);
 if(!ids.length&&navigator.onLine!==false){const items=await neon.from("tool_checklist_items").select("id").eq("template_id",templateId);if(items.error)throw items.error;ids=(items.data||[]).map(i=>i.id)}
 const runItems=ids.map(item_id=>({run_id:runId,item_id,completed:false}));
 const ops=[{table:"tool_checklist_runs",type:"upsert",payload:{id:runId,owner_id:s.user.id,template_id:templateId},onConflict:"id"}];
 if(runItems.length)ops.push({table:"tool_checklist_run_items",type:"upsert",payload:runItems,onConflict:"run_id,item_id"});
 const {queued}=await writeOrQueue(ops);return{id:runId,template_id:templateId,completed_at:null,tool_checklist_run_items:runItems,queued}
}
export async function setToolChecklistItem(runId,itemId,completed){return writeOrQueue([{table:"tool_checklist_run_items",type:"update",payload:{completed:!!completed,completed_at:completed?new Date().toISOString():null},filters:{run_id:runId,item_id:itemId}}])}
export async function listToolChecklistRuns(templateId=null){const s=await getSession();if(!s)return[];let q=neon.from("tool_checklist_runs").select("*,tool_checklist_run_items(item_id,completed,completed_at)").order("updated_at",{ascending:false}).limit(100);if(templateId)q=q.eq("template_id",templateId);const r=await q;if(r.error)throw r.error;return r.data||[]}
export async function getActiveToolChecklistRun(templateId){const rows=await listToolChecklistRuns(templateId);return rows.find(x=>!x.completed_at)||null}
export async function completeToolChecklistRun(runId){const s=await getSession();if(!s)throw new Error("Sessão necessária");if(navigator.onLine!==false){const pending=await neon.from("tool_checklist_run_items").select("item_id").eq("run_id",runId).eq("completed",false).limit(1);if(pending.error&&!isNetworkError(pending.error))throw pending.error;if(!pending.error&&pending.data?.length)throw new Error("Conclua todas as etapas antes de finalizar.")}const completed_at=new Date().toISOString();const {queued}=await writeOrQueue([{table:"tool_checklist_runs",type:"update",payload:{completed_at},filters:{id:runId,owner_id:s.user.id}}]);return{id:runId,completed_at,queued}}
export async function deleteToolChecklistTemplate(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_checklist_templates",id,s.user.id)])}
export async function saveToolQuickLink(input){const s=await getSession();if(!s)throw new Error("Sessão necessária");const row={id:input.id||makeCloudId(),owner_id:s.user.id,tool_id:input.toolId||null,label:input.label?.trim()||"Link",url:input.url,type:["iso","driver","installer","other"].includes(input.type)?input.type:"other",updated_at:new Date().toISOString(),deleted_at:null};const {queued}=await writeOrQueue([{table:"tool_quick_links",type:"upsert",payload:row,onConflict:"id"}]);return{...row,queued}}

export async function listServiceOrders(){const s=await getSession();if(!s)return[];const r=await neon.from("tool_service_orders").select("*,tool_service_order_items(*)").eq("owner_id",s.user.id).is("deleted_at",null).order("created_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveServiceOrder(input){const s=await getSession();if(!s)throw new Error("Sessão necessária");const id=input.id||makeCloudId(),row={id,owner_id:s.user.id,customer_name:input.customerName?.trim()||"Cliente",customer_contact:input.customerContact?.trim()||null,equipment:input.equipment?.trim()||"",problem:input.problem||"",actions_performed:input.actionsPerformed||"",status:["open","in_progress","waiting","done","delivered","cancelled"].includes(input.status)?input.status:"open",notes:input.notes||"",updated_at:new Date().toISOString()};const items=(input.items||[]).filter(x=>x.description?.trim()).map((x,position)=>({id:makeCloudId(),service_order_id:id,description:x.description.trim(),quantity:Number(x.quantity)||1,unit_price:Number(x.unitPrice)||0,position}));const ops=[{table:"tool_service_orders",type:"upsert",payload:{...row,deleted_at:null},onConflict:"id"},{table:"tool_service_order_items",type:"delete",filters:{service_order_id:id}}];if(items.length)ops.push({table:"tool_service_order_items",type:"upsert",payload:items,onConflict:"id"});const {queued}=await writeOrQueue(ops);return{id,queued}}
export async function deleteServiceOrder(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_service_orders",id,s.user.id)])}
export async function listToolStacks(){const s=await getSession();if(!s)return[];const r=await neon.from("tool_stacks").select("*,tool_stack_items(tool_id,position)").eq("owner_id",s.user.id).is("deleted_at",null).order("updated_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveToolStack(input){const s=await getSession();if(!s)throw new Error("Sessão necessária");const id=input.id||makeCloudId(),row={id,owner_id:s.user.id,name:input.name?.trim()||"Workspace",description:input.description||"",updated_at:new Date().toISOString()};const items=[...new Set(input.toolIds||[])].map((tool_id,position)=>({stack_id:id,tool_id,position}));const ops=[{table:"tool_stacks",type:"upsert",payload:{...row,deleted_at:null},onConflict:"id"},{table:"tool_stack_items",type:"delete",filters:{stack_id:id}}];if(items.length)ops.push({table:"tool_stack_items",type:"upsert",payload:items,onConflict:"stack_id,tool_id"});const {queued}=await writeOrQueue(ops);return{id,queued,tool_stack_items:items}}
export async function deleteToolStack(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_stacks",id,s.user.id)])}

export async function listToolCategories(){const s=await getSession();if(!s)return[];const r=await neon.from("tool_categories").select("id,name,slug,position").is("deleted_at",null).order("position");if(r.error)throw r.error;return r.data||[]}
export async function saveCustomTool(input){const s=await getSession();if(!s)throw new Error("Sessão necessária");const id=input.id||("custom-"+crypto.randomUUID()),cycle=["monthly","annual","none"].includes(input.billingCycle)?input.billingCycle:"none",cost=input.saasCost===""||input.saasCost==null?null:Number(input.saasCost),currency=input.currency?String(input.currency).trim().toUpperCase():null;const row={id,owner_id:s.user.id,name:input.name?.trim()||"Ferramenta",normalized_name:(input.name?.trim()||"Ferramenta").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase(),category_id:Number(input.categoryId),description:input.description||"",kind:["custom_link","internal_system"].includes(input.kind)?input.kind:"custom_link",launch_url:input.launchUrl?.trim()||null,login_url:input.loginUrl?.trim()||null,icon:input.icon?.trim()||null,saas_cost:Number.isFinite(cost)?cost:null,currency:currency||null,billing_cycle:cycle,updated_at:new Date().toISOString(),deleted_at:null};const {queued}=await writeOrQueue([{table:"tool_catalog",type:"upsert",payload:row,onConflict:"id"}]);return{...row,queued}}
export async function deleteCustomTool(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_catalog",id,s.user.id)])}
