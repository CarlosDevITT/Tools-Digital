// Sincronização central (extraído do main.js, sem mudar comportamento).
import{$}from"../lib/dom.js?v=5.64.1";
import{refreshToolCockpit}from"../modules/tools-cockpit.js?v=5.64.1";
import{pushCloud,pullCloud,saveSettings,saveAiOperations,saveFlowDocument,addActivity,pushActivity,markSyncPending,refreshSyncPendingFlag,syncPending,flushOpsQueue,pendingCloudDeletions,listFlows}from"../services/neon.js?v=5.64.1";
export function createSync(ctx){
const {state,store,toast,render}=ctx;
function syncLabel(){if(!navigator.onLine)return["Offline","offline"];if(state.syncing)return["Sincronizando…","syncing"];if(store.get("td:sync:pending",false))return["Sincronização pendente","pending"];return["Sincronizado","synced"]}
function paintSyncStatus(){const el=$("#syncStatus");if(!el)return;const [label,status]=syncLabel();el.className="sync-status "+status;el.innerHTML=`<i></i><span>${label}</span>`}
let syncTimer=null,syncAgain=false;
function cloudSnapshot(){return{notes:state.notes,transactions:state.transactions,favorites:[...state.favorites],usage:state.usage,deletions:pendingCloudDeletions()}}
// Flush central (sincronização de módulos): além de notas/financeiro/
// favoritos/uso, a fila global também sobe settings/recentes, atividade
// local, AI Operations e Fluxos pendentes — antes esses módulos só
// tentavam de novo ao serem abertos, e a flag global era apagada sem eles.
async function flushPendingModules(){
 // Fila offline dos módulos direto-na-nuvem sobe primeiro, em ordem.
 const flushedOps=await flushOpsQueue();
 if(flushedOps)refreshToolCockpit().catch(e=>console.warn("Tools cockpit:",e));
 await pushCloud(cloudSnapshot());
 await saveSettings(state.settings);
 await pushActivity(state.activity);
 if(store.get("td:ai-ops:pending",false)){
  const d=store.get("td:ai-ops:v1",null);
  if(d){const ids=await saveAiOperations(d);(d.agents||[]).forEach((a,i)=>{if(ids?.agents?.[i])a.id=ids.agents[i]});(d.tasks||[]).forEach((x,i)=>{if(ids?.tasks?.[i])x.id=ids.tasks[i]});store.set("td:ai-ops:v1",d)}
  store.set("td:ai-ops:pending",false);
 }
 if(store.get("td:flows:pending",false)){
  const db=store.get("td:flows:v2",null);
  if(db?.flows?.length){for(const f of db.flows){const row=await saveFlowDocument(f);if(row?.id&&row.id!==f.id){if(db.active===f.id)db.active=row.id;f.id=row.id}}store.set("td:flows:v2",db);state.cloudFlows=await listFlows().catch(()=>state.cloudFlows)}
  store.set("td:flows:pending",false);
 }
 refreshSyncPendingFlag();
}
function queueCloudSync(){if(!state.session||!navigator.onLine||state.settings.autoSync===false)return;clearTimeout(syncTimer);syncTimer=setTimeout(async()=>{if(state.syncing){syncAgain=true;return}state.syncing=true;paintSyncStatus();try{await flushPendingModules()}catch(e){markSyncPending();console.warn("Neon sync:",e);toast("Salvo neste dispositivo · sincronização pendente","error")}finally{state.syncing=false;paintSyncStatus();if(syncAgain){syncAgain=false;queueCloudSync()}}},500)}
async function hydrateCloud({firstSync=false}={}){try{  // Alteração local pendente sobe ANTES do pull: sem isso o hydrate
  // sobrescrevia edição/exclusão offline com a cópia antiga da nuvem.
  if(state.session&&syncPending())await flushPendingModules();
  const cloud=await pullCloud();if(!cloud)return;state.session={user:cloud.user};
 state.notes=cloud.notes;state.transactions=cloud.transactions;state.favorites=new Set(cloud.favorites);state.usage=cloud.usage;
 store.set("td:notes",state.notes);store.set("td:transactions",state.transactions);store.set("td:favorites",[...state.favorites]);store.set("td:usage",state.usage);refreshSyncPendingFlag();  if(firstSync)store.set("td:neon:migrated",true);render()
 }catch(e){console.error("Neon hydrate:",e);toast("Não foi possível atualizar os dados da nuvem","error")}}
function audit(module,action,label){state.activity.unshift({id:crypto.randomUUID?.()||String(Date.now()),module,action,label,at:Date.now()});state.activity=state.activity.slice(0,100);store.set("td:activity",state.activity);if(state.session)addActivity(module,action,label).catch(()=>markSyncPending())}
return {syncLabel,paintSyncStatus,cloudSnapshot,flushPendingModules,queueCloudSync,hydrateCloud,audit};
}
