/* BerryStudio — service worker (offline-capable, update-friendly) */
const CACHE = "berrystudio-v134";
const ASSETS = [
  "./", "./index.html",
  "./css/styles.css",
  "./js/i18n.js", "./js/geometry.js", "./js/grading.js", "./js/pleats.js", "./js/pattern-builders.js", "./js/pattern-export.js", "./js/pattern-import.js", "./js/data.js", "./js/mannequin-catalog.js", "./js/mannequin-styling.js", "./js/fabric-textures.js", "./js/stitch-config.js", "./js/measure-guide-data.js", "./js/measure-guide-3d.js", "./js/measure-form.js", "./js/canvas.js", "./js/blender-mannequin-sculpt.js", "./js/mannequin-limb-pose.js", "./js/human-mannequin.js", "./js/pattern-3d-metrics.js", "./js/pattern-lookbook-styles.js", "./js/three-view.js", "./js/ai.js", "./js/ai-atelier.js", "./js/billboard.js", "./js/library.js", "./js/girls-leotards.js", "./js/colab-patterns.js", "./js/underwear-library.js", "./js/reference-patterns.js", "./js/abaya-collection.js", "./js/curated-varieties.js", "./js/pattern-flat.js", "./js/fancy-patterns.js", "./js/validate.js",
  "./js/ai-keystore.js", "./js/capability-probe.js", "./js/ai-providers.js", "./js/schema-validate.js", "./js/ai-spec-pipeline.js", "./js/ai-fusion.js", "./js/photo2pattern.js", "./js/photo-digitizer.js", "./js/image-providers.js", "./js/thumbnails.js", "./js/app.js",
  "./js/vendor/pattern-spec-validate.generated.js",
  "./js/cloth-workflow-contract.js", "./js/responsive-workspace.js",
  "./js/project-revisions.js", "./js/project-review.js",
  "./js/maker-sample-review.js", "./js/concept-draft-compare.js", "./js/quality-scorecard.js", "./js/release-manifest.js",
  "./js/design-brief.js", "./js/design-brief-panel.js",
  "./js/image-studio.js", "./js/image-studio-panel.js",
  "./js/multimodal-proposal.js",
  "./js/pattern-program.js", "./js/skirt-configurator.js", "./js/bodice-configurator.js", "./js/dress-configurator.js", "./js/trouser-configurator.js", "./js/shirt-configurator.js", "./js/abaya-configurator.js", "./js/pattern-program-panel.js",
  "./js/construction-acceptance.js",
  "./js/construction-packet.js",
  "./js/construction-evidence-record.js",
  "./schema/pattern-spec.v1.json",
  "./manifest.webmanifest",
  "./icons/icon.svg",
];
// Deliberately NOT precached: js/workers/local-model-worker.js — it's only
// ever instantiated on demand (WP-2 Routes B/C), and its own dynamic import
// of the ML runtime must never be triggered by a service-worker precache.

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then((c) =>
      Promise.all(
        ASSETS.map((url) =>
          fetch(url, { cache: "reload" })
            .then((res) => (res && res.ok ? c.put(url, res) : null))
            .catch(() => null)
        )
      )
    )
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Never intercept the worker script itself — avoids stale-SW deadlocks.
  if (url.pathname.endsWith("/sw.js")) return;

  const sameOrigin = url.origin === self.location.origin;

  if (sameOrigin) {
    // Network-first for our own app shell/assets so updates propagate when
    // online; fall back to the cached copy when offline.
    e.respondWith(
      // Revalidate against the server so a changed file is never served stale;
      // fall back to the cached copy only when the network is unavailable.
      fetch(req, { cache: "no-cache" }).then((res) => {
        if (res && res.ok && !url.pathname.endsWith(".pdf")) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      }).catch(() => caches.match(req).then((c) => c || (req.mode === "navigate" ? caches.match("./index.html") : Response.error())))
    );
  } else {
    // Cache-first for third-party assets (fonts, three.js) — safe to keep.
    e.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((res) => {
        if (res && res.ok && /unpkg|esm\.sh|fonts\.(googleapis|gstatic)/.test(req.url)) {
          const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => cached || Response.error()))
    );
  }
});
