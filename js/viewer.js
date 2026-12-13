// Penampil PDF: zoom dua jari / ketuk 2×, cari kata, lalu lanjut ke TTD, Edit, Bagikan, atau alat lain.
import { h, $, $$, toast, busy, openPdf, renderPage, pdfjs } from './util.js';
import { icon } from './scan.js';
import { attachZoom, pageIndicator } from './zoom.js';

/**
 * d: dokumen; actions: { sign(), edit(), share(), more() } — dipanggil dengan close() sebagai argumen
 */
export async function openViewer(d, actions) {
  busy('Membuka…');
  let pdf;
  try { pdf = await openPdf(new Uint8Array(await d.blob.arrayBuffer())); }
  catch { busy(false); toast('PDF tidak bisa dibuka', 'err'); return; }
  const lib = await pdfjs();
  const n = pdf.numPages;
  const list = h('div', { class: 'sg-pages viewer' });
  const pages = [];
  const dpr = Math.min(2, devicePixelRatio || 1);

  // ---------- Cari ----------
  const q = h('input', { type: 'search', placeholder: 'Cari kata di dokumen…', enterkeyhint: 'search', autocomplete: 'off' });
  const count = h('span', { class: 'mono small v-count' });
  const prevB = h('button', { class: 'icon-btn sm', 'aria-label': 'Sebelumnya', onclick: () => go(-1) }, '↑');
  const nextB = h('button', { class: 'icon-btn sm', 'aria-label': 'Berikutnya', onclick: () => go(1) }, '↓');
  const searchBar = h('div', { class: 'v-search', hidden: true },
    h('span', { class: 'search-ic', 'aria-hidden': 'true' }, icon('search')), q, count, prevB, nextB);
  let hits = [], cur = -1, timer = null;
  const texts = new Map();

  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runSearch, 280); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } });

  async function pageText(i) {
    if (!texts.has(i)) {
      const p = pages[i];
      const tc = await p._page.getTextContent();
      texts.set(i, tc.items.filter((it) => it.str).map((it) => {
        const t = lib.Util.transform(p._vp.transform, it.transform);
        const fh = Math.hypot(t[2], t[3]);
        const fam = tc.styles[it.fontName]?.fontFamily || 'sans-serif';
        return { s: it.str, x: t[4], base: t[5], fh, w: it.width * p._vp.scale, fam };
      }));
    }
    return texts.get(i);
  }

  async function runSearch() {
    const word = q.value.trim().toLowerCase();
    $$('.hl', list).forEach((e) => e.remove());
    hits = []; cur = -1;
    if (word.length < 2) { count.textContent = ''; return; }
    count.textContent = '…';
    let anyText = false;
    for (let i = 0; i < n; i++) {
      const items = await pageText(i);
      if (items.length) anyText = true;
      const p = pages[i], W = p._vp.width, H = p._vp.height;
      for (const it of items) {
        const s = it.s.toLowerCase();
        let k = s.indexOf(word);
        while (k >= 0) {
          // posisi kata di dalam potongan teks, diukur dengan lebar huruf (bukan jumlah huruf)
          const [f0, f1] = spanFrac(it, k, word.length);
          const x = it.x + it.w * f0, w = Math.max(4, it.w * (f1 - f0));
          const el = h('div', { class: 'hl', style: `left:${(x / W) * 100}%;top:${((it.base - it.fh * 0.95) / H) * 100}%;width:${(w / W) * 100}%;height:${((it.fh * 1.2) / H) * 100}%` });
          p.append(el);
          hits.push({ el, page: i });
          k = s.indexOf(word, k + word.length);
        }
      }
    }
    if (!hits.length) {
      count.textContent = anyText ? 'Tidak ada' : 'Tak ada teks';
      if (!anyText) toast('PDF ini hasil scan (gambar), jadi tulisannya tidak bisa dicari');
      return;
    }
    go(1);
  }
  const mctx = document.createElement('canvas').getContext('2d');
  function spanFrac(it, k, len) {
    mctx.font = `100px ${it.fam}`;
    const full = mctx.measureText(it.s).width || 1;
    return [mctx.measureText(it.s.slice(0, k)).width / full, mctx.measureText(it.s.slice(0, k + len)).width / full];
  }
  function go(dir) {
    if (!hits.length) return;
    hits[cur]?.el.classList.remove('cur');
    cur = (cur + dir + hits.length) % hits.length;
    const hEl = hits[cur].el;
    hEl.classList.add('cur');
    count.textContent = `${cur + 1}/${hits.length}`;
    ensureRendered(pages[hits[cur].page]);
    hEl.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  }
  function toggleSearch() {
    searchBar.hidden = !searchBar.hidden;
    requestAnimationFrame(() => list.dispatchEvent(new Event('scroll')));
    if (!searchBar.hidden) setTimeout(() => q.focus(), 50);
    else { q.value = ''; runSearch(); }
  }

  // ---------- Halaman (dirender saat mendekati layar) ----------
  for (let i = 1; i <= n; i++) {
    const p = await pdf.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    const pe = h('div', { class: 'sg-page v-page', 'data-i': i - 1, style: `aspect-ratio:${vp.width}/${vp.height}` },
      h('span', { class: 'sg-num mono' }, `${i}/${n}`));
    Object.assign(pe, { _vp: vp, _page: p });
    pages.push(pe); list.append(pe);
  }
  async function ensureRendered(pe) {
    if (pe._rendering || pe.querySelector('canvas.sg-canvas')) return;
    pe._rendering = true;
    const s = (pe.clientWidth / pe._vp.width) * dpr;
    try {
      const c = await renderPage(pe._page, Math.min(s, 4096 / pe._vp.width));
      c.className = 'sg-canvas'; c.style.width = '100%'; c._s = s;
      pe.prepend(c);
    } catch { /* abaikan */ }
    pe._rendering = false;
  }
  const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && ensureRendered(e.target)), { root: list, rootMargin: '600px 0px' });

  // ---------- Strip gambar halaman (lompat cepat) ----------
  const strip = h('div', { class: 'v-strip', hidden: n < 2 });
  const thumbs = pages.map((pe, i) => {
    const t = h('button', { class: 'v-th', 'aria-label': `Halaman ${i + 1}`, style: `aspect-ratio:${pe._vp.width}/${pe._vp.height}`,
      onclick: () => pe.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, h('span', { class: 'mono' }, i + 1));
    t._pe = pe; strip.append(t); return t;
  });
  const tio = new IntersectionObserver((es) => es.forEach(async (e) => {
    if (!e.isIntersecting || e.target._done) return;
    e.target._done = true; tio.unobserve(e.target);
    try { const c = await renderPage(e.target._pe._page, 90 / e.target._pe._vp.width); c.className = 'v-th-c'; e.target.prepend(c); } catch { /* abaikan */ }
  }), { root: strip, rootMargin: '0px 200px' });
  thumbs.forEach((t) => tio.observe(t));
  list.addEventListener('pagechange', (e) => {
    thumbs.forEach((t, i) => t.classList.toggle('on', i === e.detail));
    thumbs[e.detail]?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  });

  const close = () => { io.disconnect(); tio.disconnect(); sh.remove(); pdf.destroy(); };
  const act = (k) => () => actions[k]?.(close);
  const sh = h('div', { class: 'sheet full v-sheet' },
    h('header', { class: 'ed-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Tutup', onclick: close }, icon('x')),
      h('div', { class: 'v-title' }, h('b', { class: 'ell' }, d.name), h('span', { class: 'mono small muted' }, `${n} hlm`)),
      h('button', { class: 'icon-btn', 'aria-label': 'Cari', onclick: toggleSearch }, icon('search'))),
    searchBar,
    list,
    strip,
    h('nav', { class: 'v-actions' },
      h('button', { class: 'va primary', onclick: act('sign') }, icon('pen'), h('span', {}, 'TTD / Cap')),
      h('button', { class: 'va', onclick: act('edit') }, icon('edit'), h('span', {}, 'Edit')),
      h('button', { class: 'va', onclick: act('share') }, icon('share'), h('span', {}, 'Bagikan')),
      h('button', { class: 'va', onclick: act('more') }, icon('tools'), h('span', {}, 'Alat & lainnya'))));
  document.body.append(sh);
  busy(false);
  pages.forEach((pe) => { pe._baseW = pe.clientWidth; io.observe(pe); });
  pageIndicator(list, pages, () => { if (n > 1) strip.hidden = !strip.hidden; });
  attachZoom(list, pages, { relayout: () => {} });
  return close;
}
