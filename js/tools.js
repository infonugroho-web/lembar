// Alat PDF: gabung, pisah, kompres, Word/Excel → PDF, PDF → Word. Semua diproses di HP.
import { ask, ANDROID, downloadBlob } from './util.js';
import { h, $, $$, toast, busy, pickFiles, fileToImage, openPdf, renderPage, nextFrame, loadScript, shareOrDownload, fmtBytes, baseName, safeName, canvasToBlob, blobToBytes, PAPER, resolvePaper } from './util.js';
import { all, saveDoc, setting } from './db.js';
import { imagesToPdf, thumbFromPdf } from './pdfbuild.js';
import { scaleToMax } from './imaging.js';
import { icon } from './scan.js';
import { loadEditable, unlock, lockState, protect, repair } from './lock.js';
import { embedFont } from './fonts.js';
import { choose } from './sign.js';

const L = (p) => new URL('../lib/' + p, import.meta.url).href;
// docx-preview dan docx sama-sama memakai nama global "docx" → simpan masing-masing
let docxGen, docxPrev;
async function loadDocxGen() { if (!docxGen) { const old = window.docx; await loadScript(L('docx.iife.js')); docxGen = window.docx; if (old) window.docx = old; } return docxGen; }
async function loadDocxPreview() { if (!docxPrev) { await loadScript(L('jszip.min.js')); const old = window.docx; await loadScript(L('docx-preview.min.js')); docxPrev = window.docx; if (old) window.docx = old; } return docxPrev; }

const GROUPS = [
  ['Ubah isi', [
    { title: 'Edit PDF', sub: 'Teks, tanggal, ubah tulisan, tutup, stabilo, coret', ic: 'edit', run: editPdf, hero: true },
    { title: 'Atur & putar', sub: 'Urutkan, putar, hapus halaman', ic: 'rot', run: aturHalaman },
    { title: 'Nomor halaman', sub: '1, 2, 3… atau Hal. 1 dari N', ic: 'num', run: nomorHalaman },
    { title: 'Tanda air', sub: 'SALINAN, DRAFT, dll.', ic: 'stamp', run: tandaAir },
  ]],
  ['Gabung & ringkas', [
    { title: 'Gabung', sub: 'PDF/foto jadi satu', ic: 'merge', run: gabung },
    { title: 'Pisah', sub: 'Ambil atau pecah halaman', ic: 'split', run: pisah },
  ]],
  ['Optimalkan', [
    { title: 'OCR PDF', sub: 'PDF hasil scan jadi bisa dicari, disalin & diedit', ic: 'ocr', run: ocrPdf, wide: true },
    { title: 'Kompres', sub: 'Perkecil untuk upload', ic: 'zip', run: kompres },
    { title: 'Perbaiki PDF', sub: 'Untuk PDF rusak / gagal dibuka', ic: 'fix', run: perbaikiPdf },
  ]],
  ['Konversi', [
    { title: 'Word → PDF', sub: '.docx', ic: 'word', run: word2pdf },
    { title: 'Excel → PDF', sub: '.xlsx / .xls / .csv', ic: 'xls', run: xls2pdf },
    { title: 'PDF → Word', sub: 'Scan dibaca OCR', ic: 'ocr', run: pdf2word },
    { title: 'PDF → JPG', sub: 'Tiap halaman jadi gambar', ic: 'img', run: pdf2jpg },
    { title: 'PDF → PowerPoint', sub: 'Tiap halaman jadi slide (gambar)', ic: 'ppt', run: pdf2ppt },
    { title: 'Ekstrak TXT', sub: 'Ambil semua tulisan (+OCR)', ic: 'txt', run: ekstrakTxt },
  ]],
  ['Keamanan', [
    { title: 'Buka kunci', sub: 'Hapus batasan / sandi yang Anda tahu', ic: 'unlock', run: bukaKunci },
    { title: 'Proteksi', sub: 'Kunci PDF dengan sandi', ic: 'lock', run: proteksi },
  ]],
];

let root, ctx;
export function initTools(el, c) {
  root = el; ctx = c;
  root.innerHTML = '';
  root.append(h('header', { class: 'sec-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Tanpa internet · tanpa unggah'),
    h('h2', { class: 'display' }, 'Alat ', h('em', {}, 'kerja')))));
  for (const [g, tools] of GROUPS) {
    root.append(h('h3', { class: 'group-t' }, g), h('div', { class: 'bento' }, ...tools.map((t) =>
      h('button', { class: 'tool' + (t.hero ? ' hero' : '') + (t.wide ? ' wide' : ''), onclick: () => t.run() },
        h('span', { class: 'tool-ic' }, icon(t.ic)), h('b', {}, t.title), h('span', { class: 'tool-sub' }, t.sub)))));
  }
  root.append(h('p', { class: 'note' }, 'Dokumen tidak pernah dikirim ke server. Konversi Word/Excel memakai huruf yang ada di HP, jadi tata letak bisa sedikit bergeser dari aslinya — selalu periksa hasilnya sebelum dikirim.'));
}

// ---------- Edit PDF ----------
export async function editPdf(given, onDone) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang diedit' });
  if (!src) return;
  const { openPdfEditor } = await import('./edit.js');
  openPdfEditor({ name: src.name, bytes: src.bytes }, (doc) => { ctx.refresh?.(); onDone?.(doc); });
}

// ---------- Atur & putar halaman ----------
export async function aturHalaman(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang diatur' });
  if (!src) return;
  busy('Membaca halaman…');
  let pdf; try { pdf = await openPdf(src.bytes); } catch { busy(false); return toast('PDF tidak bisa dibuka', 'err'); }
  const items = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const p = await pdf.getPage(i + 1);
    const vp = p.getViewport({ scale: 1 });
    items.push({ i, rot: 0, canvas: await renderPage(p, 220 / Math.max(vp.width, vp.height)) });
    busy('Membaca halaman…', (i + 1) / pdf.numPages);
  }
  pdf.destroy(); busy(false);
  const grid = h('div', { class: 'thumbs arrange' });
  const info = h('span', { class: 'mono' });
  const paint = () => {
    grid.innerHTML = '';
    items.forEach((it, k) => {
      it.canvas.style.transform = `rotate(${it.rot}deg)`;
      grid.append(h('div', { class: 'arr' },
        h('div', { class: 'arr-img' }, it.canvas),
        h('span', { class: 'arr-n mono' }, `${k + 1}`),
        h('div', { class: 'arr-act' },
          h('button', { class: 'icon-btn sm', 'aria-label': 'Geser kiri', disabled: k === 0, onclick: () => { [items[k - 1], items[k]] = [items[k], items[k - 1]]; paint(); } }, '‹'),
          h('button', { class: 'icon-btn sm', 'aria-label': 'Putar', onclick: () => { it.rot = (it.rot + 90) % 360; paint(); } }, icon('rot')),
          h('button', { class: 'icon-btn sm', 'aria-label': 'Hapus', onclick: () => { if (items.length > 1) { items.splice(k, 1); paint(); } else toast('Sisakan minimal 1 halaman', 'err'); } }, icon('trash')),
          h('button', { class: 'icon-btn sm', 'aria-label': 'Geser kanan', disabled: k === items.length - 1, onclick: () => { [items[k + 1], items[k]] = [items[k], items[k + 1]]; paint(); } }, '›'))));
    });
    info.textContent = `${items.length} halaman`;
  };
  const sh = h('div', { class: 'sheet full tool-sheet' });
  sh.append(toolHead('Atur & putar halaman', sh),
    h('div', { class: 'tool-body' },
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn ghost sm', onclick: () => { items.forEach((it) => (it.rot = (it.rot + 90) % 360)); paint(); } }, icon('rot'), 'Putar semua'),
        h('button', { class: 'btn ghost sm', onclick: () => { items.reverse(); paint(); } }, 'Balik urutan')),
      grid),
    h('div', { class: 'ed-bar' }, info, h('button', { class: 'btn primary', onclick: async () => {
      busy('Menyusun ulang…');
      try {
        const { degrees } = window.PDFLib;
        const s = await loadEditable(src.bytes);
        const out = await window.PDFLib.PDFDocument.create();
        const pages = await out.copyPages(s, items.map((it) => it.i));
        pages.forEach((p, k) => { if (items[k].rot) p.setRotation(degrees((p.getRotation().angle + items[k].rot) % 360)); out.addPage(p); });
        sh.remove();
        await finishPdf(`${src.name} (diatur)`, await out.save());
      } catch (e) { console.error(e); busy(false); toast('Gagal: ' + e.message, 'err'); }
    } }, icon('check'), 'Simpan')));
  document.body.append(sh);
  paint();
}

// Koordinat "tampilan" (setelah rotasi halaman, asal kiri-bawah) → koordinat PDF
function viewBox(p) {
  const R = ((p.getRotation().angle % 360) + 360) % 360;
  const { x: x0, y: y0, width: W, height: H } = p.getCropBox();
  const swap = R === 90 || R === 270;
  const map = (dx, dy) => R === 90 ? [x0 + W - dy, y0 + dx] : R === 180 ? [x0 + W - dx, y0 + H - dy] : R === 270 ? [x0 + dy, y0 + H - dx] : [x0 + dx, y0 + dy];
  return { W: swap ? H : W, H: swap ? W : H, R, map };
}

// ---------- Nomor halaman ----------
const NUM_FMT = [['1', (i) => `${i}`], ['Hal. 1', (i) => `Hal. ${i}`], ['1 / N', (i, n) => `${i} / ${n}`], ['Halaman 1 dari N', (i, n) => `Halaman ${i} dari ${n}`]];
const NUM_POS = [['Bawah tengah', 'bc'], ['Bawah kanan', 'br'], ['Atas kanan', 'tr']];
export async function nomorHalaman(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang diberi nomor' });
  if (!src) return;
  const o = { fmt: 0, pos: 0, start: 1, skipFirst: false };
  const pick = (arr, key) => h('div', { class: 'chips wrap' }, ...arr.map(([l], k) => h('button', {
    class: 'chip' + (o[key] === k ? ' on' : ''), onclick: (e) => { o[key] = k; $$('.chip', e.target.parentNode).forEach((c) => c.classList.toggle('on', c === e.target)); },
  }, l)));
  const startIn = h('input', { type: 'number', value: 1, inputmode: 'numeric', min: 0 });
  const skip = h('input', { type: 'checkbox' });
  const sh = h('div', { class: 'sheet-bg' }, h('div', { class: 'sheet' },
    h('p', { class: 'eyebrow' }, 'Nomor halaman'), h('h3', { class: 'res-name' }, src.name),
    h('span', { class: 'field-l' }, 'Bentuk'), pick(NUM_FMT, 'fmt'),
    h('span', { class: 'field-l' }, 'Posisi'), pick(NUM_POS, 'pos'),
    h('label', { class: 'field' }, h('span', {}, 'Mulai dari angka'), startIn),
    h('label', { class: 'check' }, skip, h('span', {}, 'Lewati halaman pertama (sampul)')),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: () => sh.remove() }, 'Batal'),
      h('button', { class: 'btn primary grow', onclick: async () => {
        sh.remove(); busy('Memberi nomor…');
        try {
          const { StandardFonts, rgb, degrees } = window.PDFLib;
          const doc = await loadEditable(src.bytes);
          const font = await doc.embedFont(StandardFonts.Helvetica);
          const pages = doc.getPages();
          const from = skip.checked ? 1 : 0, total = pages.length - from;
          let num = Math.max(0, parseInt(startIn.value) || 1);
          pages.forEach((p, k) => {
            if (k < from) return;
            const txt = NUM_FMT[o.fmt][1](num, total + (parseInt(startIn.value) || 1) - 1); num++;
            const size = 10, w = font.widthOfTextAtSize(txt, size);
            const { W, H, R, map } = viewBox(p);
            const pos = NUM_POS[o.pos][1], m = 28;
            const dx = pos === 'bc' ? (W - w) / 2 : W - m - w;
            const dy = pos === 'tr' ? H - m : m - size / 2;
            const [x, y] = map(dx, dy);
            p.drawText(txt, { x, y, size, font, color: rgb(0.15, 0.15, 0.15), rotate: degrees(R) });
          });
          await finishPdf(`${src.name} (bernomor)`, await doc.save());
        } catch (e) { console.error(e); busy(false); toast('Gagal: ' + e.message, 'err'); }
      } }, 'Terapkan'))));
  document.body.append(sh);
}

// ---------- Tanda air ----------
export async function tandaAir(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang diberi tanda air' });
  if (!src) return;
  const o = { color: 0, op: 1 };
  const COL = [['Abu-abu', [0.45, 0.45, 0.45]], ['Merah', [0.8, 0.15, 0.1]], ['Biru', [0.1, 0.25, 0.65]]];
  const OP = [['Tipis', 0.12], ['Sedang', 0.2], ['Tegas', 0.32]];
  const textIn = h('input', { value: 'SALINAN', maxlength: 40 });
  const pick = (arr, key) => h('div', { class: 'chips wrap' }, ...arr.map(([l], k) => h('button', {
    class: 'chip' + (o[key] === k ? ' on' : ''), onclick: (e) => { o[key] = k; $$('.chip', e.target.parentNode).forEach((c) => c.classList.toggle('on', c === e.target)); },
  }, l)));
  const sh = h('div', { class: 'sheet-bg' }, h('div', { class: 'sheet' },
    h('p', { class: 'eyebrow' }, 'Tanda air'), h('h3', { class: 'res-name' }, src.name),
    h('label', { class: 'field' }, h('span', {}, 'Tulisan'), textIn),
    h('div', { class: 'chips wrap' }, ...['SALINAN', 'DRAFT', 'RAHASIA', 'CONTOH', 'ARSIP'].map((w) => h('button', { class: 'chip', onclick: () => (textIn.value = w) }, w))),
    h('span', { class: 'field-l' }, 'Warna'), pick(COL, 'color'),
    h('span', { class: 'field-l' }, 'Ketebalan'), pick(OP, 'op'),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: () => sh.remove() }, 'Batal'),
      h('button', { class: 'btn primary grow', onclick: async () => {
        const text = textIn.value.trim().toUpperCase();
        if (!text) return toast('Isi tulisan tanda air', 'err');
        sh.remove(); busy('Memberi tanda air…');
        try {
          const { StandardFonts, rgb, degrees } = window.PDFLib;
          const doc = await loadEditable(src.bytes);
          const font = await doc.embedFont(StandardFonts.HelveticaBold);
          const [r, g, b] = COL[o.color][1];
          for (const p of doc.getPages()) {
            const { W, H, R, map } = viewBox(p);
            const ang = Math.atan2(H, W);
            const diag = Math.hypot(W, H);
            const size = Math.min(160, (diag * 0.72) / Math.max(1, font.widthOfTextAtSize(text, 1)));
            const tw = font.widthOfTextAtSize(text, size), th = size * 0.7;
            const cx = W / 2, cy = H / 2;
            const [x, y] = map(cx - (tw / 2) * Math.cos(ang) + (th / 2) * Math.sin(ang), cy - (tw / 2) * Math.sin(ang) - (th / 2) * Math.cos(ang));
            p.drawText(text, { x, y, size, font, color: rgb(r, g, b), opacity: OP[o.op][1], rotate: degrees((ang * 180) / Math.PI + R) });
          }
          await finishPdf(`${src.name} (${text.toLowerCase()})`, await doc.save());
        } catch (e) { console.error(e); busy(false); toast('Gagal: ' + e.message, 'err'); }
      } }, 'Terapkan'))));
  document.body.append(sh);
}

// ---------- PDF → JPG ----------
export async function pdf2jpg(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang dijadikan gambar' });
  if (!src) return;
  try {
    busy('Mengubah ke JPG…', 0);
    const pdf = await openPdf(src.bytes);
    const imgs = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const c = await renderPage(await pdf.getPage(i), 150 / 72);
      imgs.push(await canvasToBlob(c, 'image/jpeg', 0.88));
      busy(`Mengubah halaman ${i}/${pdf.numPages}…`, i / pdf.numPages);
    }
    pdf.destroy();
    const base = safeName(src.name);
    if (imgs.length === 1) { busy(false); return resultSheet(`${base}.jpg`, `1 gambar · ${fmtBytes(imgs[0].size)}`, imgs[0], false); }
    await loadScript(L('jszip.min.js'));
    const zip = new window.JSZip();
    imgs.forEach((b, i) => zip.file(`${base} - hlm ${String(i + 1).padStart(2, '0')}.jpg`, b));
    const blob = await zip.generateAsync({ type: 'blob' });
    busy(false);
    resultSheet(`${base} - JPG.zip`, `${imgs.length} gambar (150 dpi) · ${fmtBytes(blob.size)}`, blob, false);
  } catch (e) { console.error(e); busy(false); toast('Gagal: ' + e.message, 'err'); }
}

// ---------- Buka kunci & proteksi ----------
export async function bukaKunci(given) {
  let f = given;
  if (!f) {
    const [file] = await pickFiles({ accept: 'application/pdf' });
    if (!file) return;
    f = { name: baseName(file.name), bytes: new Uint8Array(await file.arrayBuffer()) };
  }
  const st = await lockState(f.bytes);
  if (st === 'bebas') return toast('PDF ini tidak terkunci — bisa langsung dipakai', '');
  const open = await unlock(f.bytes, f.name);
  if (!open) return;
  busy('Menyimpan…');
  await finishPdf(`${f.name} (terbuka)`, open, st === 'sandi' ? ' · sandi dilepas' : ' · batasan dilepas');
}

export async function proteksi(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang dikunci' });
  if (!src) return;
  const v = await ask({ title: `Kunci "${src.name}"`, ok: 'Kunci PDF', fields: [
    { label: 'Sandi', type: 'password' }, { label: 'Ulangi sandi', type: 'password' }],
    note: 'Catat sandinya. Tanpa sandi, PDF ini tidak bisa dibuka siapa pun, termasuk Lembar.' });
  if (!v) return;
  if (v[0].length < 4) return toast('Sandi minimal 4 karakter', 'err');
  if (v[0] !== v[1]) return toast('Sandi tidak sama', 'err');
  try {
    const out = await protect(src.bytes, v[0]);
    const blob = new Blob([out], { type: 'application/pdf' });
    resultSheet(`${safeName(src.name)} (terkunci).pdf`, `Dikunci AES-256 · ${fmtBytes(blob.size)}`, blob, false, 'Versi terkunci tidak disimpan di Dokumen — langsung bagikan atau simpan ke HP.');
  } catch (e) { console.error(e); toast('Gagal mengunci: ' + e.message, 'err'); }
}

// ---------- Pemilih sumber ----------
// Mengembalikan [{ name, bytes, type }]
async function pickSource({ accept, multiple, library = true, title }) {
  return new Promise((res) => {
    const opts = [];
    if (library) opts.push(['Dari dokumen Lembar', async () => res(await pickLibrary(multiple))]);
    opts.push(['Dari file di HP', async () => {
      const fs = await pickFiles({ accept, multiple });
      const out = [];
      for (const f of fs) {
        let bytes = new Uint8Array(await f.arrayBuffer());
        const type = f.type || guessType(f.name);
        if (/pdf/.test(type)) { bytes = await openable(bytes, baseName(f.name)); if (!bytes) continue; }
        out.push({ name: baseName(f.name), bytes, type, file: f });
      }
      res(out);
    }]);
    if (opts.length === 1) return opts[0][1]();
    choose(title, opts);
  });
}
// PDF terkunci sandi dibuka dulu (sandi diminta); batasan edit dibuka otomatis
export async function openable(bytes, name) {
  const st = await lockState(bytes);
  if (st === 'bebas') return bytes;
  return unlock(bytes, name, { quiet: true });
}
function guessType(n) {
  const e = n.split('.').pop().toLowerCase();
  return { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', csv: 'text/csv' }[e] || (/(jpe?g|png|webp|heic)$/.test(e) ? 'image/' + e : '');
}
export async function pickLibrary(multiple) {
  const docs = (await all('docs')).sort((a, b) => b.created - a.created);
  if (!docs.length) { toast('Belum ada dokumen di Lembar', 'err'); return []; }
  return new Promise((res) => {
    const sel = new Set();
    const done = async () => {
      sh.remove();
      const picked = docs.filter((d) => sel.has(d.id));
      res(await Promise.all(picked.map(async (d) => ({ name: d.name, bytes: new Uint8Array(await d.blob.arrayBuffer()), type: 'application/pdf' }))));
    };
    const sh = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === sh) { sh.remove(); res([]); } } },
      h('div', { class: 'sheet tall' }, h('p', { class: 'eyebrow' }, multiple ? 'Pilih dokumen (bisa lebih dari satu)' : 'Pilih dokumen'),
        h('div', { class: 'pick-list' }, ...docs.map((d) => h('button', {
          class: 'pick', onclick: (e) => {
            if (!multiple) { sel.add(d.id); return done(); }
            sel.has(d.id) ? sel.delete(d.id) : sel.add(d.id);
            e.currentTarget.classList.toggle('on', sel.has(d.id));
            okBtn.textContent = `Pilih ${sel.size}`;
          },
        }, d.thumb ? h('img', { src: d.thumb, alt: '' }) : h('span', { class: 'ph' }), h('span', { class: 'ell' }, d.name), h('span', { class: 'mono muted' }, `${d.pages} hlm`)))),
        multiple ? null : h('button', { class: 'btn text', onclick: () => { sh.remove(); res([]); } }, 'Batal')));
    const okBtn = h('button', { class: 'btn primary', onclick: done }, 'Pilih 0');
    if (multiple) sh.firstChild.append(okBtn);
    document.body.append(sh);
  });
}

// Simpan hasil PDF ke Lembar + tawarkan bagikan
async function finishPdf(name, bytes, extra = '') {
  const { thumb, pages } = await thumbFromPdf(bytes);
  const doc = await saveDoc({ name: safeName(name), bytes, pages, thumb });
  busy(false);
  resultSheet(`${doc.name}.pdf`, `${pages} halaman · ${fmtBytes(doc.size)}${extra}`, doc.blob, true);
  ctx.refresh?.();
}

function resultSheet(fname, meta, blob, inLibrary, note) {
  const sh = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === sh) sh.remove(); } },
    h('div', { class: 'sheet' },
      h('p', { class: 'eyebrow ok' }, 'Selesai'),
      h('h3', { class: 'res-name' }, fname),
      h('p', { class: 'muted mono' }, meta),
      inLibrary ? h('p', { class: 'muted' }, 'Sudah tersimpan di Dokumen.') : null,
      note ? h('p', { class: 'muted small' }, note) : null,
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost', onclick: () => sh.remove() }, 'Tutup'),
        ANDROID ? h('button', { class: 'btn ghost', onclick: () => downloadBlob(blob, fname) }, icon('dl'), 'Simpan') : null,
        h('button', { class: 'btn primary grow', onclick: () => shareOrDownload(blob, fname) }, icon('share'), ANDROID ? 'Bagikan' : 'Bagikan / simpan'))));
  document.body.append(sh);
}

// ---------- Gabung ----------
async function gabung() {
  const items = [];
  const sh = h('div', { class: 'sheet full tool-sheet' });
  const list = h('ol', { class: 'merge-list' });
  const paint = () => {
    list.innerHTML = '';
    items.forEach((it, i) => list.append(h('li', {},
      h('span', { class: 'mono n' }, String(i + 1).padStart(2, '0')),
      h('span', { class: 'ell grow' }, it.name, h('small', { class: 'muted' }, it.type.startsWith('image') ? ' · foto' : '')),
      h('button', { class: 'icon-btn sm', disabled: i === 0, onclick: () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; paint(); } }, '↑'),
      h('button', { class: 'icon-btn sm', disabled: i === items.length - 1, onclick: () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; paint(); } }, '↓'),
      h('button', { class: 'icon-btn sm', onclick: () => { items.splice(i, 1); paint(); } }, '×'))));
    if (!items.length) list.append(h('li', { class: 'empty' }, 'Tambahkan minimal dua file. Urutan bisa diatur.'));
    go.disabled = items.length < 2;
  };
  const add = async () => { const got = await pickSource({ accept: 'application/pdf,image/*', multiple: true, title: 'Tambah file' }); items.push(...got); paint(); };
  const go = h('button', { class: 'btn primary grow', onclick: async () => {
    try {
      const { PDFDocument } = window.PDFLib;
      const out = await PDFDocument.create();
      const paper = (await setting('paper2')) || 'A4';
      for (let i = 0; i < items.length; i++) {
        busy(`Menggabungkan ${i + 1}/${items.length}…`, i / items.length);
        const it = items[i];
        let bytes = it.bytes;
        if (it.type.startsWith('image')) {
          const bmp = await fileToImage(new Blob([it.bytes], { type: it.type }));
          const c = scaleToMax(bmp, 2400);
          bytes = await imagesToPdf([{ canvas: toCanvas(c) }], { paper, margin: 10 });
        }
        const src = await loadEditable(bytes);
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach((p) => out.addPage(p));
      }
      busy('Menyimpan…');
      const res = await out.save();
      sh.remove();
      await finishPdf(`${items[0].name} (gabungan)`, res);
    } catch (e) { console.error(e); busy(false); toast('Gagal menggabung: ' + e.message, 'err'); }
  } }, icon('merge'), 'Gabungkan');
  sh.append(toolHead('Gabung PDF', sh), h('div', { class: 'tool-body' }, list,
    h('button', { class: 'btn ghost', onclick: add }, icon('plus'), 'Tambah file')), h('div', { class: 'ed-bar' }, go));
  document.body.append(sh);
  paint();
  add();
}
function toCanvas(c) {
  if (c instanceof HTMLCanvasElement) return c;
  const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; t.getContext('2d').drawImage(c, 0, 0); return t;
}
function toolHead(title, sh) {
  return h('header', { class: 'ed-head' },
    h('button', { class: 'icon-btn', 'aria-label': 'Tutup', onclick: () => sh.remove() }, icon('x')),
    h('b', {}, title), h('span'));
}

// ---------- Pisah ----------
async function pisah() {
  const [src] = await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang dipisah' });
  if (!src) return;
  busy('Membaca halaman…');
  let pdf; try { pdf = await openPdf(src.bytes); } catch { busy(false); return toast('PDF tidak bisa dibuka', 'err'); }
  const n = pdf.numPages;
  const sel = new Set();
  const grid = h('div', { class: 'thumbs' });
  const sh = h('div', { class: 'sheet full tool-sheet' });
  const info = h('span', { class: 'mono' }, '0 dipilih');
  const range = h('input', { placeholder: 'mis. 1-3, 5, 8-10', inputmode: 'text', oninput: () => {
    sel.clear();
    for (const part of range.value.split(',')) {
      const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!m) continue;
      const a = +m[1], b = +(m[2] || m[1]);
      for (let k = Math.min(a, b); k <= Math.max(a, b); k++) if (k >= 1 && k <= n) sel.add(k - 1);
    }
    syncThumbs();
  } });
  const syncThumbs = () => { $$('.thumb', grid).forEach((t, i) => t.classList.toggle('on', sel.has(i))); info.textContent = `${sel.size} dipilih dari ${n}`; };
  for (let i = 0; i < n; i++) {
    const p = await pdf.getPage(i + 1);
    const vp = p.getViewport({ scale: 1 });
    const c = await renderPage(p, 200 / vp.width);
    grid.append(h('button', { class: 'thumb', onclick: () => { sel.has(i) ? sel.delete(i) : sel.add(i); syncThumbs(); } }, c, h('span', { class: 'mono' }, i + 1)));
    busy('Membaca halaman…', (i + 1) / n);
  }
  busy(false);
  pdf.destroy();
  const doExtract = async () => {
    if (!sel.size) return toast('Pilih halaman dulu', 'err');
    busy('Mengambil halaman…');
    const { PDFDocument } = window.PDFLib;
    const s = await loadEditable(src.bytes);
    const out = await PDFDocument.create();
    (await out.copyPages(s, [...sel].sort((a, b) => a - b))).forEach((p) => out.addPage(p));
    const res = await out.save();
    sh.remove();
    await finishPdf(`${src.name} (hlm ${compact([...sel])})`, res);
  };
  const doBurst = async () => {
    const idx = sel.size ? [...sel].sort((a, b) => a - b) : [...Array(n).keys()];
    busy('Memecah halaman…');
    await loadScript(L('jszip.min.js'));
    const { PDFDocument } = window.PDFLib;
    const s = await loadEditable(src.bytes);
    const zip = new window.JSZip();
    for (const i of idx) {
      const out = await PDFDocument.create();
      const [p] = await out.copyPages(s, [i]); out.addPage(p);
      zip.file(`${safeName(src.name)} - hlm ${i + 1}.pdf`, await out.save());
      busy('Memecah halaman…', (idx.indexOf(i) + 1) / idx.length);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    busy(false); sh.remove();
    resultSheet(`${safeName(src.name)} - per halaman.zip`, `${idx.length} file PDF · ${fmtBytes(blob.size)}`, blob, false);
  };
  sh.append(toolHead('Pisah PDF', sh),
    h('div', { class: 'tool-body' }, h('label', { class: 'field' }, h('span', {}, 'Ketik halaman atau ketuk gambar'), range), grid),
    h('div', { class: 'ed-bar' }, info, h('div', { class: 'row' },
      h('button', { class: 'btn ghost grow', onclick: doBurst }, 'Pecah (ZIP)'),
      h('button', { class: 'btn primary grow', onclick: doExtract }, 'Ambil jadi 1 PDF'))));
  document.body.append(sh);
  syncThumbs();
}
function compact(arr) {
  const a = arr.sort((x, y) => x - y).map((x) => x + 1), out = [];
  for (let i = 0; i < a.length; i++) { let j = i; while (a[j + 1] === a[j] + 1) j++; out.push(j > i ? `${a[i]}-${a[j]}` : `${a[i]}`); i = j; }
  return out.join(',');
}

// ---------- Kompres ----------
const LEVELS = { ringan: { dpi: 150, q: 0.72, label: 'Ringan', d: 'Tetap tajam' }, sedang: { dpi: 120, q: 0.58, label: 'Sedang', d: 'Seimbang' }, kuat: { dpi: 90, q: 0.45, label: 'Kuat', d: 'Sekecil mungkin' } };
export async function kompres(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang dikompres' });
  if (!src) return;
  let lvl = 'sedang';
  const sh = h('div', { class: 'sheet-bg' }, h('div', { class: 'sheet' },
    h('p', { class: 'eyebrow' }, `Kompres · ${fmtBytes(src.bytes.length)}`), h('h3', { class: 'res-name' }, src.name),
    h('div', { class: 'levels' }, ...Object.entries(LEVELS).map(([k, v]) => h('button', {
      class: 'level' + (k === lvl ? ' on' : ''), onclick: (e) => { lvl = k; $$('.level', sh).forEach((b) => b.classList.toggle('on', b === e.currentTarget)); },
    }, h('b', {}, v.label), h('span', {}, v.d)))),
    h('p', { class: 'muted small' }, 'Halaman diubah menjadi gambar terkompresi, jadi teks di PDF hasil tidak bisa diblok/disalin. Ukuran kertas tidak berubah.'),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: () => sh.remove() }, 'Batal'),
      h('button', { class: 'btn primary grow', onclick: async () => { sh.remove(); await runKompres(src, LEVELS[lvl]); } }, 'Kompres'))));
  document.body.append(sh);
}
async function runKompres(src, L0) {
  try {
    busy('Mengompres…', 0);
    const pdf = await openPdf(src.bytes);
    const { PDFDocument } = window.PDFLib;
    const out = await PDFDocument.create();
    for (let i = 1; i <= pdf.numPages; i++) {
      const p = await pdf.getPage(i);
      const vp = p.getViewport({ scale: 1 });
      const c = await renderPage(p, L0.dpi / 72);
      const jpg = await out.embedJpg(await blobToBytes(await canvasToBlob(c, 'image/jpeg', L0.q)));
      const pg = out.addPage([vp.width, vp.height]);
      pg.drawImage(jpg, { x: 0, y: 0, width: vp.width, height: vp.height });
      busy(`Mengompres halaman ${i}/${pdf.numPages}…`, i / pdf.numPages);
    }
    pdf.destroy();
    const res = await out.save();
    if (res.length >= src.bytes.length * 0.97) {
      busy(false);
      return toast(`PDF ini sudah kecil (${fmtBytes(src.bytes.length)}). Coba level Kuat.`, 'err');
    }
    const pct = Math.round((1 - res.length / src.bytes.length) * 100);
    await finishPdf(`${src.name} (kompres)`, res, ` · turun ${pct}% dari ${fmtBytes(src.bytes.length)}`);
  } catch (e) { console.error(e); busy(false); toast('Gagal kompres: ' + e.message, 'err'); }
}

// ---------- Render HTML → PDF (dipakai Word & Excel) ----------
function stageBox(width) {
  const box = h('div', { class: 'render-stage' });
  if (width) box.style.width = width + 'px';
  document.body.append(box);
  return box;
}
// Potong kanvas tinggi menjadi halaman. breaks: posisi y (px kanvas) yang aman untuk dipotong
async function canvasToPages(out, canvas, pageWpt, pageHpt, breaks, quality = 0.88, frame, pad) {
  // frame: { PW, PH, m } → konten ditaruh dalam halaman PW×PH dengan margin m
  // pad: { top, bottom } (px kanvas) → margin atas/bawah halaman Word dipertahankan di halaman lanjutan
  const pxPerPt = canvas.width / pageWpt;
  const pageHpx = Math.floor(pageHpt * pxPerPt);
  const pt = pad?.top || 0, pb = pad?.bottom || 0;
  let y = 0, first = true;
  while (y < canvas.height - pb - 2) {
    const room = first ? pageHpx - pb : pageHpx - pt - pb;
    let end = Math.min(canvas.height, y + room);
    if (end < canvas.height && breaks?.length) {
      const ok = breaks.filter((b) => b > y + room * 0.5 && b <= end);
      if (ok.length) end = ok[ok.length - 1];
    }
    const slice = document.createElement('canvas');
    slice.width = canvas.width; slice.height = end - y;
    const sx = slice.getContext('2d', { willReadFrequently: true }); sx.fillStyle = '#fff'; sx.fillRect(0, 0, slice.width, slice.height);
    sx.drawImage(canvas, 0, y, canvas.width, end - y, 0, 0, canvas.width, end - y);
    // Lewati sisa halaman yang praktis kosong (bukan halaman pertama)
    if (!first && inkRatio(slice) < 0.015) { y = end; continue; }
    const img = await out.embedJpg(await blobToBytes(await canvasToBlob(slice, 'image/jpeg', quality)));
    const PW = frame?.PW ?? pageWpt, PH = frame?.PH ?? pageHpt, m = frame?.m ?? 0;
    const pg = out.addPage([PW, PH]);
    const off = first ? 0 : pt / pxPerPt;
    pg.drawImage(img, { x: m, y: PH - m - off - slice.height / pxPerPt, width: pageWpt, height: slice.height / pxPerPt });
    y = end; first = false;
  }
}

// Proporsi baris kanvas yang berisi tinta (garis tipis tunggal dianggap kosong)
function inkRatio(c) {
  const w = c.width, d = c.getContext('2d').getImageData(0, 0, w, c.height).data;
  let rows = 0;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < w; x += 3) { const i = (y * w + x) * 4; if (d[i] + d[i + 1] + d[i + 2] < 600) { rows++; break; } }
  }
  return rows / c.height;
}

// Foto elemen HTML → kanvas
function snap(el, scale) {
  return window.html2canvas(el, { scale, backgroundColor: '#ffffff', logging: false, useCORS: true,
    onclone: (doc) => { const st = doc.createElement('style'); st.textContent = 'img{display:inline}'; doc.head.append(st); } });
}

// ---------- Word → PDF ----------
export async function word2pdf(given) {
  const [src] = given ? [given] : await pickSource({ accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', multiple: false, library: false, title: 'File Word' });
  if (!src) return;
  if (!/docx|wordprocessingml/.test(src.type + (src.file?.name || ''))) {
    return toast('Hanya mendukung .docx. File .doc lama: buka & simpan ulang sebagai .docx dulu.', 'err');
  }
  try {
    busy('Membaca dokumen Word…');
    const DP = await loadDocxPreview();
    await loadScript(L('html2canvas.min.js'));
    const box = stageBox();
    const styles = h('div');
    box.append(styles);
    const body = h('div'); box.append(body);
    await DP.renderAsync(src.bytes, body, styles, {
      className: 'docx', inWrapper: true, ignoreWidth: false, ignoreHeight: false, breakPages: true,
      ignoreLastRenderedPageBreak: false, renderHeaders: true, renderFooters: true, renderFootnotes: true, useBase64URL: true,
    });
    await document.fonts?.ready; await nextFrame();
    const sections = $$('section.docx', body);
    const { PDFDocument } = window.PDFLib;
    const out = await PDFDocument.create();
    for (let i = 0; i < sections.length; i++) {
      busy(`Menyusun halaman ${i + 1}/${sections.length}…`, i / sections.length);
      const sec = sections[i];
      const cs = getComputedStyle(sec);
      const wpx = sec.offsetWidth, hpx = parseFloat(cs.minHeight) || sec.offsetHeight;
      const wpt = wpx * 0.75, hpt = hpx * 0.75; // CSS px → pt
      const c = await snap(sec, 2);
      // Titik potong aman: di antara paragraf
      const top = sec.getBoundingClientRect().top;
      const br = $$('p, tr, table, h1, h2, h3', sec).map((e) => (e.getBoundingClientRect().bottom - top) * 2);
      const pad = { top: parseFloat(cs.paddingTop) * 2, bottom: parseFloat(cs.paddingBottom) * 2 };
      await canvasToPages(out, c, wpt, hpt, br, 0.85, null, pad);
    }
    box.remove();
    if (!sections.length) throw new Error('isi dokumen kosong');
    const res = await out.save();
    await finishPdf(src.name, res);
  } catch (e) { console.error(e); $('.render-stage')?.remove(); busy(false); toast('Gagal konversi Word: ' + e.message, 'err'); }
}

// ---------- Excel → PDF ----------
export async function xls2pdf(given) {
  const [src] = given ? [given] : await pickSource({ accept: '.xlsx,.xls,.csv,.ods', multiple: false, library: false, title: 'File Excel' });
  if (!src) return;
  try {
    busy('Membaca spreadsheet…');
    await Promise.all([loadScript(L('xlsx.full.min.js')), loadScript(L('html2canvas.min.js'))]);
    const wb = window.XLSX.read(src.bytes, { type: 'array', cellStyles: true, cellDates: true });
    const { PDFDocument } = window.PDFLib;
    const out = await PDFDocument.create();
    const paper = resolvePaper((await setting('paper2')) || 'A4');
    let count = 0;
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      if (!ws['!ref']) continue;
      busy(`Menyusun sheet "${name}"…`);
      const html = window.XLSX.utils.sheet_to_html(ws, { header: '', footer: '' });
      const box = stageBox();
      box.classList.add('xls');
      box.innerHTML = `<h4>${escapeHtml(name)}</h4>` + html;
      const table = $('table', box);
      if (!table || !table.rows.length) { box.remove(); continue; }
      // buang kolom & baris kosong di ujung sudah ditangani sheet_to_html
      await nextFrame();
      const tw = box.scrollWidth;
      const marginPt = 28;
      // Pilih orientasi yang membuat huruf paling besar
      const natW = tw * 0.75;
      const sP = Math.min(1, (paper.w - marginPt * 2) / natW), sL = Math.min(1, (paper.h - marginPt * 2) / natW);
      const land = sL > sP * 1.12;
      const PW = land ? paper.h : paper.w, PH = land ? paper.w : paper.h;
      const scale = 2;
      const c = await snap(box, scale);
      // tambahkan margin dengan menaruh di kanvas berbingkai
      const top = box.getBoundingClientRect().top;
      const breaks = [...table.rows].map((r) => (r.getBoundingClientRect().bottom - top) * scale);
      const inner = { w: PW - marginPt * 2, h: PH - marginPt * 2 };
      const before = out.getPageCount();
      // Tabel sempit tidak diperbesar melebihi ukuran aslinya
      const fitW = Math.min(inner.w, (c.width / scale) * 0.75);
      await canvasToPages(out, c, fitW, inner.h, breaks, 0.8, { PW, PH, m: marginPt });
      count += out.getPageCount() - before;
      box.remove();
    }
    if (!count) throw new Error('semua sheet kosong');
    await finishPdf(src.name, await out.save());
  } catch (e) { console.error(e); $$('.render-stage').forEach((b) => b.remove()); busy(false); toast('Gagal konversi Excel: ' + e.message, 'err'); }
}
function escapeHtml(s) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ---------- PDF → Word ----------
export async function pdf2word(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang dijadikan Word' });
  if (!src) return;
  let ocrWorker;
  try {
    busy('Membaca PDF…');
    const D = await loadDocxGen();
    const pdf = await openPdf(src.bytes);
    const sections = [];
    let ocrPages = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      busy(`Mengambil teks halaman ${i}/${pdf.numPages}…`, (i - 1) / pdf.numPages);
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const chars = tc.items.reduce((a, it) => a + (it.str || '').trim().length, 0);
      let paras;
      if (chars < 25) {
        // Halaman hasil scan → OCR
        busy(`Membaca tulisan (OCR) halaman ${i}/${pdf.numPages}… pertama kali agak lama`, (i - 1) / pdf.numPages);
        if (!ocrWorker) ocrWorker = await makeOcr();
        const c = await renderPage(page, 2.2);
        const { data } = await ocrWorker.recognize(c);
        paras = ocrParas(data.text);
        ocrPages++;
      } else {
        paras = textParas(tc.items, vp);
      }
      const children = paras.map((p) => new D.Paragraph({
        alignment: p.center ? D.AlignmentType.CENTER : D.AlignmentType.LEFT,
        spacing: { after: 120 },
        children: [new D.TextRun({ text: p.text, size: Math.round(Math.min(40, Math.max(18, p.size * 2))), bold: p.bold })],
      }));
      if (!children.length) children.push(new D.Paragraph({ children: [] }));
      const land = vp.width > vp.height;
      sections.push({
        properties: { page: { size: { width: Math.round(vp.width * 20), height: Math.round(vp.height * 20), orientation: land ? D.PageOrientation.LANDSCAPE : D.PageOrientation.PORTRAIT }, margin: { top: 1000, bottom: 1000, left: 1100, right: 1100 } } },
        children,
      });
    }
    pdf.destroy();
    if (ocrWorker) await ocrWorker.terminate();
    busy('Membuat file Word…');
    const doc = new D.Document({ creator: 'Lembar', styles: { default: { document: { run: { font: 'Calibri' } } } }, sections });
    const blob = await D.Packer.toBlob(doc);
    busy(false);
    resultSheet(`${safeName(src.name)}.docx`, `${sections.length} halaman${ocrPages ? ` · ${ocrPages} dibaca OCR` : ''} · ${fmtBytes(blob.size)}`, blob, false);
  } catch (e) { console.error(e); try { await ocrWorker?.terminate(); } catch {} busy(false); toast('Gagal konversi: ' + e.message, 'err'); }
}

async function makeOcr() {
  await loadScript(L('tess/tesseract.min.js'));
  let fail;
  const failed = new Promise((_, rej) => (fail = rej));
  const timer = setTimeout(() => fail(new Error('mesin OCR tidak bisa dimuat')), 90000);
  const w = window.Tesseract.createWorker(['ind', 'eng'], 1, {
    errorHandler: (e) => fail(new Error('OCR: ' + (e?.message || e))),
    workerPath: L('tess/worker.min.js'),
    corePath: L('tess/'),
    langPath: L('tess/'),
    gzip: true,
    cacheMethod: 'write',
  });
  try { return await Promise.race([w, failed]); } finally { clearTimeout(timer); }
}

const LIST = /^\s*(\d{1,3}[.)]|[a-zA-Z][.)]|[-•*–])\s/;
function ocrParas(text) {
  const out = [];
  for (const block of text.split(/\n\s*\n/)) {
    let cur = null;
    for (const raw of block.split('\n')) {
      const ln = raw.trim();
      if (!ln) continue;
      if (!cur || LIST.test(ln)) { cur = { text: ln, size: 11 }; out.push(cur); }
      else cur.text = cur.text.endsWith('-') ? cur.text.slice(0, -1) + ln : cur.text + ' ' + ln;
    }
  }
  return out;
}

// Susun baris & paragraf dari potongan teks PDF
function textParas(items, vp) {
  const its = items.filter((it) => it.str && it.str.trim() !== '' || it.hasEOL).map((it) => ({
    s: it.str, x: it.transform[4], y: it.transform[5], w: it.width, fs: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10,
    bold: /bold|black|heavy/i.test(it.fontName || ''),
  })).filter((it) => it.s);
  its.sort((a, b) => (Math.abs(b.y - a.y) > Math.min(a.fs, b.fs) * 0.45 ? b.y - a.y : a.x - b.x));
  const lines = [];
  for (const it of its) {
    const L0 = lines[lines.length - 1];
    if (L0 && Math.abs(L0.y - it.y) < it.fs * 0.45) {
      const gap = it.x - (L0.x1);
      L0.t += (gap > it.fs * 0.22 && !L0.t.endsWith(' ') && !it.s.startsWith(' ') ? ' ' : '') + it.s;
      L0.x1 = Math.max(L0.x1, it.x + it.w); L0.fs = Math.max(L0.fs, it.fs);
    } else lines.push({ y: it.y, x0: it.x, x1: it.x + it.w, t: it.s, fs: it.fs, bold: it.bold });
  }
  const paras = [];
  let cur = null, prev = null;
  const W = vp.width;
  for (const ln of lines) {
    const t = ln.t.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const center = Math.abs((ln.x0 + ln.x1) / 2 - W / 2) < W * 0.05 && (ln.x1 - ln.x0) < W * 0.7 && ln.x0 > W * 0.15;
    const gap = prev ? prev.y - ln.y : 0;
    const newPara = !cur || gap > ln.fs * 1.75 || LIST.test(t) || Math.abs(ln.fs - cur.size) > 1.2 || center || cur.center
      || /[.:;?!]$/.test(cur.text) && ln.x0 > prev.x0 + ln.fs; // baris menjorok = paragraf baru
    if (newPara) { cur = { text: t, size: ln.fs, center, bold: ln.bold }; paras.push(cur); }
    else cur.text += (cur.text.endsWith('-') ? '' : ' ') + t;
    prev = ln;
  }
  return paras;
}


// ---------- OCR PDF: lapisan teks tak terlihat di atas halaman hasil scan ----------
export async function ocrPdf(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF hasil scan' });
  if (!src) return;
  let worker;
  try {
    busy('Menyiapkan OCR…', 0);
    const pdf = await openPdf(src.bytes);
    const out = await loadEditable(src.bytes, src.name);
    const P = window.PDFLib;
    const font = await embedFont(out, 'sans', false, false, new Map());
    let done = 0, skipped = 0, words = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      if (tc.items.reduce((a, it) => a + (it.str || '').trim().length, 0) >= 25) { skipped++; continue; }
      busy(`Membaca tulisan halaman ${i}/${pdf.numPages}…${worker ? '' : ' (pertama kali agak lama)'}`, (i - 1) / pdf.numPages);
      if (!worker) worker = await makeOcr();
      const sc = Math.min(2.4, 3000 / Math.max(vp.width, vp.height));
      const c = await renderPage(page, sc);
      const { data } = await worker.recognize(c, {}, { blocks: true });
      const pg = out.getPage(i - 1);
      pg.setFont(font);
      const key = pg.fontKey;
      const ops = [];
      for (const b of data.blocks || []) for (const para of b.paragraphs || []) for (const ln of para.lines || []) {
        const lb = ln.bbox, base = ln.baseline;
        // tinggi huruf dari jarak atas baris ke garis dasar
        for (const w of ln.words || []) {
          const txt = (w.text || '').trim();
          if (!txt || w.confidence < 25) continue;
          const bx = w.bbox;
          const by = base && base.x1 !== base.x0 ? base.y0 + ((base.y1 - base.y0) * ((bx.x0 + bx.x1) / 2 - base.x0)) / (base.x1 - base.x0) : bx.y1;
          const size = Math.max(3, ((by - lb.y0) / sc) / 0.74);
          let enc; try { enc = font.encodeText(txt); } catch { continue; }
          const natural = font.widthOfTextAtSize(txt, size);
          const sx = natural > 0 ? ((bx.x1 - bx.x0) / sc) / natural : 1;
          const [px, py] = vp.convertToPdfPoint(bx.x0 / sc, by / sc);
          ops.push(P.beginText(), P.setFontAndSize(key, size), P.setTextRenderingMode(P.TextRenderingMode.Invisible),
            P.setTextMatrix(sx, 0, 0, 1, px, py), P.showText(enc), P.endText());
          words++;
        }
      }
      if (ops.length) pg.pushOperators(P.pushGraphicsState(), ...ops, P.popGraphicsState());
      done++;
    }
    pdf.destroy();
    if (worker) await worker.terminate();
    if (!done) { busy(false); return toast('Semua halaman sudah berisi tulisan asli — tidak perlu OCR'); }
    busy('Menyimpan…');
    await finishPdf(`${src.name} (OCR)`, await out.save(), ` · ${words} kata terbaca${skipped ? `, ${skipped} hlm sudah bertulisan` : ''}`);
  } catch (e) { console.error(e); try { await worker?.terminate(); } catch {} busy(false); toast('Gagal OCR: ' + e.message, 'err'); }
}

// ---------- Ekstrak TXT ----------
export async function ekstrakTxt(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang diambil tulisannya' });
  if (!src) return;
  let worker;
  try {
    busy('Mengambil tulisan…', 0);
    const pdf = await openPdf(src.bytes);
    const parts = [];
    let ocrPages = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      let paras;
      if (tc.items.reduce((a, it) => a + (it.str || '').trim().length, 0) < 25) {
        busy(`Membaca tulisan (OCR) halaman ${i}/${pdf.numPages}…`, (i - 1) / pdf.numPages);
        if (!worker) worker = await makeOcr();
        const { data } = await worker.recognize(await renderPage(page, 2.2));
        paras = ocrParas(data.text); ocrPages++;
      } else paras = textParas(tc.items, vp);
      parts.push((pdf.numPages > 1 ? `— Halaman ${i} —\n\n` : '') + paras.map((p) => p.text).join('\n\n'));
      busy(`Mengambil tulisan ${i}/${pdf.numPages}…`, i / pdf.numPages);
    }
    pdf.destroy();
    if (worker) await worker.terminate();
    const text = parts.join('\n\n\n');
    const blob = new Blob(['﻿' + text], { type: 'text/plain;charset=utf-8' });
    busy(false);
    resultSheet(`${safeName(src.name)}.txt`, `${text.length.toLocaleString('id')} huruf${ocrPages ? ` · ${ocrPages} hlm dibaca OCR` : ''}`, blob, false,
      text.slice(0, 160).replace(/\s+/g, ' ') + (text.length > 160 ? '…' : ''));
  } catch (e) { console.error(e); try { await worker?.terminate(); } catch {} busy(false); toast('Gagal: ' + e.message, 'err'); }
}

// ---------- Perbaiki PDF ----------
export async function perbaikiPdf(given) {
  let f = given;
  if (!f) {
    const [file] = await pickFiles({ accept: 'application/pdf,.pdf' });
    if (!file) return;
    f = { name: baseName(file.name), bytes: new Uint8Array(await file.arrayBuffer()) };
  }
  busy('Memperbaiki struktur PDF…');
  const fixed = await repair(f.bytes);
  if (!fixed) { busy(false); return toast('PDF terlalu rusak, tidak bisa diselamatkan', 'err'); }
  try {
    const doc = await openPdf(fixed); const n = doc.numPages; doc.destroy();
    await finishPdf(`${f.name} (diperbaiki)`, fixed, ` · ${n} halaman terbaca`);
  } catch { busy(false); toast('Struktur diperbaiki tetapi isinya tetap tidak terbaca', 'err'); }
}

// ---------- PDF → PowerPoint (tiap halaman jadi slide gambar) ----------
export async function pdf2ppt(given) {
  const [src] = given ? [given] : await pickSource({ accept: 'application/pdf', multiple: false, title: 'PDF yang dijadikan PowerPoint' });
  if (!src) return;
  try {
    busy('Menyusun slide…', 0);
    await loadScript(L('jszip.min.js'));
    await loadScript(L('pptxgen.min.js'));
    const pdf = await openPdf(src.bytes);
    const nPages = pdf.numPages;
    const p1 = (await pdf.getPage(1)).getViewport({ scale: 1 });
    const W = p1.width / 72, H = p1.height / 72;
    const pptx = new window.PptxGenJS();
    pptx.defineLayout({ name: 'PDF', width: W, height: H });
    pptx.layout = 'PDF';
    pptx.title = src.name;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const c = await renderPage(page, Math.min(2.2, 2400 / Math.max(vp.width, vp.height)));
      const k = Math.min(W / (vp.width / 72), H / (vp.height / 72));
      const w = (vp.width / 72) * k, hh = (vp.height / 72) * k;
      pptx.addSlide().addImage({ data: c.toDataURL('image/jpeg', 0.85), x: (W - w) / 2, y: (H - hh) / 2, w, h: hh });
      busy(`Menyusun slide ${i}/${pdf.numPages}…`, i / pdf.numPages);
    }
    pdf.destroy();
    const blob = await pptx.write({ outputType: 'blob' });
    busy(false);
    resultSheet(`${safeName(src.name)}.pptx`, `${nPages} slide · ${fmtBytes(blob.size)}`, blob, false, 'Setiap slide berisi gambar halaman (teks tidak bisa diedit di PowerPoint).');
  } catch (e) { console.error(e); busy(false); toast('Gagal: ' + e.message, 'err'); }
}
