// Command palette (extraído do main.js).
import{localToolSearch,getKnowledgeIndex,getQuickLinks,getChecklists}from"../modules/tools-cockpit.js?v=5.77.0";
import{openKnowledgeEntry}from"../modules/tools-knowledge.js?v=5.77.0";
import{esc,$}from"../lib/dom.js?v=5.77.0";
export function createCommandPalette(ctx){
const {state,toast,goTo,openTool,canAccess,openPomodoro}=ctx;
const overlay=$("#commandOverlay"),input=$("#commandInput"),results=$("#commandResults"),modules=[["dashboard","Início","Workspace"],["tools","Ferramentas","Módulo"],["projects","Projetos","Módulo"],["flow","Fluxo Tools","Módulo"],["qrcode","QR Code","Módulo"],["converter","Conversor de imagens","Módulo"],["pairdrop","PairDrop","Módulo"],["notes","Notas","Módulo"],["finance","Financeiro","Módulo"],["account","Minha conta","Módulo"]];let commandIndex=0,commandItems=[];
const norm=s=>(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
function commandScore(text,term,base=0){if(!term)return base;const hay=norm(text),tokens=norm(term).split(/\s+/).filter(Boolean);let score=base;for(const token of tokens){if(hay===token)score+=40;else if(hay.startsWith(token))score+=18;else if(hay.includes(token))score+=6;else return-1}return score}
function command(q=""){
 const term=q.trim(),items=[];
 if(openPomodoro){const score=commandScore("Pomodoro temporizador foco pausa",term,35);if(score>=0)items.push({kind:"pomodoro",id:"pomodoro",name:"Pomodoro",meta:"Temporizador de foco",score})}
 for(const x of modules.filter(x=>canAccess(x[0]))){const score=commandScore(x[1]+" "+x[2],term,35);if(score>=0)items.push({kind:"module",id:x[0],name:x[1],meta:x[2],score})}
 if(canAccess("tools"))for(const t of localToolSearch(term).slice(0,20)){const tagText=(t.tags||[]).map(x=>x.name||x.slug).join(" "),score=commandScore(t.name+" "+t.category+" "+t.description+" "+tagText,term,50)+(state.usage[t.id]||0);items.push({kind:"tool",id:t.id,name:t.name,meta:t.category+(tagText?" · "+tagText:""),score})}
 if(canAccess("tools"))for(const k of getKnowledgeIndex()){const score=commandScore(k.title+" "+(k.error_code||"")+" "+(k.tags||[]).join(" "),term,42);if(score>=0)items.push({kind:"knowledge",id:k.id,toolId:k.tool_id,name:k.title,meta:"Base de Conhecimento"+(k.error_code?" · "+k.error_code:""),score})}
 if(canAccess("tools"))for(const l of getQuickLinks()){const score=commandScore(l.label+" "+l.type,term,30);if(score>=0)items.push({kind:"quick",id:l.id,toolId:l.tool_id,name:l.label,meta:"Link rápido · "+l.type,url:l.url,score})}
 if(canAccess("tools"))for(const ch of getChecklists()){const score=commandScore(ch.title+" "+(ch.description||""),term,28);if(score>=0)items.push({kind:"checklist",id:ch.id,toolId:ch.tool_id,name:ch.title,meta:"Checklist",score})}
 commandItems=items.sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)).slice(0,14);commandIndex=0;
 const icons={module:"⌘",tool:"↗",knowledge:"KB",quick:"↗",checklist:"✓"};
 results.innerHTML=commandItems.length?commandItems.map((x,i)=>`<div class="command-result ${i===0?"selected":""}" data-command-index="${i}"><i>${icons[x.kind]||"•"}</i><div><strong>${esc(x.name)}</strong><p>${esc(x.meta)}</p></div><span class="command-kind">${x.kind==="tool"?"Tool":x.kind==="knowledge"?"KB":x.kind==="quick"?"Link":x.kind==="checklist"?"Checklist":"Módulo"}</span></div>`).join(""):`<div class="command-empty">Nenhum resultado encontrado</div>`;
 results.querySelectorAll("[data-command-index]").forEach(x=>x.onclick=()=>runCommand(+x.dataset.commandIndex))
}
function paintCommandSelection(){results.querySelectorAll("[data-command-index]").forEach((x,i)=>{x.classList.toggle("selected",i===commandIndex);if(i===commandIndex)x.scrollIntoView({block:"nearest"})})}
function runCommand(i=commandIndex){const x=commandItems[i];if(!x)return;if(x.kind==="pomodoro"){closeCommand();openPomodoro();return}else if(x.kind==="module")goTo(x.id);else if(x.kind==="tool")openTool(x.id);else if(x.kind==="quick"&&x.url)window.open(x.url,"_blank","noopener,noreferrer");else if(x.kind==="knowledge"){closeCommand();openKnowledgeEntry(x.id,toast);return}else if(x.kind==="checklist"){goTo("tools");toast("Checklist selecionado: "+x.name,"info")}closeCommand()}
function openCommand(){overlay.hidden=false;input.value="";command();setTimeout(()=>input.focus(),0)}
function closeCommand(){overlay.hidden=true}
function bindCommandPalette(){
$("#commandBtn").onclick=openCommand;let cmdTimer=null;input.oninput=e=>{clearTimeout(cmdTimer);cmdTimer=setTimeout(()=>command(e.target.value),60)};document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();openCommand();return}if(overlay.hidden)return;if(e.key==="Escape"){closeCommand();return}if(e.key==="ArrowDown"){e.preventDefault();commandIndex=Math.min(commandIndex+1,commandItems.length-1);paintCommandSelection()}else if(e.key==="ArrowUp"){e.preventDefault();commandIndex=Math.max(commandIndex-1,0);paintCommandSelection()}else if(e.key==="Enter"){e.preventDefault();runCommand()}});overlay.onclick=e=>{if(e.target===overlay)closeCommand()};
}
return {command,paintCommandSelection,runCommand,openCommand,closeCommand,bindCommandPalette};
}
