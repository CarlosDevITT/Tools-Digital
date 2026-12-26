import { createClient } from "https://esm.sh/@neondatabase/neon-js@0.7.0-beta?bundle";

const DATA_API_URL="https://ep-shy-hall-b4tnu7jl.apirest.c-6.us-east-2.aws.neon.tech/neondb/rest/v1";
const AUTH_URL="https://ep-shy-hall-b4tnu7jl.neonauth.c-6.us-east-2.aws.neon.tech/neondb/auth";

// Cliente único: informa Auth e Data API explicitamente.
// Passar só a URL da Data API fazia o SDK derivar um host de Auth inválido
// (neonauth.apirest...), causando ERR_CERT_COMMON_NAME_INVALID.
export const neon=createClient({
 auth:{url:AUTH_URL},
 dataApi:{url:DATA_API_URL}
});
export const auth=neon.auth;

let sessionCache=null,familyContextCache=null;export async function getSession(){if(sessionCache)return sessionCache;const {data,error}=await auth.getSession();if(error)throw error;sessionCache=data?.session?data:null;return sessionCache}
// Token fresco da sessão para chamar as funções serverless próprias
// (ex.: JEV). Não usa o sessionCache: o JWT do Neon Auth expira em
// minutos, então cada chamada pede um token válido ao SDK.
export async function getFreshAuthToken(){try{const {data,error}=await auth.getSession();if(error||!data?.session)return null;sessionCache=data;return data.session.token||data.token||null}catch{return null}}
export async function signIn(email,password){const r=await auth.signIn.email({email,password,rememberMe:true});if(r.error)throw r.error;sessionCache=null;familyContextCache=null;return r.data}
export async function signUp(name,email,password){const r=await auth.signUp.email({name,email,password});if(r.error)throw r.error;sessionCache=null;familyContextCache=null;return r.data}
export async function signOut(){const r=await auth.signOut();sessionCache=null;familyContextCache=null;if(r?.error)throw r.error}

const iso=n=>new Date(n||Date.now()).toISOString();
const validUuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v||"");
const uuid=()=>crypto.randomUUID();
export const makeCloudId=uuid;

// ---------------------------------------------------------------------------
// Sincronização (Lote 9): padrão único para todos os módulos.
// - fetchAll pagina a Data API (sem truncar em 1000 linhas);
// - exclusões offline ficam numa fila local (tombstones) e são
//   propagadas no próximo pushCloud, em vez de a linha "ressuscitar"
//   no próximo pull;
// - mapeamentos snake_case (banco) <-> camelCase (app) vivem só aqui.
// ---------------------------------------------------------------------------
const PAGE_SIZE=1000;
async function fetchAll(makeQuery){
 const rows=[];
 for(let from=0;;from+=PAGE_SIZE){
  const r=await makeQuery().range(from,from+PAGE_SIZE-1);
  if(r.error)throw r.error;
  rows.push(...(r.data||[]));
  if(!r.data||r.data.length<PAGE_SIZE)return rows;
 }
}
const DELETIONS_KEY="td:sync:deletions";
const DELETABLE_TABLES=["notes","transactions","flows"];
export function pendingCloudDeletions(){
 try{const rows=JSON.parse(localStorage.getItem(DELETIONS_KEY)||"[]");return Array.isArray(rows)?rows.filter(x=>DELETABLE_TABLES.includes(x?.table)&&validUuid(x?.id)):[]}catch{return[]}
}
function writeCloudDeletions(rows){try{localStorage.setItem(DELETIONS_KEY,JSON.stringify(rows))}catch{}}
export function rememberCloudDeletion(table,id){
 if(!DELETABLE_TABLES.includes(table)||!validUuid(id))return;
 const rows=pendingCloudDeletions();
 if(!rows.some(x=>x.table===table&&x.id===id))writeCloudDeletions([...rows,{table,id,at:Date.now()}]);
 try{localStorage.setItem("td:sync:pending","true")}catch{}
}
export function forgetCloudDeletion(table,id){
 writeCloudDeletions(pendingCloudDeletions().filter(x=>!(x.table===table&&x.id===id)));
}
// Flag global de pendência (Lote sincronização de módulos): um módulo
// NÃO apaga a pendência dos outros. Quem termina a própria escrita
// chama refreshSyncPendingFlag(), que recalcula a partir das filas
// (tombstones, AI Operations, Fluxos) em vez de gravar false direto.
const MODULE_PENDING_KEYS=["td:ai-ops:pending","td:flows:pending"];
export function syncPending(){
 try{
  if(pendingCloudDeletions().length)return true;
  if(pendingOps().length)return true;
  if(MODULE_PENDING_KEYS.some(k=>JSON.parse(localStorage.getItem(k)||"false")===true))return true;
  return JSON.parse(localStorage.getItem("td:sync:pending")||"false")===true;
 }catch{return false}
}
export function markSyncPending(){try{localStorage.setItem("td:sync:pending","true")}catch{}}
export function refreshSyncPendingFlag(){
 const pending=pendingCloudDeletions().length>0||pendingOps().length>0||MODULE_PENDING_KEYS.some(k=>{try{return JSON.parse(localStorage.getItem(k)||"false")===true}catch{return false}});
 try{localStorage.setItem("td:sync:pending",JSON.stringify(pending))}catch{}
 return pending;
}
// ---------------------------------------------------------------------------
// Fila offline de operações (v5.62.0): módulos direto-na-nuvem
// (stacks, checklists/SOP, conhecimento, ordens de serviço, cofre,
// custom tools/links rápidos) não perdem a escrita sem conexão.
// Cada operação é {id, table, type: upsert|update|delete, payload,
// filters, onConflict, createdAt, tries} e fica em td:ops:queue.
// - upsert idempotente pela PK/unique (onConflict);
// - delete com payload = soft-delete (update deleted_at por
//   id+owner_id); delete sem payload = remoção física, só para
//   tabelas filhas (itens de stack/SOP/OS) na troca do conjunto;
// - flush em ordem, para no primeiro erro de rede mantendo o resto;
// - erro permanente (validação/RLS/schema) descarta só aquela
//   operação, com log claro, e segue para as próximas;
// - cofre: só entra payload já criptografado (ciphertext/iv/salt),
//   exatamente como iria ao banco — senha em claro nunca é enfileirada.
// Logout/cadastro limpam a fila (clearLocalUserData em session.js).
// ---------------------------------------------------------------------------
const OPS_KEY="td:ops:queue";
const OPS_TABLES=["tool_catalog","tool_stacks","tool_stack_items","tool_quick_links","tool_checklist_templates","tool_checklist_items","tool_checklist_runs","tool_checklist_run_items","tool_knowledge_entries","tool_vault_items","tool_vault_audit","tool_service_orders","tool_service_order_items"];
export function pendingOps(){
 try{const rows=JSON.parse(localStorage.getItem(OPS_KEY)||"[]");return Array.isArray(rows)?rows.filter(x=>x&&OPS_TABLES.includes(x.table)&&["upsert","update","delete"].includes(x.type)):[]}catch{return[]}
}
function writeOps(rows){try{localStorage.setItem(OPS_KEY,JSON.stringify(rows))}catch{}}
export function enqueueOps(ops){
 const clean=(ops||[]).filter(x=>x&&OPS_TABLES.includes(x.table)).map(x=>({id:uuid(),createdAt:Date.now(),tries:0,...x}));
 if(!clean.length)return 0;
 writeOps([...pendingOps(),...clean]);
 markSyncPending();
 return clean.length;
}
function isNetworkError(e){
 if(typeof navigator!=="undefined"&&navigator.onLine===false)return true;
 const msg=String(e?.message||e||"");
 return e instanceof TypeError||/failed to fetch|load failed|network|timeout|timed out|abort|econnreset|socket/i.test(msg);
}
function isPermanentError(e){
 const code=String(e?.code||"");
 if(["22P02","23502","23503","23505","23514","42501","42P01","42703","PGRST200","PGRST204"].includes(code))return true;
 return [400,404,409,422].includes(Number(e?.status));
}
async function runOp(op){
 let q;
 if(op.type==="upsert")q=neon.from(op.table).upsert(op.payload,{onConflict:op.onConflict||"id"});
 else if(op.type==="update")q=neon.from(op.table).update(op.payload);
 else q=op.payload?neon.from(op.table).update(op.payload):neon.from(op.table).delete();
 for(const [col,val] of Object.entries(op.filters||{}))q=q.eq(col,val);
 const r=await q;
 if(r.error)throw r.error;
 return r;
}
// Tenta online primeiro; falhou por rede/offline, enfileira o que
// faltou (a partir da operação que falhou) e devolve queued:true
// para a UI avisar "salvo para sincronizar". Erro permanente sobe.
async function writeOrQueue(ops){
 for(let i=0;i<ops.length;i++){
  try{
   if(typeof navigator!=="undefined"&&navigator.onLine===false)throw new TypeError("offline");
   await runOp(ops[i]);
  }catch(e){
   if(!isNetworkError(e))throw e;
   enqueueOps(ops.slice(i));
   return{queued:true};
  }
 }
 return{queued:false};
}
const softDeleteOp=(table,id,owner)=>({table,type:"delete",payload:{deleted_at:new Date().toISOString(),updated_at:new Date().toISOString()},filters:{id,owner_id:owner}});
export async function flushOpsQueue(){
 const s=await getSession();if(!s)return 0;
 let queue=pendingOps(),flushed=0;
 while(queue.length){
  const op=queue[0];
  try{await runOp(op)}
  catch(e){
   if(isPermanentError(e)){
    console.warn("Fila offline: operação descartada (erro permanente)",op.table,op.type,e?.code||"",e?.message||e);
    queue=queue.slice(1);writeOps(queue);continue;
   }
   op.tries=(op.tries||0)+1;writeOps(queue);
   throw e;
  }
  queue=queue.slice(1);writeOps(queue);flushed++;
 }
 refreshSyncPendingFlag();
 return flushed;
}
async function flushCloudDeletions(owner,extra=[]){
 const queue=[...pendingCloudDeletions(),...(extra||[])];
 const seen=new Set(),done=[];
 for(const item of queue){
  const key=item.table+":"+item.id;
  if(seen.has(key)||!DELETABLE_TABLES.includes(item.table)||!validUuid(item.id))continue;
  seen.add(key);
  const r=await neon.from(item.table).delete().eq("id",item.id).eq("owner_id",owner);
  if(r.error)throw r.error;
  done.push(key);
 }
 if(done.length)writeCloudDeletions(pendingCloudDeletions().filter(x=>!done.includes(x.table+":"+x.id)));
}

function noteRow(n,owner){
 return {id:n.id,owner_id:owner,title:n.title||"",body:n.body||"",type:["book","event","concept","project","moc"].includes(n.type)?n.type:"concept",properties:n.properties&&typeof n.properties==="object"?n.properties:{},tags:Array.isArray(n.tags)?n.tags:[],pinned:!!n.pinned,favorite:!!n.favorite,created_at:iso(n.createdAt),updated_at:iso(n.updatedAt||n.createdAt)}
}
async function txRow(t,owner){
 const amount=Math.abs(Number(t.amount||0));const isFamily=t.financeScope!=="business"&&t.personalScope==="family";const family=isFamily?await getFamilyFinanceContext(true):null;if(isFamily&&!family?.id)throw new Error("Workspace familiar não encontrado. Sincronize o Workspace Família antes de salvar.");
 return {id:t.id,owner_id:owner,family_id:family?.id||null,description:t.description||"",category:t.category||"Geral",type:Number(t.amount)>=0?"in":"out",amount_cents:amount,occurred_on:new Date(t.createdAt||Date.now()).toISOString().slice(0,10),finance_scope:t.financeScope==="business"?"business":"personal",finance_entity_id:t.financeEntityId||null,counterparty:t.counterparty||null,finance_member_id:isFamily?(t.financeMemberId||family?.members?.find(m=>m.isMe)?.id||null):(t.financeMemberId||null),finance_account_id:t.financeAccountId||null,personal_scope:isFamily?"family":"individual",status:["paid","pending","overdue","cancelled"].includes(t.status)?t.status:"paid",recurrence:t.recurrence||null,due_on:t.dueOn||null,attachment_url:t.attachmentUrl||null,split_group_id:t.splitGroupId||null,notes:t.notes||null,metadata:t.metadata&&typeof t.metadata==="object"?t.metadata:{},created_at:iso(t.createdAt),updated_at:iso(t.updatedAt||t.createdAt)}
}
export async function pullCloud(){
 const s=await getSession();if(!s)return null;
 const [notes,tx,favs,usage]=await Promise.all([
  fetchAll(()=>neon.from("notes").select("*").order("updated_at",{ascending:false}).order("id")),
  fetchAll(()=>neon.from("transactions").select("*").order("occurred_on",{ascending:false}).order("id")),
  fetchAll(()=>neon.from("favorites").select("*").order("tool_id")),
  fetchAll(()=>neon.from("tool_usage").select("*").order("tool_id"))
 ]);
 return {user:s.user,notes:notes.map(n=>({id:n.id,title:n.title,body:n.body,type:n.type||"concept",properties:n.properties||{},tags:n.tags||[],pinned:n.pinned,favorite:n.favorite,createdAt:Date.parse(n.created_at),updatedAt:Date.parse(n.updated_at)})),transactions:tx.map(t=>({id:t.id,description:t.description,category:t.category,amount:(t.type==="out"?-1:1)*Number(t.amount_cents),financeScope:t.finance_scope||"personal",financeEntityId:t.finance_entity_id||null,counterparty:t.counterparty||"",financeMemberId:t.finance_member_id||null,financeAccountId:t.finance_account_id||null,personalScope:t.personal_scope||"individual",familyId:t.family_id||null,ownerId:t.owner_id||null,status:t.status||"paid",recurrence:t.recurrence||null,dueOn:t.due_on||null,attachmentUrl:t.attachment_url||null,splitGroupId:t.split_group_id||null,notes:t.notes||"",metadata:t.metadata||{},createdAt:Date.parse(t.created_at),updatedAt:Date.parse(t.updated_at)})),favorites:favs.map(x=>x.tool_id),usage:Object.fromEntries(usage.map(x=>[x.tool_id,Number(x.access_count)]))}
}
async function upsertRows(table,rows){
 // Upsert em lote pela PK (id): sem o select+insert/update linha a
 // linha de antes, que era lento e tinha corrida entre dispositivos.
 for(let i=0;i<rows.length;i+=200){
  const r=await neon.from(table).upsert(rows.slice(i,i+200),{onConflict:"id"});
  if(r.error)throw r.error;
 }
}
export async function pushCloud(snapshot){
 const s=await getSession();if(!s)return false;const owner=s.user.id;
 const notes=(snapshot.notes||[]).map(n=>noteRow(n,owner)),ownTransactions=(snapshot.transactions||[]).filter(t=>!t.ownerId||t.ownerId===owner),transactions=await Promise.all(ownTransactions.map(t=>txRow(t,owner)));
 // Tombstones primeiro: o que foi excluído localmente não volta no pull.
 await flushCloudDeletions(owner,snapshot.deletions);
 await upsertRows("notes",notes);await upsertRows("transactions",transactions);
 // Favoritos reconciliam nos dois sentidos (antes o push só inseria:
 // desfavoritar offline/backup restaurado nunca apagava na nuvem).
 await replaceCloudFavorites(snapshot.favorites||[]);
 const usageRows=Object.entries(snapshot.usage||{}).map(([id,count])=>({owner_id:owner,tool_id:id,access_count:Number(count)||0,last_accessed_at:new Date().toISOString()}));
 for(let i=0;i<usageRows.length;i+=200){
  const r=await neon.from("tool_usage").upsert(usageRows.slice(i,i+200),{onConflict:"owner_id,tool_id"});
  if(r.error)throw r.error;
 }
 return true
}
export async function saveFinanceTransaction(transaction){const s=await getSession();if(!s)throw new Error("Sessão necessária");const row=await txRow(transaction,s.user.id);await upsertRows("transactions",[row]);return true}
export async function deleteCloudRecord(table,id){if(!["notes","transactions"].includes(table)||!validUuid(id))return false;const s=await getSession();if(!s)return false;const r=await neon.from(table).delete().eq("id",id).eq("owner_id",s.user.id);if(r.error)throw r.error;forgetCloudDeletion(table,id);return true}
export async function deleteCloudFavorite(toolId){const s=await getSession();if(!s)return false;const r=await neon.from("favorites").delete().eq("owner_id",s.user.id).eq("tool_id",toolId);if(r.error)throw r.error;return true}
export async function replaceCloudFavorites(toolIds=[]){const s=await getSession();if(!s)return false;const cur=await neon.from("favorites").select("tool_id");if(cur.error)throw cur.error;const remote=new Set((cur.data||[]).map(x=>x.tool_id)),local=new Set(toolIds);for(const id of local)if(!remote.has(id)){const r=await neon.from("favorites").insert({owner_id:s.user.id,tool_id:id});if(r.error)throw r.error}for(const id of remote)if(!local.has(id)){const r=await neon.from("favorites").delete().eq("owner_id",s.user.id).eq("tool_id",id);if(r.error)throw r.error}return true}

export async function saveKnowledgeNote(note){const s=await getSession();if(!s)throw new Error("Sessão necessária");if(!note?.id||!note?.title)throw new Error("Nota inválida");await upsertRows("notes",[noteRow(note,s.user.id)]);return note}
export async function syncNoteLinks(noteId,titles=[]){const s=await getSession();if(!s)throw new Error("Sessão necessária");if(!validUuid(noteId))throw new Error("ID de nota inválido");const clean=[...new Set((titles||[]).map(x=>String(x).trim().toLocaleLowerCase()).filter(Boolean))];const all=await neon.from("notes").select("id,title").neq("id",noteId);if(all.error)throw all.error;const targets=(all.data||[]).filter(n=>clean.includes((n.title||"").trim().toLocaleLowerCase()));const del=await neon.from("note_links").delete().eq("source_note_id",noteId).eq("owner_id",s.user.id);if(del.error)throw del.error;for(const target of targets){const r=await neon.from("note_links").insert({owner_id:s.user.id,source_note_id:noteId,target_note_id:target.id});if(r.error)throw r.error}return targets}
export async function getNoteBacklinks(noteId){const s=await getSession();if(!s)return[];const lr=await neon.from("note_links").select("source_note_id").eq("target_note_id",noteId);if(lr.error)throw lr.error;const ids=[...new Set((lr.data||[]).map(x=>x.source_note_id))];if(!ids.length)return[];const nr=await neon.from("notes").select("id,title,type,tags,updated_at").in("id",ids);if(nr.error)throw nr.error;return nr.data||[]}
export async function getKnowledgeGraph(){const s=await getSession();if(!s)return{nodes:[],links:[]};const [nr,lr]=await Promise.all([neon.from("notes").select("id,title,type,tags"),neon.from("note_links").select("source_note_id,target_note_id")]);if(nr.error)throw nr.error;if(lr.error)throw lr.error;return{nodes:(nr.data||[]).map(n=>({id:n.id,title:n.title||"Sem título",type:n.type||"concept",tags:n.tags||[]})),links:(lr.data||[]).map(l=>({source:l.source_note_id,target:l.target_note_id}))}}
export async function searchKnowledgeNotes(query=""){const s=await getSession();if(!s)return[];const q=String(query).trim();let req=neon.from("notes").select("id,title,body,type,tags,properties,created_at,updated_at").order("updated_at",{ascending:false}).limit(100);if(q)req=req.or("title.ilike.%"+q.replace(/[%_,]/g,"")+"%,body.ilike.%"+q.replace(/[%_,]/g,"")+"%");const r=await req;if(r.error)throw r.error;return r.data||[]}
export async function listFinanceEntities(){const s=await getSession();if(!s)return[];const r=await neon.from("finance_entities").select("*").order("kind").order("name");if(r.error)throw r.error;return(r.data||[]).map(x=>({id:x.id,kind:x.kind,name:x.name,document:x.document||"",isDefault:!!x.is_default,metadata:x.metadata||{},createdAt:Date.parse(x.created_at),updatedAt:Date.parse(x.updated_at)}))}
export async function saveFinanceEntity(entity){const s=await getSession();if(!s)throw new Error("Sessão necessária");const row={owner_id:s.user.id,kind:entity.kind==="business"?"business":"personal",name:String(entity.name||"").trim(),document:entity.kind==="business"?String(entity.document||"").replace(/\D/g,"")||null:null,is_default:!!entity.isDefault,metadata:entity.metadata||{},updated_at:new Date().toISOString()};if(!row.name)throw new Error("Nome obrigatório");if(entity.id){const r=await neon.from("finance_entities").update(row).eq("id",entity.id).eq("owner_id",s.user.id).select("*").single();if(r.error)throw r.error;return r.data}const r=await neon.from("finance_entities").insert(row).select("*").single();if(r.error)throw r.error;return r.data}
export async function deleteFinanceEntity(id){const s=await getSession();if(!s)return false;const r=await neon.from("finance_entities").delete().eq("id",id).eq("owner_id",s.user.id);if(r.error)throw r.error;return true}
export async function getFamilyFinanceContext(force=false){const s=await getSession();if(!s)return null;if(familyContextCache&&!force)return familyContextCache;const me=await neon.from("finance_members").select("id,family_id,owner_id").eq("linked_auth_user_id",s.user.id).eq("active",true).maybeSingle();if(me.error)throw me.error;let familyId=me.data?.family_id||null,ownerId=me.data?.owner_id||null;if(!familyId){const mine=await neon.from("finance_families").select("id,owner_id").eq("owner_id",s.user.id).maybeSingle();if(mine.error)throw mine.error;familyId=mine.data?.id||null;ownerId=mine.data?.owner_id||s.user.id}if(!familyId)return null;const mr=await neon.from("finance_members").select("*").eq("family_id",familyId).eq("active",true).order("created_at",{ascending:true});if(mr.error)throw mr.error;familyContextCache={id:familyId,ownerId,members:(mr.data||[]).map(x=>({id:x.id,ownerId:x.owner_id,name:x.name,relationship:x.relationship||"",linkedAuthUserId:x.linked_auth_user_id||null,colorKey:x.color_key||"",active:x.active,isMe:x.linked_auth_user_id===s.user.id,isOwner:x.linked_auth_user_id===ownerId}))};return familyContextCache}
export async function listFinanceMembers(){const ctx=await getFamilyFinanceContext();return ctx?.members||[]}
export async function saveFinanceMember(member){const s=await getSession();if(!s)throw new Error("Sessão necessária");const family=await getFamilyFinanceContext(true).catch(()=>null);const row={owner_id:s.user.id,family_id:member.familyId||family?.id||null,name:String(member.name||"").trim(),relationship:String(member.relationship||"").trim()||null,color_key:member.colorKey||null,active:true,updated_at:new Date().toISOString()};if(!row.name)throw new Error("Nome obrigatório");if(member.id){const r=await neon.from("finance_members").update(row).eq("id",member.id).eq("owner_id",s.user.id).select("*").single();if(r.error)throw r.error;return r.data}const r=await neon.from("finance_members").insert(row).select("*").single();if(r.error)throw r.error;return r.data}
export async function deleteFinanceMember(id){const s=await getSession();if(!s)return false;const r=await neon.from("finance_members").update({active:false,updated_at:new Date().toISOString()}).eq("id",id).eq("owner_id",s.user.id);if(r.error)throw r.error;return true}
export async function listFinanceAccounts(){const s=await getSession();if(!s)return[];const r=await neon.from("finance_accounts").select("*").eq("active",true).order("name");if(r.error)throw r.error;return(r.data||[]).map(x=>({id:x.id,memberId:x.member_id||null,name:x.name,type:x.account_type,ownership:x.ownership,openingBalance:Number(x.opening_balance_cents)||0,creditLimit:Number(x.credit_limit_cents)||0,closingDay:x.closing_day||null,dueDay:x.due_day||null,metadata:x.metadata||{}}))}
export async function saveFinanceAccount(account){const s=await getSession();if(!s)throw new Error("Sessão necessária");const allowed=["checking","savings","cash","investment","credit","other"],row={owner_id:s.user.id,member_id:account.memberId||null,name:String(account.name||"").trim(),account_type:allowed.includes(account.type)?account.type:"checking",ownership:account.ownership==="shared"?"shared":"individual",opening_balance_cents:Number(account.openingBalance)||0,credit_limit_cents:Number(account.creditLimit)||0,closing_day:account.closingDay||null,due_day:account.dueDay||null,metadata:account.metadata||{},active:true,updated_at:new Date().toISOString()};if(!row.name)throw new Error("Nome obrigatório");const r=account.id?await neon.from("finance_accounts").update(row).eq("id",account.id).eq("owner_id",s.user.id).select("*").single():await neon.from("finance_accounts").insert(row).select("*").single();if(r.error)throw r.error;return r.data}
export async function deleteFinanceAccount(id){const s=await getSession();if(!s)return false;const r=await neon.from("finance_accounts").update({active:false,updated_at:new Date().toISOString()}).eq("id",id).eq("owner_id",s.user.id);if(r.error)throw r.error;return true}
export async function createFinanceInvite(input,emailLegacy=""){const s=await getSession();if(!s)throw new Error("Sessão necessária");const data=typeof input==="object"?input:{memberId:input,email:emailLegacy};const memberId=data.memberId||null,email=String(data.email||"").trim().toLowerCase(),name=String(data.name||"").trim(),relationship=String(data.relationship||"").trim();if(!email)throw new Error("Informe o e-mail da pessoa");if(memberId){const member=await neon.from("finance_members").select("id").eq("id",memberId).eq("owner_id",s.user.id).maybeSingle();if(member.error)throw member.error;if(!member.data)throw new Error("Pessoa não encontrada")}let revoke=neon.from("finance_invites").update({status:"revoked"}).eq("owner_id",s.user.id).eq("status","pending");revoke=memberId?revoke.eq("member_id",memberId):revoke.eq("email",email);await revoke;const family=await getFamilyFinanceContext(true).catch(()=>null);const payload={owner_id:s.user.id,family_id:family?.id||null,email,invited_name:name||null,invited_relationship:relationship||null};if(memberId)payload.member_id=memberId;const r=await neon.from("finance_invites").insert(payload).select("*").single();if(r.error)throw r.error;return{id:r.data.id,token:r.data.token,status:r.data.status,expiresAt:r.data.expires_at,email:r.data.email||"",name:r.data.invited_name||name,relationship:r.data.invited_relationship||relationship}}
export async function listFinanceInvites(){const s=await getSession();if(!s)return[];const r=await neon.from("finance_invites").select("*").eq("owner_id",s.user.id).order("created_at",{ascending:false});if(r.error)throw r.error;return(r.data||[]).map(x=>({id:x.id,memberId:x.member_id||null,email:x.email||"",name:x.invited_name||"",relationship:x.invited_relationship||"",token:x.token,status:x.status,expiresAt:x.expires_at,acceptedBy:x.accepted_by||null}))}
export async function reconcileFamilyMemberships(){const s=await getSession();if(!s)return{repaired:0};const [inv,members]=await Promise.all([neon.from("finance_invites").select("*").eq("owner_id",s.user.id).eq("status","accepted"),neon.from("finance_members").select("*").eq("owner_id",s.user.id).eq("active",true)]);if(inv.error)throw inv.error;if(members.error)throw members.error;let repaired=0;for(const i of inv.data||[]){if(!i.accepted_by)continue;let m=(members.data||[]).find(x=>x.id===i.member_id)|| (members.data||[]).find(x=>String(x.name||"").trim().toLowerCase()===String(i.invited_name||"").trim().toLowerCase());if(!m)continue;if(m.linked_auth_user_id!==i.accepted_by){const u=await neon.from("finance_members").update({linked_auth_user_id:i.accepted_by,updated_at:new Date().toISOString()}).eq("id",m.id).eq("owner_id",s.user.id);if(u.error)throw u.error;repaired++}if(i.member_id!==m.id){const u=await neon.from("finance_invites").update({member_id:m.id}).eq("id",i.id).eq("owner_id",s.user.id);if(u.error)throw u.error}}familyContextCache=null;return{repaired}}
export async function getFinanceInvite(token){const s=await getSession();if(!s)return null;const r=await neon.from("finance_invites").select("*").eq("token",token).eq("status","pending").maybeSingle();if(r.error)throw r.error;return r.data||null}
export async function acceptFinanceInvite(token){const s=await getSession();if(!s)throw new Error("Faça login antes de aceitar o convite");const r=await neon.rpc("family_invite_accept",{p_token:token});if(r.error)throw new Error(r.error.message||"Falha ao aceitar convite");const data=Array.isArray(r.data)?r.data[0]:r.data;if(!data?.id)throw new Error("Convite inválido ou expirado");return data}
export async function cloudCounts(){
 const s=await getSession();if(!s)return null;
 const [n,t,f,u]=await Promise.all([
  neon.from("notes").select("id"),
  neon.from("transactions").select("id"),
  neon.from("favorites").select("tool_id"),
  neon.from("tool_usage").select("tool_id")
 ]);
 for(const r of [n,t,f,u])if(r.error)throw r.error;
 return {notes:n.data?.length||0,transactions:t.data?.length||0,favorites:f.data?.length||0,usage:u.data?.length||0}
}

export async function getProfile(){
 const s=await getSession();if(!s)return null;const r=await neon.from("profiles").select("*").eq("auth_user_id",s.user.id).maybeSingle();if(r.error)throw r.error;return r.data
}
export async function saveProfile(input={}){
 const s=await getSession();if(!s)throw new Error("Sessão necessária");const row={auth_user_id:s.user.id,display_name:(input.display_name||"").trim()||s.user.name||"",avatar_url:(input.avatar_url||"").trim()||null};
 const current=await neon.from("profiles").select("id").eq("auth_user_id",s.user.id).maybeSingle();if(current.error)throw current.error;
 const r=current.data?await neon.from("profiles").update(row).eq("auth_user_id",s.user.id).select("*").single():await neon.from("profiles").insert(row).select("*").single();if(r.error)throw r.error;return r.data
}
export async function listWorkspaces(){const s=await getSession();if(!s)return[];const r=await neon.from("workspaces").select("*").eq("owner_id",s.user.id).order("updated_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveWorkspace(input={}){
 const s=await getSession();if(!s)throw new Error("Sessão necessária");const name=(input.name||"").trim();if(!name)throw new Error("Nome obrigatório");const slug=(input.slug||name).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,64)||"workspace";
 const row={owner_id:s.user.id,name,slug};let r;if(input.id)r=await neon.from("workspaces").update(row).eq("id",input.id).eq("owner_id",s.user.id).select("*").single();else r=await neon.from("workspaces").insert(row).select("*").single();if(r.error)throw r.error;return r.data
}
export async function deleteWorkspace(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");const r=await neon.from("workspaces").delete().eq("id",id).eq("owner_id",s.user.id);if(r.error)throw r.error}
export async function listCloudProjects(){const s=await getSession();if(!s)return[];const r=await neon.from("projects").select("*").eq("owner_id",s.user.id).order("updated_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveCloudProject(input={}){
 const s=await getSession();if(!s)throw new Error("Sessão necessária");const projectLinks=Array.isArray(input.links)?input.links:(input.links&&typeof input.links==="object"?input.links:[]),row={owner_id:s.user.id,workspace_id:input.workspace_id||null,name:(input.name||"").trim(),description:(input.description||"").trim(),status:input.status||"active",links:projectLinks};if(!row.name)throw new Error("Nome obrigatório");const r=input.id?await neon.from("projects").update(row).eq("id",input.id).eq("owner_id",s.user.id).select("*").single():await neon.from("projects").insert(row).select("*").single();if(r.error)throw r.error;return r.data
}
export async function deleteCloudProject(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");const r=await neon.from("projects").delete().eq("id",id).eq("owner_id",s.user.id);if(r.error)throw r.error}
export async function listActivity(){const s=await getSession();if(!s)return[];const r=await neon.from("activity_logs").select("*").eq("owner_id",s.user.id).order("created_at",{ascending:false}).limit(100);if(r.error)throw r.error;return r.data||[]}
export async function addActivity(module,action,label="",metadata={}){const s=await getSession();if(!s)return;const r=await neon.from("activity_logs").insert({owner_id:s.user.id,module,action,label,metadata});if(r.error)throw r.error}
// Retry da atividade local (td:activity): upsert ignorando duplicatas
// pelo id local, para a fila offline subir sem duplicar no Neon.
export async function pushActivity(rows=[]){const s=await getSession();if(!s)return false;const clean=(rows||[]).filter(x=>validUuid(x?.id)).slice(0,100).map(x=>({id:x.id,owner_id:s.user.id,module:String(x.module||""),action:String(x.action||""),label:String(x.label||""),metadata:{},created_at:iso(x.at)}));for(let i=0;i<clean.length;i+=200){const r=await neon.from("activity_logs").upsert(clean.slice(i,i+200),{onConflict:"id",ignoreDuplicates:true});if(r.error)throw r.error}return true}

export async function listFlows(){const s=await getSession();if(!s)return[];const r=await neon.from("flows").select("*").eq("owner_id",s.user.id).order("updated_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveFlowDocument(flow){
 const s=await getSession();if(!s?.user?.id)throw new Error("Sessão indisponível para sincronizar o fluxo");
 const row={owner_id:s.user.id,name:flow.name||"Sem título",document:{nodes:flow.nodes||[],edges:flow.edges||[]}};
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

export async function listSettings(){const s=await getSession();if(!s)return{};const r=await neon.from("user_settings").select("settings").eq("owner_id",s.user.id).maybeSingle();if(r.error)throw r.error;return r.data?.settings||{}}
export async function saveSettings(settings){const s=await getSession();if(!s)return;const row={owner_id:s.user.id,settings,updated_at:new Date().toISOString()};const cur=await neon.from("user_settings").select("owner_id").eq("owner_id",s.user.id).maybeSingle();if(cur.error)throw cur.error;const r=cur.data?await neon.from("user_settings").update(row).eq("owner_id",s.user.id):await neon.from("user_settings").insert(row);if(r.error)throw r.error}
export async function migrateProjects(seed=[]){const s=await getSession();if(!s)return[];const current=await listCloudProjects();if(current.length)return current;for(const p of seed){const r=await neon.from("projects").insert({owner_id:s.user.id,name:p.name,description:p.description||"",status:(p.status||"").toLowerCase().includes("operacional")?"active":"active",links:(p.links||[]).map(([label,url])=>({label,url}))});if(r.error)throw r.error}return listCloudProjects()}
export async function requestPasswordReset(email,redirectTo=location.href){const r=await auth.requestPasswordReset({email,redirectTo});if(r?.error)throw r.error;return r?.data}

export async function getInfrastructureStatus(){const s=await getSession();if(!s)return null;const r=await neon.rpc("app_infrastructure_status");if(r.error)throw r.error;return r.data||null}

export async function getCurrentModuleAccess(){const s=await getSession();if(!s)return null;const r=await neon.rpc("current_module_access");if(r.error)throw r.error;return r.data||null}
export async function adminListUsers(){const s=await getSession();if(!s)return[];const r=await neon.rpc("admin_list_users");if(r.error)throw r.error;return r.data||[]}
export async function adminSetUserAccess(userId,modules,active=true,role="user"){const s=await getSession();if(!s)throw new Error("Sessão necessária");const r=await neon.rpc("admin_set_user_access",{p_user_id:userId,p_modules:modules,p_active:active,p_role:role});if(r.error)throw r.error;if(r.data?.ok===false)throw new Error(r.data.error||"Acesso negado");return r.data}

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
export async function listToolChecklistRuns(templateId=null){const s=await getSession();if(!s)return[];let q=neon.from("tool_checklist_runs").select("*,tool_checklist_run_items(item_id,completed,completed_at)").order("created_at",{ascending:false}).limit(100);if(templateId)q=q.eq("template_id",templateId);const r=await q;if(r.error)throw r.error;return r.data||[]}
export async function getActiveToolChecklistRun(templateId){const rows=await listToolChecklistRuns(templateId);return rows.find(x=>!x.completed_at)||null}
export async function completeToolChecklistRun(runId){const s=await getSession();if(!s)throw new Error("Sessão necessária");if(navigator.onLine!==false){const pending=await neon.from("tool_checklist_run_items").select("item_id").eq("run_id",runId).eq("completed",false).limit(1);if(pending.error&&!isNetworkError(pending.error))throw pending.error;if(!pending.error&&pending.data?.length)throw new Error("Conclua todas as etapas antes de finalizar.")}const completed_at=new Date().toISOString();const {queued}=await writeOrQueue([{table:"tool_checklist_runs",type:"update",payload:{completed_at},filters:{id:runId,owner_id:s.user.id}}]);return{id:runId,completed_at,queued}}
export async function deleteToolChecklistTemplate(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_checklist_templates",id,s.user.id)])}
export async function saveToolQuickLink(input){const s=await getSession();if(!s)throw new Error("Sessão necessária");const row={id:input.id||makeCloudId(),owner_id:s.user.id,tool_id:input.toolId||null,label:input.label?.trim()||"Link",url:input.url,type:["iso","driver","installer","other"].includes(input.type)?input.type:"other",updated_at:new Date().toISOString(),deleted_at:null};const {queued}=await writeOrQueue([{table:"tool_quick_links",type:"upsert",payload:row,onConflict:"id"}]);return{...row,queued}}

export async function listVaultItems(){const s=await getSession();if(!s)return[];const r=await neon.from("tool_vault_items").select("id,ciphertext,iv,salt,kdf,kdf_iterations,created_at,updated_at").eq("owner_id",s.user.id).is("deleted_at",null).order("updated_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveVaultItem(input){const s=await getSession();if(!s)throw new Error("Sessão necessária");const row={id:input.id||makeCloudId(),owner_id:s.user.id,ciphertext:input.ciphertext,iv:input.iv,salt:input.salt,kdf:"PBKDF2-SHA256",kdf_iterations:input.iterations||310000,updated_at:new Date().toISOString()};const {queued}=await writeOrQueue([{table:"tool_vault_items",type:"upsert",payload:row,onConflict:"id"}]);return{id:row.id,updated_at:row.updated_at,queued}}
export async function deleteVaultItem(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_vault_items",id,s.user.id)])}
export async function logVaultAccess(itemId,action){const s=await getSession();if(!s)return;try{await writeOrQueue([{table:"tool_vault_audit",type:"upsert",payload:{id:makeCloudId(),owner_id:s.user.id,vault_item_id:itemId||null,action:String(action||"access").slice(0,80)},onConflict:"id"}])}catch(e){console.warn("Vault audit:",e)}}
export async function listVaultAudit(limit=50){const s=await getSession();if(!s)return[];const r=await neon.from("tool_vault_audit").select("id,vault_item_id,action,created_at").eq("owner_id",s.user.id).order("created_at",{ascending:false}).limit(limit);if(r.error)throw r.error;return r.data||[]}
export async function listServiceOrders(){const s=await getSession();if(!s)return[];const r=await neon.from("tool_service_orders").select("*,tool_service_order_items(*)").eq("owner_id",s.user.id).is("deleted_at",null).order("created_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveServiceOrder(input){const s=await getSession();if(!s)throw new Error("Sessão necessária");const id=input.id||makeCloudId(),row={id,owner_id:s.user.id,customer_name:input.customerName?.trim()||"Cliente",customer_contact:input.customerContact?.trim()||null,equipment:input.equipment?.trim()||"",problem:input.problem||"",actions_performed:input.actionsPerformed||"",status:["open","in_progress","waiting","done","delivered","cancelled"].includes(input.status)?input.status:"open",notes:input.notes||"",updated_at:new Date().toISOString()};const items=(input.items||[]).filter(x=>x.description?.trim()).map((x,position)=>({id:makeCloudId(),service_order_id:id,description:x.description.trim(),quantity:Number(x.quantity)||1,unit_price:Number(x.unitPrice)||0,position}));const ops=[{table:"tool_service_orders",type:"upsert",payload:{...row,deleted_at:null},onConflict:"id"},{table:"tool_service_order_items",type:"delete",filters:{service_order_id:id}}];if(items.length)ops.push({table:"tool_service_order_items",type:"upsert",payload:items,onConflict:"id"});const {queued}=await writeOrQueue(ops);return{id,queued}}
export async function deleteServiceOrder(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_service_orders",id,s.user.id)])}
export async function listToolStacks(){const s=await getSession();if(!s)return[];const r=await neon.from("tool_stacks").select("*,tool_stack_items(tool_id,position)").eq("owner_id",s.user.id).is("deleted_at",null).order("updated_at",{ascending:false});if(r.error)throw r.error;return r.data||[]}
export async function saveToolStack(input){const s=await getSession();if(!s)throw new Error("Sessão necessária");const id=input.id||makeCloudId(),row={id,owner_id:s.user.id,name:input.name?.trim()||"Workspace",description:input.description||"",updated_at:new Date().toISOString()};const items=[...new Set(input.toolIds||[])].map((tool_id,position)=>({stack_id:id,tool_id,position}));const ops=[{table:"tool_stacks",type:"upsert",payload:{...row,deleted_at:null},onConflict:"id"},{table:"tool_stack_items",type:"delete",filters:{stack_id:id}}];if(items.length)ops.push({table:"tool_stack_items",type:"upsert",payload:items,onConflict:"stack_id,tool_id"});const {queued}=await writeOrQueue(ops);return{id,queued,tool_stack_items:items}}
export async function deleteToolStack(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_stacks",id,s.user.id)])}

export async function listToolCategories(){const s=await getSession();if(!s)return[];const r=await neon.from("tool_categories").select("id,name,slug,position").is("deleted_at",null).order("position");if(r.error)throw r.error;return r.data||[]}
export async function saveCustomTool(input){const s=await getSession();if(!s)throw new Error("Sessão necessária");const id=input.id||("custom-"+crypto.randomUUID()),cycle=["monthly","annual","none"].includes(input.billingCycle)?input.billingCycle:"none",cost=input.saasCost===""||input.saasCost==null?null:Number(input.saasCost),currency=input.currency?String(input.currency).trim().toUpperCase():null;const row={id,owner_id:s.user.id,name:input.name?.trim()||"Ferramenta",normalized_name:(input.name?.trim()||"Ferramenta").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase(),category_id:Number(input.categoryId),description:input.description||"",kind:["custom_link","internal_system"].includes(input.kind)?input.kind:"custom_link",launch_url:input.launchUrl?.trim()||null,login_url:input.loginUrl?.trim()||null,icon:input.icon?.trim()||null,saas_cost:Number.isFinite(cost)?cost:null,currency:currency||null,billing_cycle:cycle,updated_at:new Date().toISOString(),deleted_at:null};const {queued}=await writeOrQueue([{table:"tool_catalog",type:"upsert",payload:row,onConflict:"id"}]);return{...row,queued}}
export async function deleteCustomTool(id){const s=await getSession();if(!s)throw new Error("Sessão necessária");return writeOrQueue([softDeleteOp("tool_catalog",id,s.user.id)])}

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
