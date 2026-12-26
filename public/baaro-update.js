(() => {
  const meta = document.querySelector('meta[name="baaro-build"]');
  if (!meta) return;
  const initial = meta.content;
  let busy = false;
  let reloading = false;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  };
  const check = async () => {
    if (busy || reloading || !navigator.onLine) return;
    busy = true;
    try {
      const response = await fetch('/baaro-version.json', {
        cache: 'no-store', headers: { Accept: 'application/json' }
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data.version && String(data.version) !== initial) reload();
    } catch (_) {} finally { busy = false; }
  };
  // Récupération bornée des échecs de chargement, sans supprimer la session.
  const recover = async () => {
    const key = 'baaro:boot-recovery-at';
    try {
      const last = Number(sessionStorage.getItem(key) || 0);
      if (Date.now() - last < 60000) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch (_) { return; }
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.filter(r => {
          try { return new URL(r.scope).origin === location.origin &&
            new URL(r.scope).pathname === '/'; } catch (_) { return false; }
        }).map(r => r.unregister()));
      }
    } catch (_) {}
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter(k => /^(workbox-precache|baaro-pages)/i.test(k))
          .map(k => caches.delete(k)));
      }
    } catch (_) {}
    reload();
  };
  addEventListener('error', e => {
    const target = e.target;
    if (target && target !== window && target.tagName === 'SCRIPT' && target.type === 'module') recover();
    else if (/Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i.test(String(e.message || ''))) recover();
  }, true);
  addEventListener('vite:preloadError', e => { e.preventDefault(); recover(); });
  addEventListener('pageshow', check);
  addEventListener('focus', check);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  setInterval(check, 60000);
  check();
})();
