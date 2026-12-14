/* XN-L 설치 체크리스트 · 오프라인 캐시 (버전 20261214a) */
var CACHE="xnl-inst-20261214a";
var FILES=["./", "index.html", "app.js", "common.js", "../config.js", "../firebase-config.js", "../submit.js", "../vendor/html2pdf.bundle.min.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png", "icons/favicon-32.png"];
self.addEventListener("install",function(e){e.waitUntil(caches.open(CACHE).then(function(c){return c.addAll(FILES.map(function(f){return new Request(f,{cache:"reload"})}))}).then(function(){return self.skipWaiting()}))});
self.addEventListener("activate",function(e){e.waitUntil(caches.keys().then(function(ks){return Promise.all(ks.filter(function(k){return k!==CACHE&&k.indexOf("xnl-inst-")===0}).map(function(k){return caches.delete(k)}))}).then(function(){return self.clients.claim()}))});
self.addEventListener("fetch",function(e){
  if(e.request.method!=="GET")return;
  var url=new URL(e.request.url);if(url.origin!==location.origin)return;
  /* 인터넷이 되면 항상 서버의 최신 파일을 쓰고, 안 되면 저장해 둔 파일로 띄움 */
  e.respondWith(caches.open(CACHE).then(function(c){
    return fetch(e.request,{cache:"no-cache"}).then(function(r){if(r&&r.ok)c.put(e.request,r.clone());return r})
      .catch(function(){return c.match(e.request,{ignoreSearch:true})});
  }));
});
