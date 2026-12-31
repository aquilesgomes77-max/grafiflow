/* Orbia PWA — cache só da interface. Dados (Supabase/API) nunca são cacheados. */
const CACHE = "orbia-ui-v1";
const ESTATICOS = [
  "/",
  "/index.html",
  "/style.css",
  "/script.js",
  "/pwa.js",
  "/manifest.webmanifest",
  "/api/icon?nome=icon-192",
  "/api/icon?nome=icon-512",
  "/api/icon?nome=icon-maskable-192",
  "/api/icon?nome=icon-maskable-512",
  "/api/icon?nome=apple-touch-icon",
  "/api/icon?nome=favicon-64",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ESTATICOS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((chaves) => Promise.all(chaves.filter((c) => c !== CACHE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Qualquer coisa fora da nossa origem (Supabase, CDN, Google) vai direto à rede.
  if (url.origin !== self.location.origin) return;

  // Só arquivos estáticos conhecidos entram no cache; o resto é rede pura.
  const caminho = url.pathname === "/" ? "/index.html" : url.pathname + url.search;
  if (!ESTATICOS.includes(caminho)) return;

  // Network-first: com internet, sempre a versão mais nova do deploy;
  // o cache só aparece offline.
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.ok) {
          const copia = resp.clone();
          caches.open(CACHE).then((cache) => cache.put(caminho, copia));
        }
        return resp;
      })
      .catch(() => caches.match(caminho))
  );
});
