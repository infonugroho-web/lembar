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
export const MM = 72 / 25.4;
export const PAPER = {
  A4: { w: 595.28, h: 841.89, label: 'A4', mm: '210×297' },
  F4: { w: 215 * MM, h: 330 * MM, label: 'F4', mm: '215×330' },
  Letter: { w: 612, h: 792, label: 'Letter', mm: '216×279' },
  Legal: { w: 612, h: 1008, label: 'Legal', mm: '216×356' },
  A5: { w: 419.53, h: 595.28, label: 'A5', mm: '148×210' },
};
// Pilihan di layar scan: Otomatis, ukuran baku, Custom
export const PAPER_CHOICES = ['Auto', 'A4', 'F4', 'Letter', 'Legal', 'A5', 'Custom'];
let customPaper = { w: 210, h: 297 };
export function setCustomPaper(mm) { if (mm?.w && mm?.h) customPaper = mm; }
export function getCustomPaper() { return customPaper; }
// Ukuran kertas (pt) untuk pilihan tertentu. Untuk 'Auto', ratio (tinggi/lebar, potret) dipakai menebak.
export function resolvePaper(key, ratio) {
  if (key === 'Custom') return { w: customPaper.w * MM, h: customPaper.h * MM, label: `${customPaper.w}×${customPaper.h}` };
  if (PAPER[key]) return PAPER[key];
  // Otomatis: cari ukuran baku dengan rasio terdekat (A5 = rasio A4, jadi dipilih A4)
  if (!ratio) return PAPER.A4;
  let best = null, bd = 1;
  for (const k of ['A4', 'F4', 'Letter', 'Legal']) {
    const d = Math.abs(PAPER[k].h / PAPER[k].w / ratio - 1);
    if (d < bd) { bd = d; best = k; }
  }
  if (bd < 0.045) return PAPER[best];
  // Bukan ukuran baku (kuitansi, kartu, dll.) → ikuti bentuk aslinya selebar A4
  return { w: PAPER.A4.w, h: PAPER.A4.w * ratio, label: 'Bebas' };
}

// Dialog isian sederhana (pengganti prompt bawaan)
export function ask({ title, label, value = '', type = 'text', ok = 'OK', fields, note }) {
  return new Promise((res) => {
    const fs = fields || [{ label, value, type }];
    const inputs = fs.map((f) => h('input', { type: f.type || 'text', value: f.value ?? '', inputmode: f.inputmode, placeholder: f.placeholder || '', autocomplete: 'off' }));
    const done = (v) => { sh.remove(); res(v); };
    const sh = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === sh) done(null); } },
      h('form', { class: 'sheet', onsubmit: (e) => { e.preventDefault(); done(fields ? inputs.map((i) => i.value) : inputs[0].value); } },
        h('p', { class: 'eyebrow' }, title),
        ...fs.map((f, i) => h('label', { class: 'field' }, h('span', {}, f.label), inputs[i])),
        note ? h('p', { class: 'muted small' }, note) : null,
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn ghost', onclick: () => done(null) }, 'Batal'),
          h('button', { type: 'submit', class: 'btn primary grow' }, ok))));
    document.body.append(sh);
    setTimeout(() => inputs[0].focus(), 60);
  });
}
export function confirmBox(msg, ok = 'Ya', danger) {
  return new Promise((res) => {
    const done = (v) => { sh.remove(); res(v); };
    const sh = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === sh) done(false); } },
      h('div', { class: 'sheet' }, h('p', { class: 'confirm-msg' }, msg),
        h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: () => done(false) }, 'Batal'),
          h('button', { class: 'btn grow ' + (danger ? 'dangerfill' : 'primary'), onclick: () => done(true) }, ok))));
    document.body.append(sh);
  });
}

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

// Versi APK: jembatan ke Android (bagikan, simpan ke Download, file masuk)
export const ANDROID = typeof window !== 'undefined' && !!window.LembarAndroid;
export function blobToB64(blob) {
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = rej; fr.readAsDataURL(blob); });
}
export async function shareFiles(list) {
  // list: [{ blob, name }]
  if (ANDROID) {
    for (const f of list) window.LembarAndroid.shareAdd(f.name, f.blob.type || 'application/pdf', await blobToB64(f.blob));
    const types = [...new Set(list.map((f) => f.blob.type || 'application/pdf'))];
    window.LembarAndroid.shareCommit(types.length === 1 ? types[0] : '*/*');
    return;
  }
  const files = list.map((f) => new File([f.blob], f.name, { type: f.blob.type || 'application/pdf' }));
  if (navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  for (const f of list) downloadBlob(f.blob, f.name);
}

export function downloadBlob(blob, name) {
  if (ANDROID) { blobToB64(blob).then((b) => window.LembarAndroid.save(name, blob.type || 'application/octet-stream', b)); return; }
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export async function shareOrDownload(blob, name) {
  if (ANDROID) return shareFiles([{ blob, name }]);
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
