// Service worker — performance (v5.73.1):
// - Precache só do essencial (casca + main + CSS); módulos lazy entram
//   no cache de runtime na primeira visita à tela.
// - Assets versionados (?v=) são imutáveis: cache-first, sem rede.
//   (Antes era network-first com no-store: baixava tudo a cada load.)
// - Navegação: stale-while-revalidate (abre do cache, atualiza atrás).
// - Demais GET same-origin: stale-while-revalidate no runtime.
const VERSION="5.73.1";
const SHELL_CACHE="tools-digital-shell-"+VERSION;
const RUNTIME_CACHE="tools-digital-runtime-"+VERSION;
const CACHE_PREFIX="tools-digital-";
const CORE=[
  "./",
  "./index.html","./404.html",
  "./styles.css?v=5.73.1",
  "./manifest.json",
  "./assets/IMG_0162.JPG",
  "./src/main.js?v=5.73.1"
];

async function cacheResponse(request,response,cacheName=RUNTIME_CACHE){
  if(!response||!response.ok||response.type==="opaque")return response;
  const cache=await caches.open(cacheName);
  await cache.put(request,response.clone());
  return response;
}

self.addEventListener("install",event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(SHELL_CACHE);
    await cache.addAll(CORE.map(url=>new Request(url,{cache:"reload"})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate",event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>key.startsWith(CACHE_PREFIX)&&![SHELL_CACHE,RUNTIME_CACHE].includes(key)).map(key=>caches.delete(key)));
    await self.clients.claim();
    const clients=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    clients.forEach(client=>client.postMessage({type:"TD_VERSION_ACTIVATED",version:VERSION}));
  })());
});

self.addEventListener("message",event=>{
  if(event.data?.type==="SKIP_WAITING")self.skipWaiting();
  if(event.data?.type==="CLEAR_RUNTIME_CACHE")event.waitUntil?.(caches.delete(RUNTIME_CACHE));
});

self.addEventListener("fetch",event=>{
  if(event.request.method!=="GET")return;
  const url=new URL(event.request.url);
  if(url.origin!==self.location.origin)return;
  const request=event.request,navigation=request.mode==="navigate";
  if(request.cache==="reload"||request.cache==="no-store")return; // precache/atualização sempre da rede
  const versioned=url.searchParams.has("v");
  if(navigation){
    // SWR: serve a casca do cache na hora e revalida em segundo plano.
    event.respondWith((async()=>{
      const cached=await caches.match(request)||await caches.match("./index.html");
      const network=fetch(request,{cache:"no-store"})
        .then(response=>cacheResponse(request,response,SHELL_CACHE))
        .catch(()=>null);
      if(cached){event.waitUntil(network);return cached}
      return (await network)||Response.error();
    })());
    return;
  }
  if(versioned){
    // ?v=<versão> nunca muda de conteúdo: cache-first definitivo.
    event.respondWith((async()=>{
      const cached=await caches.match(request);
      if(cached)return cached;
      try{return await cacheResponse(request,await fetch(request))}
      catch{return Response.error()}
    })());
    return;
  }
  event.respondWith((async()=>{
    const cached=await caches.match(request);
    const network=fetch(request)
      .then(response=>cacheResponse(request,response))
      .catch(()=>null);
    if(cached){event.waitUntil(network);return cached}
    return (await network)||Response.error();
  })());
});
