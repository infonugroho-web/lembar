// Editor PDF: tambah teks/tanggal, ubah teks (tutup + ketik ulang), kotak tutup, stabilo, coretan, gambar.
import { h, $$, toast, busy, pickFiles, fileToImage, openPdf, renderPage, safeName, confirmBox, pdfjs, shareOrDownload } from './util.js';
import { saveDoc } from './db.js';
import { thumbFromPdf } from './pdfbuild.js';
import { scaleToMax } from './imaging.js';
import { icon } from './scan.js';
import { loadEditable } from './lock.js';
import { attachZoom, showLoupe, hideLoupe, nudgePad, pageIndicator } from './zoom.js';
import { pageBlocks } from './blocks.js';
import { FAMS, matchFont, cssFamily, embedFont, wrapText } from './fonts.js';

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const today = () => { const d = new Date(); return `${d.getDate()} ${BULAN[d.getMonth()]} ${d.getFullYear()}`; };
const COLORS = { Hitam: '#111318', Biru: '#1634A0', Merah: '#C62828' };
const MODES = [
  ['pilih', 'Pilih', 'Ketuk benda untuk memilih, geser untuk memindah'],
  ['teks', 'Teks', 'Ketuk tempat untuk mengetik'],
  ['ubah', 'Ubah teks', 'Ketuk kotak paragraf untuk mengubah isinya'],
  ['tanggal', 'Tanggal', 'Ketuk tempat untuk menaruh tanggal hari ini'],
  ['tutup', 'Tutup', 'Tarik kotak untuk menutup tulisan (putih)'],
  ['stabilo', 'Stabilo', 'Tarik kotak untuk menandai'],
  ['coret', 'Coret', 'Tulis/coret dengan jari'],
  ['gambar', 'Gambar', 'Pilih foto/logo untuk ditempel'],
];

export async function openPdfEditor({ name, bytes }, onDone) {
  busy('Membuka PDF…');
  let pdf;
  try { pdf = await openPdf(bytes); } catch { busy(false); toast('PDF tidak bisa dibuka', 'err'); return; }
  const lib = await pdfjs();
  const objs = []; // { type, page, x, y, w, h, ... , el }
  let mode = 'pilih', sel = null, color = COLORS.Hitam;
  const pageEls = [];
  let drag = null; // benda yang sedang digambar (kotak/coretan)
  let zoom = null;
  const list = h('div', { class: 'sg-pages ed-pages' });
  const wrapW = Math.min(window.innerWidth - 24, 820);
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    const scale = wrapW / vp.width;
    const cv = await renderPage(p, scale * Math.min(2, devicePixelRatio || 1));
    cv.style.width = '100%'; cv.className = 'sg-canvas'; cv._s = scale * Math.min(2, devicePixelRatio || 1);
    const ink = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ink.setAttribute('class', 'ink-layer'); ink.setAttribute('viewBox', `0 0 ${vp.width} ${vp.height}`); ink.setAttribute('preserveAspectRatio', 'none');
    const pe = h('div', { class: 'sg-page', 'data-i': i - 1 }, cv, ink, h('span', { class: 'sg-num mono' }, `${i}/${pdf.numPages}`));
    Object.assign(pe, { _vp: vp, _scale: scale, _page: p, _ink: ink });
    pageEls.push(pe); list.append(pe);
    bindPage(pe);
    busy(`Membuka PDF… ${i}/${pdf.numPages}`, i / pdf.numPages);
  }
  busy(false);

  // ---------- Toolbar ----------
  const hint = h('p', { class: 'tray-hint' });
  const modeBar = h('div', { class: 'chips ed-modes' }, ...MODES.map(([id, label]) =>
    h('button', { class: 'chip', 'data-m': id, onclick: () => setMode(id) }, label)));
  const props = h('div', { class: 'ed-props' });
  function setMode(m) {
    mode = m;
    $$('.chip', modeBar).forEach((c) => c.classList.toggle('on', c.dataset.m === m));
    hint.textContent = MODES.find((x) => x[0] === m)[2];
    list.classList.toggle('drawing', m === 'coret' || m === 'tutup' || m === 'stabilo');
    list.classList.toggle('show-blocks', m === 'ubah');
    if (m === 'ubah') showBlocks();
    if (m === 'gambar') addImage();
    renderProps();
  }
  function renderProps() {
    props.innerHTML = '';
    const showColor = mode === 'teks' || mode === 'tanggal' || mode === 'coret' || isTxt(sel) || sel?.type === 'ink';
    if (showColor) {
      props.append(...Object.entries(COLORS).map(([n, c]) => h('button', {
        class: 'swatch' + (c === color ? ' on' : ''), style: `--c:${c}`, 'aria-label': n,
        onclick: () => { color = c; if (isTxt(sel)) { sel.color = c; paint(sel); } renderProps(); },
      })));
      if (sel?.type === 'para' && !Object.values(COLORS).includes(sel.color)) props.prepend(h('button', { class: 'swatch on', style: `--c:${sel.color}`, 'aria-label': 'Warna asli' }));
    }
    if (sel?.type === 'para') {
      const ALIGN = [['left', '⟸'], ['center', '≡'], ['right', '⟹'], ['justify', '☰']];
      props.append(
        h('button', { class: 'icon-btn sm', 'aria-label': 'Perkecil', onclick: () => { sel.size = Math.max(5, +(sel.size - 0.5).toFixed(1)); paint(sel); renderProps(); } }, 'A−'),
        h('span', { class: 'mono small' }, `${sel.size.toFixed(1)}`),
        h('button', { class: 'icon-btn sm', 'aria-label': 'Perbesar', onclick: () => { sel.size = Math.min(72, +(sel.size + 0.5).toFixed(1)); paint(sel); renderProps(); } }, 'A+'),
        h('button', { class: 'icon-btn sm' + (sel.bold ? ' on' : ''), 'aria-label': 'Tebal', onclick: () => { sel.bold = !sel.bold; paint(sel); renderProps(); } }, h('b', {}, 'B')),
        h('button', { class: 'icon-btn sm' + (sel.italic ? ' on' : ''), 'aria-label': 'Miring', onclick: () => { sel.italic = !sel.italic; paint(sel); renderProps(); } }, h('i', {}, 'I')),
        h('button', { class: 'chip sm', 'aria-label': 'Ganti huruf', onclick: () => { const ks = Object.keys(FAMS); sel.fam = ks[(ks.indexOf(sel.fam) + 1) % ks.length]; paint(sel); renderProps(); } }, FAMS[sel.fam].label),
        ...ALIGN.map(([a, ic]) => h('button', { class: 'icon-btn sm' + (sel.align === a ? ' on' : ''), 'aria-label': 'Rata ' + a, onclick: () => { sel.align = a; paint(sel); renderProps(); } }, ic)));
    }
    if (sel?.type === 'text') {
      props.append(
        h('button', { class: 'icon-btn sm', 'aria-label': 'Perkecil', onclick: () => { sel.size = Math.max(5, sel.size - 1); paint(sel); renderProps(); } }, 'A−'),
        h('span', { class: 'mono small' }, `${Math.round(sel.size)} pt`),
        h('button', { class: 'icon-btn sm', 'aria-label': 'Perbesar', onclick: () => { sel.size = Math.min(72, sel.size + 1); paint(sel); renderProps(); } }, 'A+'),
        h('button', { class: 'icon-btn sm' + (sel.bold ? ' on' : ''), 'aria-label': 'Tebal', onclick: () => { sel.bold = !sel.bold; paint(sel); renderProps(); } }, h('b', {}, 'B')),
        h('button', { class: 'icon-btn sm', 'aria-label': 'Huruf', onclick: () => { sel.font = sel.font === 'serif' ? 'sans' : 'serif'; paint(sel); renderProps(); } }, sel.font === 'serif' ? 'Serif' : 'Sans'));
    }
    if (sel) {
      if (sel.type !== 'ink') props.append(nudgePad((dx, dy) => { const st = 1 / (zoom?.zoom || 1); sel.x += dx * st; sel.y += dy * st; paint(sel); }));
      props.append(h('button', { class: 'btn danger sm', onclick: () => remove(sel) }, icon('trash'), 'Hapus'));
    }
  }

  // ---------- Benda ----------
  function pe(i) { return pageEls[i]; }
  function add(o) {
    objs.push(o);
    const P = pe(o.page);
    if (o.type === 'ink') { draw(o); return o; }
    const el = h('div', { class: `eo eo-${o.type}` });
    if (isTxt(o)) {
      const tx = h('div', { class: 'eo-text', contenteditable: 'false', spellcheck: 'false' });
      tx.textContent = o.text;
      tx.addEventListener('input', () => { o.text = tx.innerText.replace(/\n$/, ''); fitText(o); });
      tx.addEventListener('blur', () => {
        tx.contentEditable = 'false';
        if (o.text.trim()) return;
        // paragraf dikosongkan = tulisan aslinya dihapus (kotak penutup tetap)
        if (o.type === 'para') o.cover = null;
        remove(o);
      });
      el.append(tx);
    }
    if (o.type === 'img') el.append(h('img', { src: o.src, alt: '', draggable: 'false' }));
    if (o.type === 'img' || o.type === 'rect') el.append(h('span', { class: 'pl-r' }));
    o.el = el; P.append(el);
    bindObj(o);
    paint(o);
    return o;
  }
  function paint(o) {
    if (o.type === 'ink') return draw(o);
    const s = pe(o.page)._scale, st = o.el.style;
    st.left = o.x * s + 'px'; st.top = o.y * s + 'px';
    if (o.type === 'text') {
      const t = o.el.firstChild;
      t.style.fontSize = o.size * s + 'px'; t.style.color = o.color;
      t.style.fontWeight = o.bold ? '700' : '400';
      t.style.fontFamily = o.font === 'serif' ? '"Times New Roman", Times, "Liberation Serif", serif' : 'Helvetica, Arial, "Liberation Sans", sans-serif';
      fitText(o);
    } else if (o.type === 'para') {
      const t = o.el.firstChild;
      Object.assign(t.style, { fontSize: o.size * s + 'px', color: o.color, fontWeight: o.bold ? '700' : '400', fontStyle: o.italic ? 'italic' : 'normal',
        lineHeight: String(o.lh), width: o.w * s + 'px', textAlign: o.align, whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
      st.top = (o.y + paraTop(o)) * s + 'px';
      cssFamily(o.fam, o.bold, o.italic).then((f) => { t.style.fontFamily = f; fitText(o); });
      fitText(o);
    } else { st.width = o.w * s + 'px'; st.height = o.h * s + 'px'; }
    if (o.type === 'rect') st.background = o.fill;
  }
  function fitText(o) {
    const s = pe(o.page)._scale, r = o.el.firstChild.getBoundingClientRect();
    if (o.type !== 'para') o.w = r.width / s;
    o.h = r.height / s;
  }
  // jarak garis dasar pertama dari atas kotak teks (sama di layar & di PDF)
  function baseOff(o) { const f = FAMS[o.fam]; return ((o.lh - (f.asc + f.desc)) * o.size) / 2 + f.asc * o.size; }
  function paraTop() { return 0; }
  function isTxt(o) { return o?.type === 'text' || o?.type === 'para'; }
  function select(o) {
    sel = o;
    objs.forEach((x) => x.el?.classList?.toggle('sel', x === o));
    renderProps();
  }
  function remove(o) {
    const i = objs.indexOf(o); if (i < 0) return;
    objs.splice(i, 1);
    if (o.type === 'ink') o.path?.remove(); else o.el.remove();
    if (o.cover) remove(o.cover);
    if (o.box) pe(o.page).append(o.box); // kotak paragraf muncul lagi bila diurungkan
    if (sel === o) select(null);
  }
  function editText(o) {
    const t = o.el.firstChild;
    t.contentEditable = 'true'; t.focus();
    const r = document.createRange(); r.selectNodeContents(t); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  function bindObj(o) {
    const el = o.el;
    let start = null;
    el.addEventListener('pointerdown', (e) => {
      if (mode === 'coret') return;
      e.stopPropagation();
      if (isTxt(o) && el.firstChild.isContentEditable) return;
      if (sel === o && isTxt(o) && !e.target.classList.contains('pl-r')) { start = { x: e.clientX, y: e.clientY, o: { ...o }, tap: true }; el.setPointerCapture(e.pointerId); return; }
      select(o); el.setPointerCapture(e.pointerId);
      start = { x: e.clientX, y: e.clientY, o: { ...o }, resize: e.target.classList.contains('pl-r') };
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (!start) return;
      if (zoom?.gesture) { start = null; hideLoupe(); return; }
      const s = pe(o.page)._scale, dx = (e.clientX - start.x) / s, dy = (e.clientY - start.y) / s;
      if (start.tap && Math.hypot(dx, dy) * s < 6) return;
      start.tap = false;
      if (start.resize) {
        o.w = Math.max(8, start.o.w + dx);
        o.h = o.type === 'img' ? o.w * start.o.h / start.o.w : Math.max(4, start.o.h + dy);
      } else { o.x = start.o.x + dx; o.y = start.o.y + dy; }
      paint(o);
      if (!start.resize && o.w * s < 120) showLoupe(pe(o.page), o, e.clientX, e.clientY, o.el.querySelector('img'));
    });
    el.addEventListener('pointerup', () => { if (start?.tap && isTxt(o)) editText(o); start = null; hideLoupe(); });
    el.addEventListener('pointercancel', () => { start = null; hideLoupe(); });
  }

  // ---------- Coretan ----------
  function draw(o) {
    const ink = pe(o.page)._ink;
    if (!o.path) { o.path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); ink.append(o.path); }
    o.path.setAttribute('d', o.d);
    o.path.setAttribute('stroke', o.color); o.path.setAttribute('stroke-width', o.width);
    o.path.setAttribute('fill', 'none'); o.path.setAttribute('stroke-linecap', 'round'); o.path.setAttribute('stroke-linejoin', 'round');
  }

  // ---------- Interaksi halaman ----------
  function bindPage(P) {
    const pt = (e) => { const r = P.getBoundingClientRect(); return { x: (e.clientX - r.left) / P._scale, y: (e.clientY - r.top) / P._scale }; };
    P.addEventListener('pointerdown', async (e) => {
      if (e.target.closest('.eo')) return;
      const p = pt(e), page = +P.dataset.i;
      if (mode === 'pilih') { select(null); return; }
      if (mode === 'teks' || mode === 'tanggal') {
        const size = 11;
        const o = add({ type: 'text', page, x: p.x, y: p.y - size * 0.6, size, color, bold: false, font: 'sans', text: mode === 'tanggal' ? today() : '' });
        select(o);
        if (mode === 'teks') setTimeout(() => editText(o), 30); else setMode('pilih');
        return;
      }
      if (mode === 'ubah') {
        if (!e.target.closest('.tb')) toast(P._blocks?.length === 0 ? 'Halaman ini tidak punya tulisan asli (hasil scan?). Jalankan "OCR PDF" dulu, atau pakai Tutup + Teks.' : 'Ketuk salah satu kotak garis putus-putus');
        return;
      }
      if (mode === 'tutup' || mode === 'stabilo' || mode === 'coret') {
        P.setPointerCapture(e.pointerId); e.preventDefault();
        if (mode === 'coret') {
          const o = { type: 'ink', page, color, width: 1.6, d: `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`, pts: [p] };
          objs.push(o); draw(o); drag = { o, P };
        } else {
          const o = add({ type: 'rect', page, x: p.x, y: p.y, w: 1, h: 1, fill: mode === 'tutup' ? '#ffffff' : 'rgba(255, 213, 0, .42)', kind: mode });
          drag = { o, p0: p, P };
        }
      }
    });
    P.addEventListener('pointermove', (e) => {
      if (!drag || drag.P !== P || zoom?.gesture) return;
      const p = pt(e), o = drag.o;
      if (o.type === 'ink') { o.d += ` L${p.x.toFixed(1)} ${p.y.toFixed(1)}`; o.pts.push(p); draw(o); }
      else { o.x = Math.min(p.x, drag.p0.x); o.y = Math.min(p.y, drag.p0.y); o.w = Math.abs(p.x - drag.p0.x); o.h = Math.abs(p.y - drag.p0.y); paint(o); }
    });
    const end = () => {
      if (!drag || drag.P !== P) return;
      const o = drag.o; drag = null;
      if (o.type === 'rect' && (o.w < 3 || o.h < 3)) remove(o);
      else if (o.type === 'rect') select(o);
    };
    P.addEventListener('pointerup', end); P.addEventListener('pointercancel', end);
  }

  // ---------- Ubah teks per paragraf ----------
  async function showBlocks() {
    for (const P of pageEls) {
      if (!P._blocks) {
        const cv = P.querySelector('canvas.sg-canvas');
        try { P._blocks = await pageBlocks(P._page, P._vp, lib, cv); } catch (e) { console.warn(e); P._blocks = []; }
        P._blocks.forEach((b) => {
          const W = P._vp.width, H = P._vp.height, pad = b.fs * 0.15;
          const box = h('button', { class: 'tb', 'aria-label': 'Ubah: ' + b.text.slice(0, 40),
            style: `left:${((b.x0 - pad) / W) * 100}%;top:${((b.top - pad) / H) * 100}%;width:${((b.x1 - b.x0 + pad * 2) / W) * 100}%;height:${((b.bottom - b.top + pad * 2) / H) * 100}%` });
          box.addEventListener('pointerdown', (e) => e.stopPropagation());
          box.addEventListener('click', (e) => { e.stopPropagation(); editBlock(P, b, box); });
          b.box = box;
          P.append(box);
        });
      }
    }
    if (!pageEls.some((P) => P._blocks?.length)) toast('Tidak ada tulisan asli di PDF ini (hasil scan?). Jalankan "OCR PDF" di Alat dulu, atau pakai Tutup + Teks.');
  }

  function editBlock(P, b, box) {
    const i = +P.dataset.i;
    const f = matchFont(b.font);
    const pad = b.fs * 0.12;
    const cover = add({ type: 'rect', page: i, x: b.x0 - pad, y: b.top - pad, w: b.x1 - b.x0 + pad * 2, h: b.bottom - b.top + pad * 2, fill: b.bg || '#ffffff', kind: 'tutup' });
    const o = { type: 'para', page: i, x: b.x0, y: 0, w: (b.maxW || b.x1 - b.x0) + b.fs * 0.35, size: +b.fs.toFixed(2), lh: +b.lh.toFixed(3), fam: f.key, bold: f.bold, italic: f.italic, color: b.color, align: b.align, text: b.text };
    o.y = b.base0 - baseOff(o);
    add(o);
    o.cover = cover; o.box = box;
    box.remove();
    select(o); setTimeout(() => editText(o), 30);
  }

  async function addImage() {
    const [f] = await pickFiles({ accept: 'image/*' });
    setMode('pilih');
    if (!f) return;
    const bmp = await fileToImage(f);
    const c = scaleToMax(bmp, 1400);
    const cv = c instanceof HTMLCanvasElement ? c : Object.assign(document.createElement('canvas'), { width: c.width, height: c.height });
    if (cv !== c) cv.getContext('2d').drawImage(c, 0, 0);
    const png = f.type === 'image/png';
    const src = cv.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9);
    const P = visiblePage(), vp = P._vp;
    const w = vp.width * 0.35, hh = w * cv.height / cv.width;
    select(add({ type: 'img', page: +P.dataset.i, x: (vp.width - w) / 2, y: (vp.height - hh) / 2, w, h: hh, src, png }));
  }
  function visiblePage() {
    const mid = innerHeight / 2; let best = pageEls[0], bd = 1e9;
    for (const P of pageEls) { const r = P.getBoundingClientRect(); const d = Math.abs((r.top + r.bottom) / 2 - mid); if (d < bd) { bd = d; best = P; } }
    return best;
  }

  // ---------- Simpan ----------
  async function build() {
      const { StandardFonts, rgb, degrees } = window.PDFLib;
      const out = await loadEditable(bytes, name);
      const fonts = {
        sans: await out.embedFont(StandardFonts.Helvetica), sansB: await out.embedFont(StandardFonts.HelveticaBold),
        serif: await out.embedFont(StandardFonts.TimesRoman), serifB: await out.embedFont(StandardFonts.TimesRomanBold),
      };
      const col = (hex) => { const n = parseInt(hex.slice(1), 16); return rgb((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
      // urutan: tutup & stabilo dulu, lalu coretan, gambar, teks
      const order = { rect: 0, ink: 1, img: 2, text: 3, para: 3 };
      const fcache = new Map();
      for (const o of [...objs].sort((a, b) => order[a.type] - order[b.type])) {
        const page = out.getPage(o.page), vp = pageEls[o.page]._vp;
        const rot = (pageEls[o.page]._page.rotate || 0) % 360;
        const P = (x, y) => vp.convertToPdfPoint(x, y);
        if (o.type === 'rect') {
          const [x1, y1] = P(o.x, o.y), [x2, y2] = P(o.x + o.w, o.y + o.h);
          const hl = o.kind === 'stabilo';
          page.drawRectangle({ x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), color: hl ? rgb(1, 0.84, 0) : (o.fill?.startsWith('#') ? col(o.fill) : rgb(1, 1, 1)), opacity: hl ? 0.42 : 1 });
        } else if (o.type === 'img') {
          const img = o.png ? await out.embedPng(o.src) : await out.embedJpg(o.src);
          const [ax, ay] = P(o.x, o.y + o.h);
          page.drawImage(img, { x: ax, y: ay, width: o.w, height: o.h, rotate: degrees(rot) });
        } else if (o.type === 'text') {
          const font = fonts[(o.font === 'serif' ? 'serif' : 'sans') + (o.bold ? 'B' : '')];
          const lines = o.text.split('\n');
          lines.forEach((ln, k) => {
            const txt = winAnsi(ln);
            if (!txt) return;
            const [ax, ay] = P(o.x, o.y + o.size * 0.86 + k * o.size * 1.2);
            page.drawText(txt, { x: ax, y: ay, size: o.size, font, color: col(o.color), rotate: degrees(rot) });
          });
        } else if (o.type === 'para') {
          const font = await embedFont(out, o.fam, o.bold, o.italic, fcache);
          const lines = [];
          for (const para of o.text.split('\n')) { const ls = wrapText(para, font, o.size, o.w); ls.forEach((t, k) => lines.push({ t, last: k === ls.length - 1 })); }
          const base = baseOff(o);
          lines.forEach((ln, k) => {
            if (!ln.t) return;
            const y = o.y + base + k * o.lh * o.size;
            const lw = font.widthOfTextAtSize(ln.t, o.size);
            if (o.align === 'justify' && !ln.last && ln.t.includes(' ')) {
              const words = ln.t.split(' ');
              const gap = (o.w - words.reduce((a, w) => a + font.widthOfTextAtSize(w, o.size), 0)) / (words.length - 1);
              let x = o.x;
              for (const w of words) {
                const [ax, ay] = P(x, y);
                page.drawText(w, { x: ax, y: ay, size: o.size, font, color: col(o.color), rotate: degrees(rot) });
                x += font.widthOfTextAtSize(w, o.size) + gap;
              }
              return;
            }
            const x = o.align === 'center' ? o.x + (o.w - lw) / 2 : o.align === 'right' ? o.x + o.w - lw : o.x;
            const [ax, ay] = P(x, y);
            page.drawText(ln.t, { x: ax, y: ay, size: o.size, font, color: col(o.color), rotate: degrees(rot) });
          });
        } else if (o.type === 'ink' && o.pts.length > 1) {
          const [ox, oy] = P(0, 0);
          page.drawSvgPath(o.d, { x: ox, y: oy, borderColor: col(o.color), borderWidth: o.width, borderLineCap: 1 });
        }
      }
      const res = await out.save();
      const nm = safeName(name.replace(/\s*\(edit\)$/i, '') + ' (edit)');
      const { thumb, pages } = await thumbFromPdf(res);
      return saveDoc({ name: nm, bytes: res, pages, thumb });
  }
  function finish(doc, msg) { modal.remove(); pdf.destroy(); hideLoupe(); toast(msg); onDone?.(doc); }
  async function save() {
    document.activeElement?.blur?.();
    if (!objs.length) return toast('Belum ada perubahan', 'err');
    busy('Menyimpan perubahan…');
    try { const doc = await build(); busy(false); finish(doc, `Tersimpan: ${doc.name}.pdf`); }
    catch (e) { console.error(e); busy(false); toast('Gagal menyimpan: ' + e.message, 'err'); }
  }
  // Bagikan langsung: hasil otomatis tersimpan di Dokumen, nama file = judul dokumen
  async function share() {
    document.activeElement?.blur?.();
    if (!objs.length) return toast('Belum ada perubahan', 'err');
    busy('Menyiapkan file…');
    try {
      const doc = await build(); busy(false);
      finish(doc, 'Tersimpan juga di Dokumen');
      await shareOrDownload(doc.blob, `${safeName(name.replace(/\s*\((ttd|edit)\)/gi, ''))}.pdf`);
    } catch (e) { console.error(e); busy(false); toast('Gagal menyiapkan: ' + e.message, 'err'); }
  }

  const undo = h('button', { class: 'icon-btn', 'aria-label': 'Urungkan', onclick: () => { const o = objs.at(-1); if (o) remove(o); else toast('Belum ada perubahan'); } }, '↶');
  const modal = h('div', { class: 'sheet full signer editor-pdf' },
    h('header', { class: 'ed-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Tutup', onclick: async () => { if (!objs.length || await confirmBox('Tutup tanpa menyimpan?', 'Tutup', true)) { modal.remove(); pdf.destroy(); } } }, icon('x')),
      h('b', { class: 'ell' }, name),
      h('div', { class: 'row tight' }, undo,
        h('button', { class: 'icon-btn', 'aria-label': 'Bagikan', onclick: share }, icon('share')),
        h('button', { class: 'btn primary sm', onclick: save }, icon('check'), 'Simpan'))),
    list,
    h('div', { class: 'sg-bottom' }, hint, props, modeBar));
  document.body.append(modal);
  pageIndicator(list, pageEls);
  zoom = attachZoom(list, pageEls, {
    relayout: () => objs.forEach(paint),
    canDoubleTap: () => mode === 'pilih',
    onGesture: () => {
      // dua jari menyentuh → batalkan coretan/kotak yang baru mulai digambar
      if (drag) { const o = drag.o; drag = null; if (o.type === 'ink' ? o.pts.length < 25 : o.w * o.h < 400) remove(o); }
    },
  });
  setMode('pilih');
}

// Huruf standar PDF hanya mendukung WinAnsi — ganti karakter lain
function winAnsi(s) {
  const map = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', ' ': ' ' };
  return [...s].map((ch) => {
    if (map[ch]) return map[ch];
    const c = ch.codePointAt(0);
    return c < 256 && c !== 0x7f ? ch : '?';
  }).join('');
}
