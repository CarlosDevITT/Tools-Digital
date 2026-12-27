import {neon,getSession,validUuid,fetchAll,upsertRows,isPermanentSyncError} from "./client.js?v=5.68.0";
import {flushCloudDeletions,forgetCloudDeletion} from "./sync-queue.js?v=5.68.0";
import {noteRow} from "./notes.js?v=5.68.0";
import {txRow} from "./finance.js?v=5.68.0";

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
export async function pushCloud(snapshot){
 const s=await getSession();if(!s)return false;const owner=s.user.id;
 const notes=(snapshot.notes||[]).map(n=>noteRow(n,owner)),ownTransactions=(snapshot.transactions||[]).filter(t=>!t.ownerId||t.ownerId===owner),transactions=await Promise.all(ownTransactions.map(t=>txRow(t,owner)));
 // Tombstones primeiro: o que foi excluído localmente não volta no pull.
 const errors=[];
 const step=async(fn)=>{try{await fn()}catch(e){errors.push(e);if(!isPermanentSyncError(e))throw e;console.warn("pushCloud: erro permanente ignorado:",e?.code||"",e?.message||e)}};
 await step(()=>flushCloudDeletions(owner,snapshot.deletions));
 await step(()=>upsertRows("notes",notes));
 await step(()=>upsertRows("transactions",transactions));
 // Favoritos reconciliam nos dois sentidos (antes o push só inseria:
 // desfavoritar offline/backup restaurado nunca apagava na nuvem).
 await step(()=>replaceCloudFavorites(snapshot.favorites||[]));
 const usageRows=Object.entries(snapshot.usage||{}).map(([id,count])=>({owner_id:owner,tool_id:id,access_count:Number(count)||0,last_accessed_at:new Date().toISOString()}));
 await step(()=>upsertRows("tool_usage",usageRows,{onConflict:"owner_id,tool_id"}));
 return true
}
export async function deleteCloudRecord(table,id){if(!["notes","transactions"].includes(table)||!validUuid(id))return false;const s=await getSession();if(!s)return false;const r=await neon.from(table).delete().eq("id",id).eq("owner_id",s.user.id);if(r.error)throw r.error;forgetCloudDeletion(table,id);return true}
export async function deleteCloudFavorite(toolId){const s=await getSession();if(!s)return false;const r=await neon.from("favorites").delete().eq("owner_id",s.user.id).eq("tool_id",toolId);if(r.error)throw r.error;return true}
export async function replaceCloudFavorites(toolIds=[]){const s=await getSession();if(!s)return false;const cur=await neon.from("favorites").select("tool_id");if(cur.error)throw cur.error;const remote=new Set((cur.data||[]).map(x=>x.tool_id)),local=new Set(toolIds);for(const id of local)if(!remote.has(id)){const r=await neon.from("favorites").insert({owner_id:s.user.id,tool_id:id});if(r.error)throw r.error}for(const id of remote)if(!local.has(id)){const r=await neon.from("favorites").delete().eq("owner_id",s.user.id).eq("tool_id",id);if(r.error)throw r.error}return true}
