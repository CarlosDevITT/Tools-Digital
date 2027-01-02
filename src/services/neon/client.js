// neon-js via CDN com fallback: import estático de um único CDN
// derrubava o boot inteiro (tela preta) se ele falhasse — ex.:
// certificado recusado por relógio do aparelho atrasado
// (MOZILLA_PKIX_ERROR_NOT_YET_VALID_CERTIFICATE no esm.sh).
// Tenta esm.sh e depois jsDelivr (mesmo pacote/versão pinada);
// se os dois falharem, mostra a tela de erro com orientação clara.
const NEON_JS_CDNS=[
 "https://esm.sh/@neondatabase/neon-js@0.7.0-beta?bundle",
 "https://cdn.jsdelivr.net/npm/@neondatabase/neon-js@0.7.0-beta/+esm"
];
async function loadCreateClient(){
 let lastError=null;
 for(const url of NEON_JS_CDNS){
  try{
   const mod=await Promise.race([
    import(url),
    new Promise((_,reject)=>setTimeout(()=>reject(new Error("Tempo esgotado ao carregar "+url)),12000))
   ]);
   if(typeof mod?.createClient==="function")return mod.createClient;
   lastError=new Error("createClient ausente em "+url);
  }catch(e){lastError=e;console.warn("neon-js CDN falhou:",url,e)}
 }
 console.error("neon-js não carregou de nenhum CDN:",lastError);
 window.__tdFatal?.("Não foi possível carregar a biblioteca de conexão com o banco. Verifique a data e a hora do aparelho (relógio atrasado faz o navegador recusar os certificados) e a sua conexão com a internet, depois toque em Tentar novamente.");
 throw lastError||new Error("neon-js indisponível");
}
const createClient=await loadCreateClient();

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

export const caches={session:null,family:null};export async function getSession(){if(caches.session)return caches.session;const {data,error}=await auth.getSession();if(error)throw error;caches.session=data?.session?data:null;return caches.session}
// Token fresco da sessão para chamar as funções serverless próprias
// (ex.: JEV). Não usa o caches.session: o JWT do Neon Auth expira em
// minutos, então cada chamada pede um token válido ao SDK.
export async function getFreshAuthToken(){try{const {data,error}=await auth.getSession();if(error||!data?.session)return null;caches.session=data;return data.session.token||data.token||null}catch{return null}}
export async function signIn(email,password){const r=await auth.signIn.email({email,password,rememberMe:true});if(r.error)throw r.error;caches.session=null;caches.family=null;return r.data}
export async function signUp(name,email,password){const r=await auth.signUp.email({name,email,password});if(r.error)throw r.error;caches.session=null;caches.family=null;return r.data}
export async function signOut(){const r=await auth.signOut();caches.session=null;caches.family=null;if(r?.error)throw r.error}

export const iso=n=>new Date(n||Date.now()).toISOString();
export const validUuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v||"");
export const uuid=()=>crypto.randomUUID();
export const makeCloudId=uuid;
const PAGE_SIZE=1000;
export async function fetchAll(makeQuery){
 const rows=[];
 for(let from=0;;from+=PAGE_SIZE){
  const r=await makeQuery().range(from,from+PAGE_SIZE-1);
  if(r.error)throw r.error;
  rows.push(...(r.data||[]));
  if(!r.data||r.data.length<PAGE_SIZE)return rows;
 }
}
// Erro permanente de schema/validação: repetir não resolve. Usado
// para não travar hydrate/flush nem repetir toast a cada boot.
export function isPermanentSyncError(e){
 const code=String(e?.code||"");
 if(["22P02","23502","23503","23505","23514","42501","42703","428C9","42P01","PGRST200","PGRST204"].includes(code))return true;
 return [400,404,409,422].includes(Number(e?.status));
}
const stripId=row=>{const{id,...rest}=row||{};return rest};
// Banco real diverge do schema versionado em algumas tabelas: id
// identity GENERATED ALWAYS rejeita valor explícito (428C9). Retry:
// sem id no payload. Com onConflict natural, upsert direto; com
// onConflict=id, update pela PK e insert sem id se não existir
// (o banco gera o id; o próximo pull reconcilia o id local).
async function upsertBatch(table,rows,onConflict,ignoreDuplicates){
 const r=await neon.from(table).upsert(rows,{onConflict,ignoreDuplicates:!!ignoreDuplicates});
 if(!r.error)return;
 if(String(r.error.code||"")!=="428C9")throw r.error;
 console.warn("Upsert sem id (identity GENERATED ALWAYS):",table);
 if(onConflict!=="id"){
  const retry=await neon.from(table).upsert(rows.map(stripId),{onConflict,ignoreDuplicates:!!ignoreDuplicates});
  if(retry.error)throw retry.error;
  return;
 }
 for(const row of rows){
  if(row?.id!=null){
   const u=await neon.from(table).update(stripId(row)).eq("id",row.id).select("id");
   if(u.error&&String(u.error.code||"")!=="22P02")throw u.error;
   if(!u.error&&u.data?.length)continue;
  }
  const ins=await neon.from(table).insert(stripId(row));
  if(ins.error&&!(ignoreDuplicates&&String(ins.error.code||"")==="23505"))throw ins.error;
 }
}
export async function upsertRows(table,rows,{onConflict="id",ignoreDuplicates=false}={}){
 // Upsert em lote pela PK (id): sem o select+insert/update linha a
 // linha de antes, que era lento e tinha corrida entre dispositivos.
 for(let i=0;i<rows.length;i+=200)await upsertBatch(table,rows.slice(i,i+200),onConflict,ignoreDuplicates);
}
// Logs (activity_logs/ai_activity_logs): id local não pode ir para
// tabela identity e, sem ele, o upsert ignoreDuplicates perde a
// chave de dedupe — então dedupe pela chave natural recente.
export async function insertLogRows(table,rows,dedupeCols){
 if(!rows.length)return;
 try{await upsertRows(table,rows,{onConflict:"id",ignoreDuplicates:true});return}
 catch(e){if(String(e?.code||"")!=="428C9")throw e}
 const cols=[...new Set([...dedupeCols,"created_at"])];
 const cur=await neon.from(table).select(cols.join(",")).order("created_at",{ascending:false}).limit(500);
 if(cur.error)throw cur.error;
 const key=r=>cols.map(c=>String(r?.[c]??"")).join("|");
 const seen=new Set((cur.data||[]).map(key));
 const fresh=rows.map(stripId).filter(r=>!seen.has(key(r)));
 for(let i=0;i<fresh.length;i+=200){
  const r=await neon.from(table).insert(fresh.slice(i,i+200));
  if(r.error)throw r.error;
 }
}
