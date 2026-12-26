import {neon,getSession,validUuid,uuid,fetchAll,upsertRows,isPermanentSyncError} from "./client.js?v=5.64.2";

// ---------------------------------------------------------------------------
// Sincronização (Lote 9): padrão único para todos os módulos.
// - fetchAll pagina a Data API (sem truncar em 1000 linhas);
// - exclusões offline ficam numa fila local (tombstones) e são
//   propagadas no próximo pushCloud, em vez de a linha "ressuscitar"
//   no próximo pull;
// - mapeamentos snake_case (banco) <-> camelCase (app) vivem só aqui.
// ---------------------------------------------------------------------------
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
// Fila offline de operações (v5.64.2): módulos direto-na-nuvem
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
export function isNetworkError(e){
 if(typeof navigator!=="undefined"&&navigator.onLine===false)return true;
 const msg=String(e?.message||e||"");
 return e instanceof TypeError||/failed to fetch|load failed|network|timeout|timed out|abort|econnreset|socket/i.test(msg);
}
// 428C9/42703 incluídos: após o retry sem id do upsertRows, se ainda
// falhar é permanente — descarta a operação em vez de travar a fila.
const isPermanentError=isPermanentSyncError;
async function runOp(op){
 if(op.type==="upsert"){
  const rows=Array.isArray(op.payload)?op.payload:[op.payload];
  await upsertRows(op.table,rows,{onConflict:op.onConflict||"id"});
  return;
 }
 let q;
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
export async function writeOrQueue(ops){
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
export const softDeleteOp=(table,id,owner)=>({table,type:"delete",payload:{deleted_at:new Date().toISOString(),updated_at:new Date().toISOString()},filters:{id,owner_id:owner}});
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
export async function flushCloudDeletions(owner,extra=[]){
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
