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
export async function upsertRows(table,rows){
 // Upsert em lote pela PK (id): sem o select+insert/update linha a
 // linha de antes, que era lento e tinha corrida entre dispositivos.
 for(let i=0;i<rows.length;i+=200){
  const r=await neon.from(table).upsert(rows.slice(i,i+200),{onConflict:"id"});
  if(r.error)throw r.error;
 }
}
