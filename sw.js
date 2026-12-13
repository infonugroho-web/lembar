// Service worker Lembar — semua aset disimpan supaya jalan 100% offline
const V = 'lembar-v0.4.0';
const CORE = [
"./",
"./fonts/bricolage.woff2",
"./fonts/jbmono.woff2",
"./icons/icon-192.png",
"./icons/icon-512.png",
"./icons/icon-maskable.png",
"./icons/icon.svg",
"./index.html",
"./js/app.js",
"./js/blocks.js",
"./js/camera.js",
"./js/db.js",
"./js/edit.js",
"./js/fonts.js",
"./js/imaging.js",
"./js/lock.js",
"./js/nav.js",
"./js/pdfbuild.js",
"./js/scan.js",
"./js/sign.js",
"./js/tools.js",
"./js/util.js",
"./js/viewer.js",
"./js/zoom.js",
"./lib/docx-preview.min.js",
"./lib/docx.iife.js",
"./lib/fontkit.umd.min.js",
"./lib/fonts/Caladea-Bold.ttf",
"./lib/fonts/Caladea-BoldItalic.ttf",
"./lib/fonts/Caladea-Italic.ttf",
"./lib/fonts/Caladea-Regular.ttf",
"./lib/fonts/Carlito-Bold.ttf",
"./lib/fonts/Carlito-BoldItalic.ttf",
"./lib/fonts/Carlito-Italic.ttf",
"./lib/fonts/Carlito-Regular.ttf",
"./lib/fonts/LiberationSans-Bold.ttf",
"./lib/fonts/LiberationSans-BoldItalic.ttf",
"./lib/fonts/LiberationSans-Italic.ttf",
"./lib/fonts/LiberationSans-Regular.ttf",
"./lib/fonts/LiberationSerif-Bold.ttf",
"./lib/fonts/LiberationSerif-BoldItalic.ttf",
"./lib/fonts/LiberationSerif-Italic.ttf",
"./lib/fonts/LiberationSerif-Regular.ttf",
"./lib/html2canvas.min.js",
"./lib/jszip.min.js",
"./lib/pdf-lib.min.js",
"./lib/pdfjs/pdf.min.mjs",
"./lib/pdfjs/pdf.worker.min.mjs",
"./lib/qpdf.js",
"./lib/qpdf.wasm",
"./lib/xlsx.full.min.js",
"./manifest.webmanifest",
"./styles.css"
];
const LAZY = [
"./lib/pdfjs/standard_fonts/FoxitDingbats.pfb",
"./lib/pdfjs/standard_fonts/FoxitFixed.pfb",
"./lib/pdfjs/standard_fonts/FoxitFixedBold.pfb",
"./lib/pdfjs/standard_fonts/FoxitFixedBoldItalic.pfb",
"./lib/pdfjs/standard_fonts/FoxitFixedItalic.pfb",
"./lib/pdfjs/standard_fonts/FoxitSerif.pfb",
"./lib/pdfjs/standard_fonts/FoxitSerifBold.pfb",
"./lib/pdfjs/standard_fonts/FoxitSerifBoldItalic.pfb",
"./lib/pdfjs/standard_fonts/FoxitSerifItalic.pfb",
"./lib/pdfjs/standard_fonts/FoxitSymbol.pfb",
"./lib/pdfjs/standard_fonts/LICENSE_FOXIT",
"./lib/pdfjs/standard_fonts/LICENSE_LIBERATION",
"./lib/pdfjs/standard_fonts/LiberationSans-Bold.ttf",
"./lib/pdfjs/standard_fonts/LiberationSans-BoldItalic.ttf",
"./lib/pdfjs/standard_fonts/LiberationSans-Italic.ttf",
"./lib/pdfjs/standard_fonts/LiberationSans-Regular.ttf",
"./lib/pptxgen.min.js",
"./lib/tess/eng.traineddata.gz",
"./lib/tess/ind.traineddata.gz",
"./lib/tess/tesseract-core-lstm.wasm.js",
"./lib/tess/tesseract-core-relaxedsimd-lstm.wasm.js",
"./lib/tess/tesseract-core-simd-lstm.wasm.js",
"./lib/tess/tesseract.min.js",
"./lib/tess/worker.min.js"
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then(async (c) => {
    await c.addAll(CORE);
    c.addAll(LAZY).catch(() => {}); // OCR & font PDF: diunduh di latar
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V && k !== 'lembar-share').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Menerima file dari menu "Bagikan" Android
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      try {
        const form = await e.request.formData();
        const files = form.getAll('files').filter((f) => f && f.size);
        const c = await caches.open('lembar-share');
        let i = 0;
        for (const f of files) {
          await c.put(new Request(`./__shared/${Date.now()}-${i++}`), new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'dokumen') } }));
        }
      } catch (err) { /* tetap buka aplikasi */ }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
    if (res.ok && new URL(e.request.url).origin === location.origin) { const cp = res.clone(); caches.open(V).then((c) => c.put(e.request, cp)); }
    return res;
  })));
});
