// Tanda tangan, paraf & stempel: 3 slot masing-masing, lalu tempel ke PDF
import { confirmBox } from './util.js';
import { h, $, $$, toast, busy, pickFiles, fileToImage, openPdf, renderPage, nextFrame, safeName, shareOrDownload } from './util.js';
import { all, put, del, uid, saveDoc } from './db.js';
import { extractMark, scaleToMax, trim } from './imaging.js';
import { thumbFromPdf } from './pdfbuild.js';
import { icon } from './scan.js';
import { attachZoom, showLoupe, hideLoupe, nudgePad, pageIndicator } from './zoom.js';
import { loadEditable, unlock, lockState, protect } from './lock.js';

export const KINDS = [
  // pos: posisi awal (proporsi halaman) — tempat yang lazim di surat dinas
  { id: 'ttd', label: 'Tanda tangan', short: 'TTD', mode: 'tinta', draw: true, defW: 0.28, pos: [0.62, 0.74] },
  { id: 'paraf', label: 'Paraf', short: 'Paraf', mode: 'tinta', draw: true, defW: 0.10, pos: [0.84, 0.92] },
  { id: 'stempel', label: 'Stempel / cap', short: 'Cap', mode: 'cap', draw: false, defW: 0.22, pos: [0.50, 0.74] },
];
export const MAX_SLOT = 3;

let root;
export async function initMarks(el) { root = el; await renderMarks(); }

export async function getMarks() {
  const m = await all('marks');
  return m.sort((a, b) => a.slot - b.slot);
}

export async function renderMarks() {
  const marks = await getMarks();
  root.innerHTML = '';
  root.append(h('header', { class: 'sec-head' },
    h('div', {}, h('p', { class: 'eyebrow' }, 'Disimpan di HP ini saja'),
      h('h2', { class: 'display' }, 'Tanda tangan ', h('em', {}, '& cap')))));
  for (const k of KINDS) {
    const mine = marks.filter((m) => m.kind === k.id);
    const row = h('div', { class: 'slots' });
    for (let s = 0; s < MAX_SLOT; s++) {
      const m = mine.find((x) => x.slot === s);
      row.append(m
        ? h('div', { class: 'slot filled' },
          h('div', { class: 'slot-img checker' }, h('img', { src: m.png, alt: `${k.label} ${s + 1}` })),
          h('div', { class: 'slot-act' },
            h('span', { class: 'slot-n' }, `${k.short} ${s + 1}`),
            h('button', { class: 'icon-btn sm', 'aria-label': 'Ganti', onclick: () => create(k, s) }, icon('edit')),
            h('button', { class: 'icon-btn sm', 'aria-label': 'Hapus', onclick: async () => { if (await confirmBox(`Hapus ${k.label} ${s + 1}?`, 'Hapus', true)) { await del('marks', m.id); renderMarks(); } } }, icon('trash'))))
        : h('button', { class: 'slot empty', onclick: () => create(k, s) },
          h('span', { class: 'plus' }, '+'), h('span', {}, `${k.short} ${s + 1}`)));
    }
    root.append(h('section', { class: 'mark-sec' },
      h('div', { class: 'mark-title' }, h('h3', {}, k.label), h('span', { class: 'count mono' }, `${mine.length}/${MAX_SLOT}`)),
      row));
  }
  root.append(h('p', { class: 'note' },
    'Tip foto: tanda tangan di kertas putih polos, cahaya terang, tanpa bayangan. Latar otomatis dibuat transparan. Untuk cap, foto cap basah sedekat mungkin.'));
}

async function create(kind, slot) {
  const opts = [];
  if (kind.draw) opts.push(['Gambar di layar', () => drawPad(kind, slot)]);
  opts.push(['Foto dari kertas', () => fromPhoto(kind, slot, true)]);
  opts.push(['Pilih gambar dari galeri', () => fromPhoto(kind, slot, false)]);
  choose(`${kind.label} ${slot + 1}`, opts);
}

export function choose(title, opts) {
  const sh = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === sh) sh.remove(); } },
    h('div', { class: 'sheet' }, h('p', { class: 'eyebrow' }, title),
      ...opts.map(([label, fn]) => h('button', { class: 'sheet-opt', onclick: () => { sh.remove(); fn(); } }, label)),
      h('button', { class: 'btn text', onclick: () => sh.remove() }, 'Batal')));
  document.body.append(sh);
}

async function storeMark(kind, slot, canvas) {
  const c = scaleToMax(canvas, 900);
  const existing = (await getMarks()).find((m) => m.kind === kind.id && m.slot === slot);
  await put('marks', { id: existing?.id || uid(), kind: kind.id, slot, png: c.toDataURL('image/png'), w: c.width, h: c.height, created: Date.now() });
  toast(`${kind.label} ${slot + 1} tersimpan`);
  renderMarks();
}

async function fromPhoto(kind, slot, cam) {
  const [f] = await pickFiles({ accept: 'image/*', capture: cam ? 'environment' : undefined });
  if (!f) return;
  busy('Memisahkan dari latar…'); await nextFrame();
  try {
    const bmp = await fileToImage(f);
    let c = scaleToMax(bmp, 1800);
    if (!(c instanceof HTMLCanvasElement)) { const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; t.getContext('2d').drawImage(c, 0, 0); c = t; }
    // PNG yang sudah transparan dipakai apa adanya
    const isPng = f.type === 'image/png' && hasAlpha(c);
    const out = isPng ? trim(c) : extractMark(c, kind.mode);
    busy(false);
    if (!out) return toast('Tidak menemukan coretan di foto', 'err');
    reviewMark(kind, slot, out, c);
  } catch (e) { console.error(e); busy(false); toast('Gagal membaca foto', 'err'); }
}

function hasAlpha(c) {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4 * 97) if (d[i] < 250) return true;
  return false;
}

// Pratinjau + pilihan warna tinta sebelum disimpan
function reviewMark(kind, slot, mark, src) {
  let cur = mark;
  const img = h('img', { src: cur.toDataURL() });
  const recolor = (rgb) => { cur = rgb ? extractMark(src, kind.mode, rgb) : extractMark(src, kind.mode); img.src = cur.toDataURL(); };
  const sh = h('div', { class: 'sheet-bg' }, h('div', { class: 'sheet' },
    h('p', { class: 'eyebrow' }, 'Periksa hasil'),
    h('div', { class: 'review checker' }, img),
    kind.mode === 'tinta' ? h('div', { class: 'chips' },
      h('button', { class: 'chip on', onclick: (e) => { sel(e); recolor(null); } }, 'Warna asli'),
      h('button', { class: 'chip', onclick: (e) => { sel(e); recolor([20, 24, 32]); } }, 'Hitam'),
      h('button', { class: 'chip', onclick: (e) => { sel(e); recolor([22, 52, 160]); } }, 'Biru')) : null,
    h('div', { class: 'row' },
      h('button', { class: 'btn ghost', onclick: () => sh.remove() }, 'Ulangi'),
      h('button', { class: 'btn primary grow', onclick: () => { sh.remove(); storeMark(kind, slot, cur); } }, 'Simpan'))));
  function sel(e) { $$('.chip', e.target.parentNode).forEach((c) => c.classList.remove('on')); e.target.classList.add('on'); }
  document.body.append(sh);
}

function drawPad(kind, slot) {
  const colors = { Hitam: '#14181F', Biru: '#1634A0' };
  let color = colors.Biru, width = kind.id === 'paraf' ? 5 : 4;
  const cv = h('canvas', { class: 'pad' });
  const modal = h('div', { class: 'sheet full padwrap' },
    h('header', { class: 'ed-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Tutup', onclick: () => modal.remove() }, icon('x')),
      h('b', {}, `${kind.label} ${slot + 1}`),
      h('button', { class: 'btn text', onclick: () => clear() }, 'Hapus')),
    h('div', { class: 'pad-stage' }, h('div', { class: 'pad-line' }, h('span', {}, '×')), cv),
    h('div', { class: 'ed-bar' },
      h('div', { class: 'chips' }, ...Object.entries(colors).map(([n, c]) =>
        h('button', { class: 'chip' + (c === color ? ' on' : ''), onclick: (e) => { color = c; $$('.chip', e.target.parentNode).forEach((x) => x.classList.toggle('on', x === e.target)); } },
          h('i', { class: 'dot', style: `background:${c}` }), n)),
        h('button', { class: 'chip', onclick: (e) => { width = width === 4 ? 6.5 : width === 6.5 ? 2.8 : 4; e.target.textContent = `Tebal ${width === 2.8 ? 'tipis' : width === 4 ? 'sedang' : 'tebal'}`; } }, 'Tebal sedang')),
      h('button', { class: 'btn primary', onclick: () => { const t = trim(cv, 10); if (!t) return toast('Belum ada coretan', 'err'); modal.remove(); storeMark(kind, slot, t); } }, icon('check'), 'Simpan')));
  document.body.append(modal);
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const ctx = cv.getContext('2d');
  requestAnimationFrame(() => {
    const r = cv.getBoundingClientRect();
    cv.width = r.width * dpr; cv.height = r.height * dpr;
    ctx.scale(dpr, dpr); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  });
  const clear = () => ctx.clearRect(0, 0, cv.width, cv.height);
  let last = null, lastW = width;
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); last = pt(e); lastW = width; });
  cv.addEventListener('pointermove', (e) => {
    if (!last) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs) {
      const p = pt(ev);
      const d = Math.hypot(p.x - last.x, p.y - last.y);
      if (d < 0.8) continue;
      const pr = ev.pressure && ev.pointerType === 'pen' ? 0.5 + ev.pressure : 1;
      const w = Math.max(width * 0.45, Math.min(width * 1.25, width * pr * (1.15 - Math.min(0.6, d / 40))));
      const nw = lastW * 0.6 + w * 0.4;
      ctx.strokeStyle = color; ctx.lineWidth = nw;
      ctx.beginPath(); ctx.moveTo(last.x, last.y);
      const mx = (last.x + p.x) / 2, my = (last.y + p.y) / 2;
      ctx.quadraticCurveTo(last.x, last.y, mx, my); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p; lastW = nw;
    }
  });
  const end = () => (last = null);
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  function pt(e) { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
}

// ---------- Tempel ke PDF ----------
/** doc: { name, bytes } */
export async function openSigner({ name, bytes }, onDone) {
  const marks = await getMarks();
  if (!marks.length) {
    toast('Buat dulu tanda tangan / paraf / cap di tab TTD', 'err');
    return false;
  }
  busy('Membuka PDF…');
  let pdf;
  try { pdf = await openPdf(bytes); } catch (e) { busy(false); toast('PDF tidak bisa dibuka (mungkin terkunci sandi)', 'err'); return false; }
  const modal = h('div', { class: 'sheet full signer' });
  const list = h('div', { class: 'sg-pages' });
  const placed = []; // { page, x, y, w, h (viewport scale 1), mark, el }
  const pageEls = [];
  const wrapW = Math.min(window.innerWidth - 24, 820);
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i);
    const vp1 = p.getViewport({ scale: 1 });
    const scale = wrapW / vp1.width;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cv = await renderPage(p, scale * dpr);
    cv.style.width = '100%'; cv.className = 'sg-canvas'; cv._s = scale * dpr;
    const pe = h('div', { class: 'sg-page', 'data-i': i - 1 }, cv, h('span', { class: 'sg-num mono' }, `${i}/${pdf.numPages}`));
    pe._vp = vp1; pe._scale = scale; pe._page = p;
    pageEls.push(pe); list.append(pe);
    busy(`Membuka PDF… ${i}/${pdf.numPages}`, i / pdf.numPages);
  }
  busy(false);

  const tray = h('div', { class: 'tray' }, ...KINDS.flatMap((k) => marks.filter((m) => m.kind === k.id).map((m) =>
    h('button', { class: 'tray-item checker', title: `${k.label} ${m.slot + 1}`, onclick: () => addMark(m) },
      h('img', { src: m.png, alt: '' }), h('span', {}, `${k.short} ${m.slot + 1}`)))));

  function visiblePage() {
    const mid = window.innerHeight / 2;
    let best = pageEls[0], bd = 1e9;
    for (const pe of pageEls) { const r = pe.getBoundingClientRect(); const d = Math.abs((r.top + r.bottom) / 2 - mid); if (d < bd) { bd = d; best = pe; } }
    return best;
  }

  function addMark(m, pe = visiblePage(), pos) {
    const kind = KINDS.find((k) => k.id === m.kind);
    const vp = pe._vp;
    const w = pos?.w ?? vp.width * kind.defW;
    const hh = w * (m.h / m.w);
        // titik tengah awal: posisi lazim, tapi bila halaman sedang di-scroll, pastikan terlihat
    const cx = vp.width * kind.pos[0], cy = vp.height * kind.pos[1];
    const it = { page: +pe.dataset.i, x: pos?.x ?? Math.min(vp.width - w, Math.max(0, cx - w / 2)), y: pos?.y ?? Math.min(vp.height - hh, Math.max(0, cy - hh / 2)), w, h: hh, mark: m };
    const el = h('div', { class: 'placed sel' },
      h('img', { src: m.png, alt: '', draggable: 'false' }),
      h('button', { class: 'pl-x', 'aria-label': 'Hapus' }, '×'),
      h('span', { class: 'pl-r', 'aria-label': 'Ubah ukuran' }),
      m.kind === 'paraf' ? h('button', { class: 'pl-all' }, 'Semua hlm') : null);
    it.el = el; placed.push(it);
    pe.append(el); layout(it, pe);
    select(it);
    el.querySelector('.pl-x').addEventListener('click', (e) => { e.stopPropagation(); el.remove(); placed.splice(placed.indexOf(it), 1); if (selIt === it) select(null); });
    el.querySelector('.pl-all')?.addEventListener('click', (e) => {
      e.stopPropagation();
      let n = 0;
      pageEls.forEach((p2) => {
        if (+p2.dataset.i === it.page) return;
        const rx = it.x / pe._vp.width, ry = it.y / pe._vp.height, rw = it.w / pe._vp.width;
        addMark(m, p2, { x: rx * p2._vp.width, y: ry * p2._vp.height, w: rw * p2._vp.width }); n++;
      });
      select(it);
      toast(`Paraf disalin ke ${n} halaman lain`);
    });
    // geser
    let start = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      select(it); el.setPointerCapture(e.pointerId);
      const resize = e.target.classList.contains('pl-r');
      start = { x: e.clientX, y: e.clientY, it: { ...it }, resize };
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (!start) return;
      if (zoom?.gesture) { start = null; hideLoupe(); return; }
      const s = pe._scale, dx = (e.clientX - start.x) / s, dy = (e.clientY - start.y) / s;
      if (start.resize) {
        it.w = Math.max(20, start.it.w + dx); it.h = it.w * (m.h / m.w);
      } else {
        it.x = Math.min(vp.width - it.w * 0.2, Math.max(-it.w * 0.8, start.it.x + dx));
        it.y = Math.min(vp.height - it.h * 0.2, Math.max(-it.h * 0.8, start.it.y + dy));
      }
      layout(it, pe);
      // kaca pembesar untuk benda kecil (mis. paraf)
      if (!start.resize && it.w * pe._scale < 120) showLoupe(pe, it, e.clientX, e.clientY, el.querySelector('img'));
    });
    const stop = () => { start = null; hideLoupe(); };
    el.addEventListener('pointerup', stop); el.addEventListener('pointercancel', stop);
    if (!pos) pe.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return it;
  }
  function layout(it, pe) {
    const s = pe._scale;
    Object.assign(it.el.style, { left: it.x * s + 'px', top: it.y * s + 'px', width: it.w * s + 'px', height: it.h * s + 'px' });
  }
  let selIt = null;
  const nudge = nudgePad((dx, dy) => {
    if (!selIt) return;
    const step = 1 / (zoom?.zoom || 1); // 1 pt, lebih halus saat diperbesar
    selIt.x += dx * step; selIt.y += dy * step; layout(selIt, pageEls[selIt.page]);
  });
  nudge.hidden = true;
  function select(it) {
    selIt = it || null;
    placed.forEach((p) => p.el.classList.toggle('sel', p === it));
    nudge.hidden = !selIt;
  }
  list.addEventListener('pointerdown', (e) => { if (!e.target.closest('.placed')) select(null); });
  function undo() {
    const it = placed.pop();
    if (!it) return toast('Belum ada yang ditempel');
    it.el.remove(); if (selIt === it) select(null);
  }

  // Susun PDF final (tanda tangan "dibakar" ke halaman) dan simpan ke Dokumen
  async function build() {
      const { degrees } = window.PDFLib;
      const out = await loadEditable(bytes);
      const cache = new Map();
      for (const it of placed) {
        let img = cache.get(it.mark.id);
        if (!img) { img = await out.embedPng(it.mark.png); cache.set(it.mark.id, img); }
        const page = out.getPage(it.page);
        const pjs = await pdf.getPage(it.page + 1);
        const vp = pjs.getViewport({ scale: 1 });
        // titik kiri-bawah gambar (di tampilan) → koordinat PDF
        const [ax, ay] = vp.convertToPdfPoint(it.x, it.y + it.h);
        const rot = (pjs.rotate || 0) % 360;
        page.drawImage(img, { x: ax, y: ay, width: it.w, height: it.h, rotate: degrees(rot) });
      }
      const res = await out.save();
      const nm = safeName(name.replace(/\s*\(ttd\)$/i, '') + ' (ttd)');
      const { thumb, pages } = await thumbFromPdf(res);
      const doc = await saveDoc({ name: nm, bytes: res, pages, thumb });
      return doc;
  }
  function finish(doc, msg) {
    modal.remove(); pdf.destroy(); hideLoupe();
    toast(msg);
    onDone?.(doc);
  }
  async function save() {
    if (!placed.length) return toast('Ketuk tanda tangan di bawah untuk menempel', 'err');
    busy('Menempel ke PDF…');
    try { const doc = await build(); busy(false); finish(doc, `Tersimpan: ${doc.name}.pdf`); }
    catch (e) { console.error(e); busy(false); toast('Gagal menyimpan: ' + e.message, 'err'); }
  }
  // Bagikan langsung: simpan ke Dokumen (otomatis) lalu buka menu bagikan, nama file = judul dokumen
  async function share() {
    if (!placed.length) return toast('Ketuk tanda tangan di bawah untuk menempel', 'err');
    busy('Menyiapkan file…');
    try {
      const doc = await build();
      busy(false);
      finish(doc, 'Tersimpan juga di Dokumen');
      await shareOrDownload(doc.blob, `${safeName(name.replace(/\s*\((ttd|edit)\)/gi, ''))}.pdf`);
    } catch (e) { console.error(e); busy(false); toast('Gagal menyiapkan: ' + e.message, 'err'); }
  }

  modal.append(
    h('header', { class: 'ed-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Tutup', onclick: async () => { if (!placed.length || await confirmBox('Tutup tanpa menyimpan?', 'Tutup', true)) { modal.remove(); pdf.destroy(); } } }, icon('x')),
      h('b', { class: 'ell' }, name),
      h('div', { class: 'row tight' },
        h('button', { class: 'icon-btn', 'aria-label': 'Urungkan', onclick: undo }, '↶'),
        h('button', { class: 'icon-btn', 'aria-label': 'Bagikan', onclick: share }, icon('share')),
        h('button', { class: 'btn primary sm', onclick: save }, icon('check'), 'Simpan'))),
    list,
    h('div', { class: 'sg-bottom' }, h('p', { class: 'tray-hint' }, 'Ketuk untuk menempel · geser untuk memindah · dua jari untuk zoom · ketuk 2× untuk perbesar'), nudge, tray));
  document.body.append(modal);
  pageIndicator(list, pageEls);
  const zoom = attachZoom(list, pageEls, { relayout: () => placed.forEach((it) => layout(it, pageEls[it.page])) });
  return true;
}
