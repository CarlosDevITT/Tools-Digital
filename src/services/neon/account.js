import {neon,auth,getSession} from "./client.js?v=5.71.0";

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
export async function listSettings(){const s=await getSession();if(!s)return{};const r=await neon.from("user_settings").select("settings").eq("owner_id",s.user.id).maybeSingle();if(r.error)throw r.error;return r.data?.settings||{}}
export async function saveSettings(settings){const s=await getSession();if(!s)return;const row={owner_id:s.user.id,settings,updated_at:new Date().toISOString()};const cur=await neon.from("user_settings").select("owner_id").eq("owner_id",s.user.id).maybeSingle();if(cur.error)throw cur.error;const r=cur.data?await neon.from("user_settings").update(row).eq("owner_id",s.user.id):await neon.from("user_settings").insert(row);if(r.error)throw r.error}
export async function requestPasswordReset(email,redirectTo=location.href){const r=await auth.requestPasswordReset({email,redirectTo});if(r?.error)throw r.error;return r?.data}

export async function getInfrastructureStatus(){const s=await getSession();if(!s)return null;const r=await neon.rpc("app_infrastructure_status");if(r.error)throw r.error;return r.data||null}

export async function getCurrentModuleAccess(){const s=await getSession();if(!s)return null;const r=await neon.rpc("current_module_access");if(r.error)throw r.error;return r.data||null}
export async function adminListUsers(){const s=await getSession();if(!s)return[];const r=await neon.rpc("admin_list_users");if(r.error)throw r.error;return r.data||[]}
export async function adminSetUserAccess(userId,modules,active=true,role="user"){const s=await getSession();if(!s)throw new Error("Sessão necessária");const r=await neon.rpc("admin_set_user_access",{p_user_id:userId,p_modules:modules,p_active:active,p_role:role});if(r.error)throw r.error;if(r.data?.ok===false)throw new Error(r.data.error||"Acesso negado");return r.data}
