// Utilitas umum Lembar
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// Ukuran kertas dalam point PDF (1 pt = 1/72 inci)
export const PAPER = {
  A4: { w: 595.28, h: 841.89, label: 'A4' },
  Letter: { w: 612, h: 792, label: 'Letter' },
};

export function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0) + ' MB';
}

export function fmtDate(t) {
  const d = new Date(t);
  const bln = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getDate()} ${bln[d.getMonth()]} ${d.getFullYear()}, ${p(d.getHours())}.${p(d.getMinutes())}`;
}

export function stamp() {
  const d = new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function toast(msg, kind = '') {
  const t = h('div', { class: 'toast ' + kind, role: 'status' }, msg);
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); }, 2600);
}

// Overlay proses dengan pesan & progres
let busyEl;
export function busy(msg, pct) {
  if (msg === false) { busyEl?.remove(); busyEl = null; return; }
  if (!busyEl) {
    busyEl = h('div', { class: 'busy' }, h('div', { class: 'busy-card' },
      h('div', { class: 'spin' }), h('p', { class: 'busy-msg' }), h('div', { class: 'bar' }, h('i'))));
    document.body.append(busyEl);
  }
  busyEl.querySelector('.busy-msg').textContent = msg;
  const bar = busyEl.querySelector('.bar');
  bar.style.visibility = pct == null ? 'hidden' : 'visible';
  if (pct != null) bar.firstChild.style.width = Math.round(pct * 100) + '%';
}

export function pickFiles({ accept = '*/*', multiple = false, capture } = {}) {
  return new Promise((res) => {
    const inp = h('input', { type: 'file', accept, multiple, capture, style: 'display:none' });
    document.body.append(inp);
    inp.addEventListener('change', () => { res([...inp.files]); inp.remove(); });
    // Jika dibatalkan, tidak ada event; bersihkan saat fokus kembali
    window.addEventListener('focus', () => setTimeout(() => { if (!inp.files?.length) { res([]); inp.remove(); } }, 800), { once: true });
    inp.click();
  });
}

export function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

export async function fileToImage(file) {
  // createImageBitmap menghormati orientasi EXIF di browser modern
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try { return await loadImage(url); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
}

export function canvasToBlob(c, type = 'image/jpeg', q = 0.85) {
  return new Promise((res) => c.toBlob(res, type, q));
}

export async function blobToBytes(b) { return new Uint8Array(await b.arrayBuffer()); }

export function downloadBlob(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export async function shareOrDownload(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  downloadBlob(blob, name);
}

const loaded = {};
export function loadScript(src) {
  if (!loaded[src]) loaded[src] = new Promise((res, rej) => {
    const s = h('script', { src });
    s.onload = res; s.onerror = () => rej(new Error('Gagal memuat ' + src));
    document.head.append(s);
  });
  return loaded[src];
}

let pdfjsP;
export function pdfjs() {
  if (!pdfjsP) pdfjsP = import('../lib/pdfjs/pdf.min.mjs').then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL('../lib/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    return m;
  });
  return pdfjsP;
}

export async function openPdf(bytes) {
  const lib = await pdfjs();
  return lib.getDocument({
    data: bytes.slice ? bytes.slice(0) : bytes,
    standardFontDataUrl: new URL('../lib/pdfjs/standard_fonts/', import.meta.url).href,
  }).promise;
}

export async function renderPage(page, scale) {
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c;
}

export function baseName(n) { return n.replace(/\.[^.]+$/, ''); }
export function safeName(n) { return n.replace(/[^\p{L}\p{N} ._()-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'Dokumen'; }

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
