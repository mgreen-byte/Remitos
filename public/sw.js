// Despacho y Stock — guarda en el celular el link del chofer y el portal del transporte para abrirlos sin señal.
// Páginas: primero la red (siempre la versión nueva); sin señal, la última guardada. Archivos de la app: guardados.
const CACHE = "despacho-offline-v1";
const PAGINAS = [/^\/c\//, /^\/mis-pedidos/, /^\/ayuda\/chofer/, /^\/login/];
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // la base (Supabase) nunca se guarda acá
  const esPagina = req.mode === "navigate" && PAGINAS.some((r) => r.test(url.pathname));
  const esEstatico = url.pathname.startsWith("/_next/static/") || /\.(png|jpg|jpeg|svg|ico|woff2?)$/.test(url.pathname);
  const esDatosPagina = url.searchParams.has("_rsc") && PAGINAS.some((r) => r.test(url.pathname));
  if (esPagina || esDatosPagina) {
    e.respondWith(
      fetch(req).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((ca) => ca.put(req, c)); } return r; })
        .catch(() => caches.match(req, { ignoreSearch: esPagina ? false : true }).then((r) => r || caches.match(url.pathname)))
    );
  } else if (esEstatico) {
    e.respondWith(caches.match(req).then((r) => r || fetch(req).then((res) => { if (res.ok) { const c = res.clone(); caches.open(CACHE).then((ca) => ca.put(req, c)); } return res; })));
  }
});
