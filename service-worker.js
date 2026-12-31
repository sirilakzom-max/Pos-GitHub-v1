// หน้าที่ไฟล์: จัดการแคชและการใช้งานออฟไลน์
// SMART-POS service worker 1.0.23 (มี Backup/Restore)
const CACHE = 'smart-pos-v124-fix-1';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png',
  './src/styles/sale.css', './src/app.js', './src/features/auth-screen.js', './src/ui/a11y.js', './src/features/cart.js', './src/features/purchasing.js', './src/features/product-picker.js', './src/features/category-presets.js', './src/core/config.js', './src/core/device.js',
  './src/features/sale-catalog.js', './src/features/sales.js', './src/features/products.js', './src/features/product-bulk.js', './src/features/product-groups.js', './src/features/product-similar.js', './src/features/product-editor.js', './src/features/product-actions.js', './src/features/product-import.js', './src/features/product-validation.js', './src/features/product-names.js', './src/features/product-table.js', './src/features/product-table-events.js', './src/features/product-health.js', './src/features/pin.js', './src/features/queue-discard.js', './src/features/bill-history.js', './src/services/promptpay.js', './src/vendor/qrcode.js',
  './src/features/returns.js', './src/features/customer-payments.js', './src/features/supplier-payments.js', './src/features/cash-management.js',
  './src/features/product-form-helpers.js', './src/features/product-conflicts.js', './src/services/sync-remote.js',
  './src/data/repository-products.js', './src/data/repository-contacts.js', './src/data/repository-cart.js',
  './src/data/idb.js', './src/data/repository.js', './src/data/state-rollback.js', './src/data/supabase.js',
  './src/services/sync-engine.js', './src/services/merge.js', './src/services/group-store.js',
  './src/services/sync-policy.js', './src/services/image-import.js', './src/services/error-log.js', './src/services/sound-effects.js',
  './src/features/backup.js', './src/features/history.js', './src/features/auto-sale-groups.js'
];
// ไลบรารีภายนอกต้องแคชตั้งแต่ติดตั้ง ไม่เช่นนั้นเปิดออฟไลน์หลังใช้ครั้งแรกไม่ได้
const CDN_SHELL = [
  'https://cdn.jsdelivr.net/npm/@zip.js/zip.js@2.7.52/dist/zip-full.min.js',
  'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4',
];
const CDN_HOSTS = ['unpkg.com', 'cdn.jsdelivr.net'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled([...SHELL, ...CDN_SHELL].map(url => cache.add(new Request(url, { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('smart-pos-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !CDN_HOSTS.includes(url.hostname)) return;

  if (sameOrigin) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const network = fetch(request).then(response => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        });
        // เน็ตค้างเกิน 8 วินาที ใช้ไฟล์ในแคชแทน
        const slow = new Promise(resolve => setTimeout(resolve, 8000)).then(() => cache.match(request, { ignoreSearch: true }));
        return await Promise.race([network, slow.then(hit => hit || network)]);
      } catch (error) {
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === 'navigate') { const shell = await cache.match('./index.html'); if (shell) return shell; }
        throw error;
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const fresh = await fetch(request);
    if (fresh.ok || fresh.type === 'opaque') cache.put(request, fresh.clone());
    return fresh;
  })());
});
