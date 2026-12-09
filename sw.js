// Service worker Lembar — semua aset disimpan supaya jalan 100% offline
const V = 'lembar-v0.1.0';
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
"./js/db.js",
"./js/imaging.js",
"./js/pdfbuild.js",
"./js/scan.js",
"./js/sign.js",
"./js/tools.js",
"./js/util.js",
"./lib/docx-preview.min.js",
"./lib/docx.iife.js",
"./lib/html2canvas.min.js",
"./lib/jszip.min.js",
"./lib/pdf-lib.min.js",
"./lib/pdfjs/pdf.min.mjs",
"./lib/pdfjs/pdf.worker.min.mjs",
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
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
    if (res.ok && new URL(e.request.url).origin === location.origin) { const cp = res.clone(); caches.open(V).then((c) => c.put(e.request, cp)); }
    return res;
  })));
});
