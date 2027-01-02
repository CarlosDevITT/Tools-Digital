// Tools Digital — orquestrador (Lote: divisão do main.js em src/views/).
// Estado global, rotas por view, render/bind e boot ficam aqui; cada tela
// vive em src/views/<domínio>.js e recebe contexto explícito (state +
// callbacks), sem importar o main.js e sem estado global novo.
import{$}from"./lib/dom.js?v=5.78.0";
import{initTooltips}from"./lib/data-ui.js?v=5.78.0";
import{alertConfirm,toast as toastLib}from"./lib/alerts.js?v=5.78.0";
import{getTools,refreshToolCockpit,getToolIdAliases,findTool}from"./modules/tools-cockpit.js?v=5.78.0";
import{bindToolOperations}from"./modules/tools-operations.js?v=5.78.0";
import{bindCustomTools}from"./modules/tools-custom.js?v=5.78.0";
const toolsProxy=new Proxy([],{get(_,p){const a=getTools();const v=a[p];return typeof v==="function"?v.bind(a):v}}),tools=toolsProxy;
import{restoreSession as restoreUserSession,clearSessionState,paintProfileAvatar}from"./modules/session.js?v=5.78.0";
import{bootstrapApp}from"./modules/bootstrap.js?v=5.78.0";
import{getSession,deleteWorkspace,deleteCloudProject,saveSettings,saveFlowDocument,deleteFlowDocument,loadAiOperations,saveAiOperations,makeCloudId,replaceCloudFavorites,refreshSyncPendingFlag}from"./services/neon.js?v=5.78.0";
import{createSync}from"./views/sync.js?v=5.78.0";
import{createNav}from"./views/nav.js?v=5.78.0";
import{createAdmin}from"./views/admin.js?v=5.78.0";
import{createToolCard}from"./views/tool-card.js?v=5.78.0";
import{createDashboard}from"./views/dashboard.js?v=5.78.0";
import{createToolsView}from"./views/tools-view.js?v=5.78.0";
import{createAccount}from"./views/account.js?v=5.78.0";
import{createCommandPalette}from"./views/command-palette.js?v=5.78.0";
import{initPomodoro,paintPomodoro}from"./modules/pomodoro.js?v=5.78.0";
import{initDuckAi}from"./modules/duck-ai.js?v=5.78.0";
const APP_VERSION="5.78.0";
const store={get:(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},set:(k,v)=>localStorage.setItem(k,JSON.stringify(v))};
let view="account",category="Todos",financeScope=store.get("td:finance:scope","personal"),financeEntities=[],financeMembers=[],financeAccounts=[],financeMemberFilter=store.get("td:finance:member","me");
const projects=[
{name:"Diamond Game",status:"Em desenvolvimento",description:"Plataforma 1x1 competitiva",links:[["Frontend","https://github.com/CarlosDevITT/Diamond-Game"],["Servidor","https://github.com/CarlosDevITT/Diamond-Game-Server"],["Appwrite","https://cloud.appwrite.io"],["Railway","https://railway.com"]]},
{name:"Ignite Restaurante",status:"Operacional",description:"Cardápio digital, PDV e PWA",links:[["Vercel","https://ignite-restaurant-kappa.vercel.app"],["Supabase","https://supabase.com/dashboard"]]},
{name:"States Service",status:"Em desenvolvimento",description:"Ecossistema de serviços States Softwares",links:[["GitHub","https://github.com/CarlosDevITT/States-All"],["Supabase","https://supabase.com/dashboard"]]}
];
const normalizeIds=items=>(items||[]).map(x=>({...x,id:/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x.id||"")?x.id:makeCloudId()}));
const state={favorites:new Set(store.get("td:favorites",[])),recent:store.get("td:recent",[]),usage:store.get("td:usage",{}),notes:normalizeIds(store.get("td:notes",[])),transactions:normalizeIds(store.get("td:transactions",[])),activity:store.get("td:activity",[]),session:null,syncing:false,profile:null,workspaces:[],cloudProjects:[],cloudActivity:[],cloudFlows:[],settings:store.get("td:settings",{activeWorkspace:"",autoSync:true}),infrastructure:store.get("td:infra",null),access:null,adminUsers:[]};
function toast(message,icon="success"){toastLib(message,icon==="error"?"error":icon==="info"?"info":"success")}
// Views com contexto explícito; callbacks entre views são preguiçosos
// (arrow) para não criar import circular nem depender da ordem de criação.
const nav=createNav({state,goTo:next=>goTo(next)});
const {MASTER_EMAIL,NAV_ITEMS,DEFAULT_NAV_ORDER,ACCESS_MODULES,isMaster,allowedModules,canAccess,navOrder,applyNavOrder,navIcon}=nav;
const sync=createSync({state,store,toast,render:()=>render()});
const {syncLabel,paintSyncStatus,queueCloudSync,hydrateCloud,audit}=sync;
const toolCardView=createToolCard({state,store,queueCloudSync,toast});
const {toolCard,openTool}=toolCardView;
const dashboardView=createDashboard({state,store,tools,projects,toolCard,syncLabel,canAccess});
const {dashboard,bindDashboard,qrView,agentsView,flowView}=dashboardView;
const toolsViewModule=createToolsView({state,store,tools,toolCard,openTool,render:()=>render(),getCategory:()=>category,setCategory:v=>{category=v},getView:()=>view,replaceCloudFavorites,refreshSyncPendingFlag,rebindToolCards:()=>{bindToolActions();bindCustomTools({notify:toast,rerender:render})}});
const {toolsView,bindTools}=toolsViewModule;
const admin=createAdmin({state,toast,render:()=>render(),isMaster,NAV_ITEMS});
const account=createAccount({state,store,toast,render:()=>render(),goTo:next=>goTo(next),hydrateCloud,audit,MASTER_EMAIL,ACCESS_MODULES,loadAdminUsers:()=>admin.loadAdminUsers(),canAccess,resetFinance:()=>{financeScope="personal";financeMemberFilter="me";financeEntities=[];financeMembers=[];financeAccounts=[]},setFinanceData:({entities,members,accounts})=>{financeEntities=entities;financeMembers=members;financeAccounts=accounts},setView:v=>{view=v}});
const {logout,handleFamilyInvite,forgotPassword,authenticate,getAuthMode,setAuthMode,loadAccountData,accountView,profileDialog,workspaceDialog,cloudProjectDialog}=account;
const commandPalette=createCommandPalette({state,toast,goTo:next=>goTo(next),openTool,canAccess});
initPomodoro({toast,onOpen:()=>goTo("pomodoro")});
initDuckAi({toast});
const {openCommand}=commandPalette;
// Performance (v5.78.0): rotas pesadas carregam sob demanda (dynamic
// import com cache). Boot eager fica só com dashboard/ferramentas/conta/
// navegação/sync; projetos, financeiro, fluxo, AI, conversor, notas,
// configurações e QR baixam na primeira abertura (ou no hover do menu).
const idle=cb=>window.requestIdleCallback?requestIdleCallback(cb,{timeout:2500}):setTimeout(cb,400);
function applyInterfaceSettings(){const theme=["black","light","navy"].includes(state.settings.theme)?state.settings.theme:"black";document.documentElement.dataset.theme=theme;document.body.classList.toggle("compact-nav",state.settings.compactNav===true);document.body.classList.toggle("reduce-motion",state.settings.reduceMotion===true)}
const loadedRoutes={},loadingRoutes={};
function loadRoute(name){
 if(loadedRoutes[name])return Promise.resolve(loadedRoutes[name]);
 if(loadingRoutes[name])return loadingRoutes[name];
 const loaders={
  projects:()=>import("./modules/projects.js?v=5.78.0"),
  finance:()=>import("./modules/finance.js?v=5.78.0"),
  converter:()=>import("./modules/image-converter.js?v=5.78.0"),
  pairdrop:()=>import("./modules/pairdrop.js?v=5.78.0"),
  pomodoro:()=>import("./modules/pomodoro.js?v=5.78.0"),
  flow:()=>import("./modules/flow-tools.js?v=5.78.0"),
  agents:()=>import("./modules/ai-operations.js?v=5.78.0"),
  qrcode:()=>import("./modules/qr-code.js?v=5.78.0"),
  notes:async()=>{const mod=await import("./views/notes.js?v=5.78.0");return mod.createNotes({state,store,toast,render:()=>render(),audit,queueCloudSync,getView:()=>view})},
  settings:async()=>{const mod=await import("./views/settings.js?v=5.78.0");return mod.createSettings({state,store,toast,render:()=>render(),APP_VERSION,NAV_ITEMS,DEFAULT_NAV_ORDER,navOrder,applyNavOrder,adminUsersPanel:()=>admin.adminUsersPanel(),loadAdminUsers:()=>admin.loadAdminUsers(),editUserAccess:id=>admin.editUserAccess(id),hydrateCloud,loadAccountData,logout,checkForUpdates:(manual)=>checkForUpdates(manual),queueCloudSync,isMaster,navIcon,normalizeIds,getSwRegistration:()=>swRegistration})},
 };
 if(!loaders[name])return Promise.resolve(null);
 loadingRoutes[name]=loaders[name]().then(mod=>{loadedRoutes[name]=mod;delete loadingRoutes[name];return mod}).catch(e=>{delete loadingRoutes[name];throw e});
 return loadingRoutes[name];
}
const LAZY_VIEWS=new Set(["projects","finance","converter","pairdrop","pomodoro","notes","settings"]);
function routeSkeleton(){return '<div class="route-loading" role="status" aria-label="Carregando tela"><div class="route-loading-bar"></div><div class="route-loading-grid"><span></span><span></span><span></span><span></span></div><p>Carregando…</p></div>'}

// Financeiro novo (Lote 6): a tela vive em modules/finance.js;
// o main só entrega o contexto (estado, escopo e callbacks).
function financeCtx(){return{state,store,scope:financeScope,setScope:v=>{financeScope=v;store.set("td:finance:scope",v)},entities:financeEntities,members:financeMembers,accounts:financeAccounts,memberFilter:financeMemberFilter,setMemberFilter:v=>{financeMemberFilter=v;store.set("td:finance:member",v)},queueCloudSync,audit,render}}
function render(){applyInterfaceSettings();if(!state.session)view="account";else if(!canAccess(view))view=canAccess(state.settings.startPage)?state.settings.startPage:(allowedModules()[0]||"account");document.body.classList.toggle("auth-login",!state.session);document.body.classList.toggle("auth-ready",!!state.session);document.body.classList.remove("auth-boot");applyNavOrder();const v=$("#view");v.classList.toggle("view--full",view==="flow");
if(LAZY_VIEWS.has(view)&&!loadedRoutes[view]){const target=view;v.innerHTML=routeSkeleton();loadRoute(target).then(()=>{if(view===target)render()}).catch(e=>{console.warn("Rota lazy:",e);if(view===target){v.innerHTML='<div class="route-loading"><p>Não foi possível carregar esta tela.</p><button class="primary" id="routeRetry" type="button">Tentar novamente</button></div>';$("#routeRetry")?.addEventListener("click",()=>render())}});paintProfileAvatar(state);paintSyncStatus();return}
v.innerHTML=view==="dashboard"?dashboard():view==="tools"?toolsView():view==="projects"?loadedRoutes.projects.projects2View(state,projects):view==="agents"?agentsView():view==="qrcode"?qrView():view==="converter"?loadedRoutes.converter.converterView():view==="pairdrop"?loadedRoutes.pairdrop.pairdropView():view==="pomodoro"?loadedRoutes.pomodoro.pomodoroView():view==="flow"?flowView():view==="notes"?loadedRoutes.notes.notesView():view==="finance"?loadedRoutes.finance.financeView(financeCtx()):view==="settings"?loadedRoutes.settings.settingsView():accountView();bind();paintProfileAvatar(state);paintSyncStatus();initTooltips()}
function goTo(next){if(!state.session&&next!=="account"){view="account";render();return}if(state.session&&!canAccess(next)){toast("Você não possui acesso a este módulo","error");return}view=next;document.querySelectorAll("[data-view]").forEach(x=>x.classList.toggle("active",x.dataset.view===view));$("#sidebar")?.classList.remove("open");render()}
function bindToolActions(){document.querySelectorAll("[data-tool-action]").forEach(b=>b.onclick=e=>{e.stopPropagation();const t=findTool(b.dataset.toolId);if(!t)return;if(b.dataset.toolAction==="launch")return openTool(t.id);if(b.dataset.toolAction==="login"&&t.loginUrl){navigator.clipboard?.writeText(t.loginUrl);return toast("Link de login copiado")}if(b.dataset.toolAction==="notes"){goTo("notes");setTimeout(()=>{const s=document.querySelector("#noteSearch");if(s){s.value=t.name;s.dispatchEvent(new Event("input",{bubbles:true}))}},0)}});}
function bind(){paintPomodoro();if(view==="dashboard")bindDashboard();if(view==="finance")loadedRoutes.finance.bindFinance(financeCtx());if(view==="converter")loadedRoutes.converter.bindConverter({notify:toast});if(view==="pairdrop")loadedRoutes.pairdrop.bindPairdrop();if(view==="pomodoro")loadedRoutes.pomodoro.bindPomodoro();if(view==="agents"){const mount=$("#aiOperationsMount");if(mount){mount.innerHTML=routeSkeleton();loadRoute("agents").then(mod=>{if(view==="agents"&&mount.isConnected)mod.mountAiOperations(mount,{store,notify:toast,cloud:state.session?{load:loadAiOperations,save:saveAiOperations}:null})}).catch(e=>console.warn("AI lazy:",e))}}if(view==="settings")loadedRoutes.settings.bindSettings();if(view==="projects")loadedRoutes.projects.bindProjects2({state,onNew:()=>cloudProjectDialog(),onCustomize:(repo,linked)=>cloudProjectDialog(linked||null,{repo:repo.fullName,name:repo.name,description:repo.description,htmlUrl:repo.htmlUrl}),onEdit:id=>cloudProjectDialog(state.cloudProjects.find(p=>p.id===id)),onDelete:async id=>{const ok=(await alertConfirm({title:"Excluir projeto?",icon:"warning",showCancelButton:true,confirmButtonText:"Excluir",cancelButtonText:"Cancelar",background:"#080808",color:"#fff"})).isConfirmed;if(ok){await deleteCloudProject(id);await loadAccountData();toast("Projeto excluído");render()}}});if(view==="tools"){bindToolOperations({notify:toast});bindCustomTools({notify:toast,rerender:render})}if(view==="account"){if(!state.session){$("#authModeBtn")?.addEventListener("click",()=>{setAuthMode(getAuthMode()==="login"?"signup":"login");render()});$("#forgotPasswordBtn")?.addEventListener("click",forgotPassword);$("#authForm")?.addEventListener("submit",e=>{e.preventDefault();authenticate(getAuthMode())})}else{$("#editProfileBtn")?.addEventListener("click",profileDialog);$("#syncNowBtn")?.addEventListener("click",async()=>{await hydrateCloud();await loadAccountData();toast("Sincronizado");render()});$("#logoutBtn")?.addEventListener("click",logout);$("#activeWorkspace")?.addEventListener("change",async e=>{state.settings.activeWorkspace=e.target.value;store.set("td:settings",state.settings);await saveSettings(state.settings);toast("Workspace ativo atualizado");render()});$("#autoSyncToggle")?.addEventListener("change",async e=>{state.settings.autoSync=e.target.checked;store.set("td:settings",state.settings);await saveSettings(state.settings);toast("Preferência salva")});$("#newWorkspaceBtn")?.addEventListener("click",()=>workspaceDialog());document.querySelectorAll("[data-workspace-edit]").forEach(b=>b.onclick=()=>workspaceDialog(state.workspaces.find(w=>w.id===b.dataset.workspaceEdit)));document.querySelectorAll("[data-workspace-delete]").forEach(b=>b.onclick=async()=>{const ok=(await alertConfirm({title:"Excluir workspace?",text:"Projetos vinculados também podem ser removidos.",icon:"warning",showCancelButton:true,confirmButtonText:"Excluir",cancelButtonText:"Cancelar",background:"#080808",color:"#fff"})).isConfirmed;if(ok){await deleteWorkspace(b.dataset.workspaceDelete);await loadAccountData();toast("Workspace excluído");render()}});$("#newCloudProjectBtn")?.addEventListener("click",()=>cloudProjectDialog());document.querySelectorAll("[data-project-edit]").forEach(b=>b.onclick=()=>cloudProjectDialog(state.cloudProjects.find(p=>p.id===b.dataset.projectEdit)));document.querySelectorAll("[data-project-delete]").forEach(b=>b.onclick=async()=>{const ok=(await alertConfirm({title:"Excluir projeto?",icon:"warning",showCancelButton:true,confirmButtonText:"Excluir",cancelButtonText:"Cancelar",background:"#080808",color:"#fff"})).isConfirmed;if(ok){await deleteCloudProject(b.dataset.projectDelete);await loadAccountData();toast("Projeto excluído");render()}})}}if(loadedRoutes.notes)loadedRoutes.notes.bindUndoDelete();document.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>goTo(b.dataset.go));document.querySelectorAll("[data-account-project]").forEach(b=>b.onclick=()=>cloudProjectDialog());document.querySelectorAll("[data-project-edit]").forEach(b=>b.onclick=()=>cloudProjectDialog(state.cloudProjects.find(p=>p.id===b.dataset.projectEdit)));document.querySelectorAll("[data-project-delete]").forEach(b=>b.onclick=async()=>{const ok=(await alertConfirm({title:"Excluir projeto?",icon:"warning",showCancelButton:true,confirmButtonText:"Excluir",cancelButtonText:"Cancelar",background:"#080808",color:"#fff"})).isConfirmed;if(ok){await deleteCloudProject(b.dataset.projectDelete);await loadAccountData();toast("Projeto excluído");render()}});document.querySelectorAll('[data-action="command"]').forEach(b=>b.onclick=openCommand);bindToolActions();if(view==="flow"){const mount=$("#flowMount");if(mount){mount.innerHTML=routeSkeleton();loadRoute("flow").then(mod=>{if(view==="flow"&&mount.isConnected)mod.mountFlow(mount,{store,onNotify:toast,cloud:state.session?{initial:state.cloudFlows,onSave:async flow=>{const row=await saveFlowDocument(flow);audit("Fluxo","save",row?.name||flow.name);await loadAccountData();return row},onDelete:async id=>{await deleteFlowDocument(id);audit("Fluxo","delete","Fluxo removido");await loadAccountData()}}:null})}).catch(e=>console.warn("Flow lazy:",e))}}const qrForm=$("#qrForm");if(qrForm)qrForm.addEventListener("submit",async e=>{e.preventDefault();const text=$("#qrText").value.trim(),size=Number($("#qrSize").value)||512;if(!text)return;const out=$("#qrOutput"),d=$("#qrDownload");try{const{generateQrDataUrl}=await loadRoute("qrcode");const url=await generateQrDataUrl(text,size);out.innerHTML=`<img src="${url}" alt="QR Code gerado" decoding="async">`;d.href=url;d.hidden=false}catch{out.innerHTML="<span>Não foi possível gerar o QR Code. Verifique a conexão e tente novamente.</span>";d.hidden=true}});
bindTools();if(view==="notes"&&loadedRoutes.notes)loadedRoutes.notes.bindNotes();
}
$("#accountBtn")?.addEventListener("click",()=>goTo("account"));
document.querySelectorAll("[data-view]").forEach(b=>b.onclick=()=>goTo(b.dataset.view));$("#menuBtn").onclick=()=>$("#sidebar").classList.toggle("open");const moreBtn=$("#moreBtn"),moreSheet=$("#moreSheet");if(moreBtn&&moreSheet){moreBtn.onclick=()=>{moreSheet.hidden=!moreSheet.hidden};moreSheet.querySelectorAll("[data-view]").forEach(b=>b.addEventListener("click",()=>{moreSheet.hidden=true}))}
commandPalette.bindCommandPalette();
document.addEventListener("pointerover",e=>{const b=e.target.closest?.("[data-view]");if(b)loadRoute(b.dataset.view).catch(()=>{})},{passive:true});
document.addEventListener("focusin",e=>{const b=e.target.closest?.("[data-view]");if(b)loadRoute(b.dataset.view).catch(()=>{})});
let swRegistration=null,refreshing=false,updatePromptOpen=false;
$("#appVersion").textContent="Tools Digital v"+APP_VERSION;
async function updatePrompt(worker){if(!worker||updatePromptOpen)return;updatePromptOpen=true;const ok=(await alertConfirm({title:"Nova atualização disponível",text:"Uma nova versão do Tools Digital está pronta para instalar.",icon:"info",showCancelButton:true,confirmButtonText:"Atualizar agora",cancelButtonText:"Depois"})).isConfirmed;if(ok)worker.postMessage({type:"SKIP_WAITING"});updatePromptOpen=false}
navigator.serviceWorker?.addEventListener?.("message",event=>{if(event.data?.type==="TD_VERSION_ACTIVATED"&&event.data.version===APP_VERSION&&!sessionStorage.getItem("td:version-reloaded:"+APP_VERSION)){sessionStorage.setItem("td:version-reloaded:"+APP_VERSION,"1");location.reload()}});
async function checkForUpdates(manual=false){if(!swRegistration){if(manual)toast("Verificação de atualização indisponível","error");return}const label=$("#updateLabel"),btn=$("#updateBtn");if(btn?.classList.contains("checking"))return;btn?.classList.add("checking");if(btn)btn.disabled=true;if(label)label.textContent="Verificando...";try{await swRegistration.update();if(swRegistration.waiting){await updatePrompt(swRegistration.waiting)}else if(manual){toast("Você já está na versão mais recente","success")}}catch{if(manual)toast("Não foi possível buscar atualizações","error")}finally{if(label)label.textContent="Buscar atualizações";btn?.classList.remove("checking");if(btn)btn.disabled=false}}
$("#updateBtn")?.addEventListener("click",()=>checkForUpdates(true));
if("serviceWorker"in navigator)window.addEventListener("load",async()=>{try{swRegistration=await navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"});if(swRegistration.waiting)swRegistration.waiting.postMessage({type:"SKIP_WAITING"});swRegistration.addEventListener("updatefound",()=>{const w=swRegistration.installing;if(!w)return;w.addEventListener("statechange",()=>{if(w.state==="installed"&&navigator.serviceWorker.controller)w.postMessage({type:"SKIP_WAITING"})})});navigator.serviceWorker.addEventListener("controllerchange",()=>{if(refreshing)return;refreshing=true;location.reload()});setTimeout(()=>checkForUpdates(false),1500)}catch{}});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&swRegistration)checkForUpdates(false)});
window.addEventListener("online",()=>{if(swRegistration)checkForUpdates(false);if(state.session){store.set("td:sync:pending",true);queueCloudSync();toast("Conexão restaurada · sincronizando")}});window.addEventListener("offline",()=>{paintSyncStatus();toast("Modo offline ativado","info")});
window.addEventListener("td:tools-refreshed",()=>{const aliases=getToolIdAliases(),mapId=id=>aliases[id]||id;let changed=false;const favs=[...state.favorites].map(mapId);if(favs.join()!==[...state.favorites].join()){state.favorites=new Set(favs);store.set("td:favorites",favs);changed=true}const recent=[...new Set(state.recent.map(mapId))];if(recent.join()!==state.recent.join()){state.recent=recent;store.set("td:recent",recent);changed=true}for(const[id,count]of Object.entries(state.usage)){const next=mapId(id);if(next!==id){state.usage[next]=(state.usage[next]||0)+count;delete state.usage[id];changed=true}}if(changed){store.set("td:usage",state.usage);queueCloudSync()}if(view==="tools"||view==="dashboard")render()});
clearTimeout(window.__tdBootTimer);bootstrapApp({
 restoreSession:()=>restoreUserSession({getSession,loadAccountData,hydrateCloud,state}),
 render,
 onReady:()=>{idle(()=>refreshToolCockpit().catch(e=>console.warn("Tools cockpit:",e)));idle(()=>{if(state.session)import("./services/telegram.js?v=5.78.0").then(m=>m.maybeAlertFixedBills(state.transactions)).catch(e=>console.warn("Telegram:",e))});const requested=location.hash.replace(/^#/,"");const fallback=canAccess(state.settings.startPage)?state.settings.startPage:(allowedModules()[0]||"account");view=state.session&&ACCESS_MODULES.includes(requested)&&canAccess(requested)?requested:state.session?fallback:"account";setTimeout(()=>handleFamilyInvite(),250)},
 onError:e=>{console.warn("Bootstrap:",e);clearSessionState(state);view="account"}
});
