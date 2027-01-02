/* GanbibiShop: opt-in, atomic offline snapshots. Never intercept version checks. */
const BUILD = "20270102_052113_WebGL_0.8.0-test_M23PrivateRoom";
const ASSETS = [{"bytes":48818,"path":"Build/20270102_052113_WebGL_0.8.0-test_M23PrivateRoom.loader.js"},{"bytes":39403879,"path":"Build/20270102_052113_WebGL_0.8.0-test_M23PrivateRoom.data.unityweb"},{"bytes":85468,"path":"Build/20270102_052113_WebGL_0.8.0-test_M23PrivateRoom.framework.js.unityweb"},{"bytes":10296240,"path":"Build/20270102_052113_WebGL_0.8.0-test_M23PrivateRoom.wasm.unityweb"}];
const ROOT = new URL(self.registration.scope);
const PREFIX = "ganbibi-offline:" + ROOT.pathname + ":";
const META = PREFIX + "meta-v1";
const POINTER = new URL("__offline_snapshot__", ROOT).href;
const SNAPSHOT = PREFIX + BUILD;
const entry = new URL("index.html", ROOT).href;
const offline = new URL("offline.html", ROOT).href;
let preparing = null;
self.addEventListener("install", e => e.waitUntil(self.skipWaiting()));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
async function state() {
  const meta = await caches.open(META), response = await meta.match(POINTER);
  if (!response) return null;
  let p;
  try { p = await response.json(); } catch (_) { return null; }
  if (typeof p.cache !== "string" || !p.cache.startsWith(PREFIX) || !Array.isArray(p.urls)) return null;
  if (!(await caches.has(p.cache))) return null;
  const cache = await caches.open(p.cache);
  for (const url of p.urls) if (!(await cache.match(url))) return null;
  return p;
}
function report(port, value) { try { port.postMessage(value); } catch (_) {} }
async function prepare(port) {
  const previous = await state();
  if (previous?.build === BUILD) { report(port, {type:"ready",...previous}); return; }
  const cache = await caches.open(SNAPSHOT);
  const items = [{path:"index.html"},{path:"offline.html"},...ASSETS];
  let bytes = 0, count = 0;
  try {
    for (const item of items) {
      const url = new URL(item.path,ROOT).href;
      const response = await fetch(url,{cache:"no-store",credentials:"same-origin"});
      if (!response.ok || response.type === "opaque") throw Error("Download failed: " + item.path);
      if (item.bytes != null) {
        const length = response.headers.get("content-length"), encoding = response.headers.get("content-encoding");
        if (length && !encoding && Number(length)!==item.bytes) throw Error("Incomplete: " + item.path);
      }
      await cache.put(url,response);
      bytes += item.bytes || 0; count++;
      report(port,{type:"progress",count,total:items.length,bytes});
    }
    const p={cache:SNAPSHOT,build:BUILD,bytes,urls:items.map(x=>new URL(x.path,ROOT).href),completedAt:Date.now()};
    const meta=await caches.open(META);
    await meta.put(POINTER,new Response(JSON.stringify(p),{headers:{"Content-Type":"application/json"}}));
    // Once the new snapshot is complete and the pointer is committed, discard only
    // old snapshots from this exact service-worker scope. Keep prior data on failure.
    try{for(const key of await caches.keys()) if(key.startsWith(PREFIX)&&key!==SNAPSHOT&&key!==META) await caches.delete(key);}catch(_){}
    report(port,{type:"ready",...p});
  } catch(e) {
    if(previous?.cache!==SNAPSHOT) await caches.delete(SNAPSHOT);
    report(port,{type:"error",message:String(e)});
  }
}
self.addEventListener("message",e=>{
  const port=e.ports?.[0];if(!port)return;
  if(e.data?.type==="status"){e.waitUntil((async()=>{report(port,{type:"status",workerBuild:BUILD,snapshot:await state()});})());return;}
  if(e.data?.type==="prepare"){
    if(preparing){report(port,{type:"error",message:"A download is already running."});return;}
    preparing=prepare(port).finally(()=>{preparing=null;});e.waitUntil(preparing);
  }
});
self.addEventListener("fetch",e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=="GET"||u.origin!==ROOT.origin||!u.pathname.startsWith(ROOT.pathname)||u.pathname.endsWith("/version.json"))return;
  // Never apply offline behavior to GD embeds.
  if(u.searchParams.get("platform")==="gd")return;
  const navigation=r.mode==="navigate";
  const home=u.pathname===ROOT.pathname||u.pathname===new URL("index.html",ROOT).pathname;
  const setup=u.pathname===new URL("offline.html",ROOT).pathname;
  if(navigation&&(home||setup)){
    e.respondWith((async()=>{
      const snapshot=await state();
      const fallback=snapshot?await(await caches.open(snapshot.cache)).match(setup?offline:entry):null;
      // Online pages always fetch the current version. When the network is down,
      // use the coherent, explicitly downloaded snapshot instead.
      const controller=new AbortController();let timer;
      try{
        if(fallback)timer=setTimeout(()=>controller.abort(),3500);
        const live=await fetch(r,{signal:controller.signal});
        if(live.ok||!fallback)return live;
      }catch(err){if(!fallback)throw err;}
      finally{clearTimeout(timer);}
      return fallback;
    })());return;
  }
  if(u.pathname.startsWith(new URL("Build/",ROOT).pathname)){
    e.respondWith((async()=>{
      const snapshot=await state();
      if(snapshot){const hit=await(await caches.open(snapshot.cache)).match(r,{ignoreSearch:true});if(hit)return hit;}
      return fetch(r);
    })());
  }
});
