import{esc}from"../lib/dom.js?v=5.73.1";

export async function restoreSession({getSession,loadAccountData,hydrateCloud,state}) {
  const session=await getSession();
  if(!session) return null;
  state.session=session;
  await Promise.all([hydrateCloud({firstSync:false}),loadAccountData()]);
  return session;
}
export function clearSessionState(state){
  state.session=null;state.profile=null;state.workspaces=[];state.cloudProjects=[];
  state.cloudActivity=[];state.cloudFlows=[];
}

// Avatar do perfil na topbar (o main chama explicitamente
// a cada render, sem observer global).
export function paintProfileAvatar(state){const button=document.querySelector("#accountBtn");if(!button)return;const user=state?.session?.user||{},profile=state?.profile||{},name=profile.display_name||user.name||user.email?.split("@")[0]||"Usuário",initials=name.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join("").toUpperCase()||"TD",avatar=profile.avatar_url||"",key=name+"|"+avatar;if(button.dataset.profilePaintKey===key)return;button.dataset.profilePaintKey=key;const html=avatar?'<img src="'+esc(avatar)+'" alt="Foto de '+esc(name)+'" loading="lazy" decoding="async">':esc(initials);if(button.innerHTML!==html)button.innerHTML=html;button.title=name;button.setAttribute("aria-label","Minha conta · "+name)}

// Chaves locais com dados do usuário: removidas no logout para não
// vazar notas/financeiro/atividade no próximo uso do dispositivo.
const SENSITIVE_LOCAL_KEYS=["td:notes","td:transactions","td:activity","td:favorites","td:recent","td:usage","td:finance:member","td:finance:scope","td:flows:v2","td:flow:v1","td:ai-ops:v1","td:ai-ops:pending","td:flows:pending","td:infra","td:sync:pending","td:sync:deletions","td:sync:last-error-sig","td:ops:queue","td:onboarding:family","td:neon:migrated","td:github:repos","td:github:pins","td:telegram:fixed-bills:last","td:telegram:last-test"];
const SENSITIVE_LOCAL_PREFIXES=["td:tools:cockpit:v3:","td:tools:cockpit:v4:","td:personal-tools-migration:"];
// Preferências não sensíveis preservadas dentro de td:settings
// (activeWorkspace sai: é vínculo com a conta que deslogou).
const KEPT_SETTING_KEYS=["theme","compactNav","reduceMotion","navOrder","startPage","autoSync"];
export function clearLocalUserData(state){
  try{
    SENSITIVE_LOCAL_KEYS.forEach(key=>localStorage.removeItem(key));
    Object.keys(localStorage).filter(key=>SENSITIVE_LOCAL_PREFIXES.some(prefix=>key.startsWith(prefix))).forEach(key=>localStorage.removeItem(key));
    const kept={};KEPT_SETTING_KEYS.forEach(key=>{if(state?.settings?.[key]!==undefined)kept[key]=state.settings[key]});
    localStorage.setItem("td:settings",JSON.stringify(kept));
  }catch{}
  if(state){
    state.notes=[];state.transactions=[];state.activity=[];state.favorites=new Set();state.recent=[];state.usage={};
    state.infrastructure=null;state.access=null;state.adminUsers=[];
    if(state.settings)state.settings.activeWorkspace="";
  }
}
