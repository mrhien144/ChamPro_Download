const CACHE='champro-web-v66-excel-transfer';
const CORE=['./','./index.html','./sheet-library.css','./sheet-library.mjs','./styles.css','./app.mjs','./exam-delete.mjs','./roster-relink63.mjs','./class-catalog63.mjs','./auto-scan-policy.mjs','./advanced.mjs','./web-app-sync.mjs','./account-storage.mjs','./sync/client.mjs','./sync/reconcile.mjs','./sync/legacy-adapter.mjs','./sync/start.mjs','./sync/web-token.mjs','./sheet-photo-store.mjs','./paper-view.mjs','./result-review.mjs','./qr-compatible.mjs','./multisubject.mjs','./grader.mjs','./omr-native.mjs','./ministry-layout.mjs','./ministry-omr.mjs','./omr-verified-paper.mjs','./omr-printed-120.mjs','./answer-flex-editor.mjs','./exam-points.mjs','./answer-excel-import.mjs','./mix-transfer.mjs','./graded-review.mjs','./native-review-geometry.mjs','./native-review-overlay.mjs','./student-identity.mjs','./layouts.json','./manifest.webmanifest','./icon.svg'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(names=>Promise.all(names.filter(n=>n.startsWith('champro-web-')&&n!==CACHE).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 const req=e.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==location.origin||!url.pathname.startsWith(new URL('./',self.registration.scope).pathname))return;
 const netFirst=req.mode==='navigate'||/\.(?:html|css|mjs|js)$/.test(url.pathname);
 if(netFirst){e.respondWith(fetch(req).then(res=>{if(res.ok){const copy=res.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(req,copy)));}return res;}).catch(()=>caches.match(req,{ignoreSearch:true})));return;}
 e.respondWith(caches.match(req,{ignoreSearch:true}).then(x=>x||fetch(req).then(res=>{if(res.ok){const copy=res.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(req,copy)));}return res;})));
});