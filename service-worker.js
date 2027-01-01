// หน้าที่ไฟล์: จัดการแคชและการใช้งานออฟไลน์
// SMART-POS service worker 1.0.21 (มี Backup/Restore)
const CACHE = 'smart-pos-v122-release-11';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png',
  './src/styles/sale.css', './src/app.js', './src/features/auth-screen.js', './src/ui/a11y.js', './src/features/cart.js', './src/features/purchasing.js', './src/features/product-picker.js', './src/core/config.js', './src/core/device.js',
  './src/features/sale-catalog.js', './src/features/sales.js', './src/features/products.js', './src/features/product-bulk.js', './src/features/product-groups.js', './src/features/product-similar.js', './src/features/product-editor.js', './src/features/product-actions.js', './src/features/product-import.js', './src/features/product-validation.js', './src/features/product-names.js', './src/features/product-table.js', './src/features/product-table-events.js', './src/features/product-health.js', './src/features/pin.js', './src/features/bill-history.js', './src/services/promptpay.js', './src/vendor/qrcode.js',
  './src/features/returns.js', './src/features/customer-payments.js', './src/features/supplier-payments.js', './src/features/cash-management.js',
  './src/features/product-form-helpers.js', './src/features/product-conflicts.js', './src/services/sync-remote.js',
  './src/data/repository-products.js', './src/data/repository-contacts.js', './src/data/repository-cart.js',
  './src/data/idb.js', './src/data/repository.js', './src/data/state-rollback.js', './src/data/supabase.js',
  './src/services/sync-engine.js', './src/services/merge.js', './src/services/group-store.js',
  './src/services/sync-policy.js', './src/services/image-import.js', './src/services/error-log.js', './src/services/sound-effects.js',
  './src/features/backup.js', './src/features/backup-serialize.js', './src/features/backup-stream.js', './src/features/backup-worker.js',
  './src/features/history.js', './src/features/auto-sale-groups.js', './src/features/category-presets.js', './src/features/queue-discard.js',
  './src/data/product-direct.js', './src/data/product-direct-operations.js', './src/data/product-direct-repository.js',
  './src/data/product-direct-sale.js', './src/data/product-direct-sale-reconcile.js', './src/data/product-direct-sync.js'
];
const CDN_HOSTS = ['unpkg.com', 'cdn.jsdelivr.net'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(SHELL.map(url => cache.add(new Request(url, { cache: 'reload' }))));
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
        const fresh = await fetch(request);
        if (fresh.ok) cache.put(request, fresh.clone());
        return fresh;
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
