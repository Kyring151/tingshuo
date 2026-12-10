/* 听说 · 离线缓存
   壳文件预缓存，图片和音频边用边存。改了源码就把 V 换掉，不然她会一直看到旧版本。 */
const V = 'ting-v10';
const CORE = ['./', './index.html', './style.css?v=10', './app.js?v=10', './data.js?v=10', './manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== V).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // 音频：先给缓存，没有再去拿，拿到就存。重复播放不再走网络。
  const cacheFirst = /\.(mp3|webp|svg|png)$/.test(url.pathname);

  if (cacheFirst) {
    e.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res && res.ok) {
          const cp = res.clone();
          caches.open(V).then(c => c.put(req, cp));
        }
        return res;
      }))
    );
    return;
  }

  // 壳文件：网络优先，失败回落缓存，避免改了代码永远不更新
  e.respondWith(
    fetch(req).then(res => {
      if (res && res.ok) {
        const cp = res.clone();
        caches.open(V).then(c => c.put(req, cp));
      }
      return res;
    }).catch(() => caches.match(req))
  );
});
