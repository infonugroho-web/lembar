// Zoom & geser halaman di layar TTD dan Edit PDF.
// Dua jari: cubit = zoom 1×–4×, geser = pan. Satu jari tetap untuk benda (TTD, cap, teks, kotak).
// Ketuk dua kali di area kosong: zoom 2× ke titik itu / kembali pas lebar.
import { renderPage, h } from './util.js';

const MIN = 1, MAX = 4;

/**
 * list: wadah halaman yang bisa di-scroll; pages: elemen .sg-page (punya _vp, _scale, _page)
 * opts.relayout(): posisikan ulang semua benda; opts.onGesture(): dipanggil saat dua jari mulai (batalkan seret/gambar)
 * opts.canDoubleTap(e): boleh zoom dengan ketuk dua kali?
 */
export function attachZoom(list, pages, opts = {}) {
  const baseW = pages[0] ? pages[0].clientWidth || pages[0]._baseW : 0;
  pages.forEach((pe) => { pe._baseW = pe.clientWidth; });
  const state = { zoom: 1, gesture: false };
  list.classList.add('zoomable');

  function apply(z, cx, cy) {
    z = Math.max(MIN, Math.min(MAX, z));
    if (Math.abs(z - state.zoom) < 0.001) return;
    const r = list.getBoundingClientRect();
    const px = cx - r.left, py = cy - r.top;
    // titik konten di bawah jari, dalam ukuran zoom lama
    const ox = list.scrollLeft + px, oy = list.scrollTop + py;
    const k = z / state.zoom;
    state.zoom = z;
    list.classList.toggle('zoomed', z > 1.001);
    for (const pe of pages) {
      const w = pe._baseW * z;
      pe.style.width = w + 'px';
      pe._scale = w / pe._vp.width;
    }
    opts.relayout?.();
    list.scrollLeft = ox * k - px;
    list.scrollTop = oy * k - py;
    scheduleSharpen();
  }

  // ---- dua jari (touch events agar gulir satu jari tetap bawaan) ----
  let g = null;
  const mid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  list.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      state.gesture = true;
      opts.onGesture?.();
      g = { d: dist(e.touches), z: state.zoom, m: mid(e.touches) };
      e.preventDefault();
    }
  }, { passive: false });
  list.addEventListener('touchmove', (e) => {
    if (!g || e.touches.length < 2) return;
    e.preventDefault();
    const m = mid(e.touches);
    apply(g.z * (dist(e.touches) / g.d), m.x, m.y);
    list.scrollLeft -= m.x - g.m.x;
    list.scrollTop -= m.y - g.m.y;
    g.m = m;
  }, { passive: false });
  const end = (e) => {
    if (g && e.touches.length < 2) { g = null; setTimeout(() => (state.gesture = false), 80); }
  };
  list.addEventListener('touchend', end);
  list.addEventListener('touchcancel', end);

  // ---- ketuk dua kali ----
  let lastTap = 0, lastXY = null;
  list.addEventListener('pointerup', (e) => {
    if (state.gesture || e.target.closest('.placed, .eo, button')) return;
    if (opts.canDoubleTap && !opts.canDoubleTap(e)) return;
    const now = performance.now();
    if (lastXY && now - lastTap < 320 && Math.hypot(e.clientX - lastXY[0], e.clientY - lastXY[1]) < 30) {
      apply(state.zoom > 1.4 ? 1 : 2, e.clientX, e.clientY);
      lastTap = 0; lastXY = null;
    } else { lastTap = now; lastXY = [e.clientX, e.clientY]; }
  });

  // ---- halaman dipertajam setelah zoom ----
  let timer = null, gen = 0;
  function scheduleSharpen() { clearTimeout(timer); timer = setTimeout(sharpen, 280); }
  async function sharpen() {
    const my = ++gen;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const lr = list.getBoundingClientRect();
    for (const pe of pages) {
      if (my !== gen) return;
      const r = pe.getBoundingClientRect();
      if (r.bottom < lr.top - lr.height || r.top > lr.bottom + lr.height) continue; // hanya yang dekat layar
      const cv = pe.querySelector('canvas.sg-canvas');
      if (!cv) continue;
      // batasi ukuran kanvas supaya memori HP aman
      const want = Math.min(pe._scale * dpr, 4096 / pe._vp.width, 5600 / pe._vp.height);
      if (!pe._page || (cv._s && Math.abs(cv._s - want) / want < 0.15)) continue;
      try {
        const n = await renderPage(pe._page, want);
        if (my !== gen) return;
        n.className = 'sg-canvas'; n.style.width = '100%'; n._s = want;
        cv.replaceWith(n);
      } catch { /* abaikan */ }
    }
  }

  return {
    get zoom() { return state.zoom; },
    get gesture() { return state.gesture; },
    reset: () => apply(1, 0, 0),
  };
}

// ---- Kaca pembesar saat menyeret benda kecil ----
let loupe;
export function showLoupe(pe, rect, clientX, clientY, img) {
  const S = 132, MAG = 2.2;
  if (!loupe) {
    loupe = document.createElement('canvas');
    loupe.className = 'loupe';
    loupe.width = loupe.height = S * 2;
    document.body.append(loupe);
  }
  loupe.style.left = Math.max(8, Math.min(innerWidth - S - 8, clientX - S / 2)) + 'px';
  loupe.style.top = Math.max(8, clientY - S - 70) + 'px';
  loupe.hidden = false;
  const x = loupe.getContext('2d');
  const cv = pe.querySelector('canvas.sg-canvas');
  const s = pe._scale;
  const k = cv.width / pe.clientWidth; // piksel kanvas per piksel layar
  // pusat = tengah benda (px layar di dalam halaman)
  const cx = (rect.x + rect.w / 2) * s, cy = (rect.y + rect.h / 2) * s;
  const half = S / MAG / 2;
  x.save();
  x.clearRect(0, 0, S * 2, S * 2);
  x.beginPath(); x.arc(S, S, S - 2, 0, Math.PI * 2); x.clip();
  x.fillStyle = '#fff'; x.fillRect(0, 0, S * 2, S * 2);
  x.drawImage(cv, (cx - half) * k, (cy - half) * k, half * 2 * k, half * 2 * k, 0, 0, S * 2, S * 2);
  const f = (S * 2) / (half * 2);
  const bx = (rect.x * s - (cx - half)) * f, by = (rect.y * s - (cy - half)) * f, bw = rect.w * s * f, bh = rect.h * s * f;
  if (img?.complete) { x.globalAlpha = 0.9; x.drawImage(img, bx, by, bw, bh); x.globalAlpha = 1; }
  x.strokeStyle = '#D6432A'; x.setLineDash([6, 5]); x.lineWidth = 2; x.strokeRect(bx, by, bw, bh);
  x.restore();
  x.beginPath(); x.arc(S, S, S - 2, 0, Math.PI * 2); x.strokeStyle = '#15171C'; x.lineWidth = 4; x.setLineDash([]); x.stroke();
}
export function hideLoupe() { if (loupe) loupe.hidden = true; }

// ---- Tombol geser halus ----
export function nudgePad(onMove) {
  const b = (label, dx, dy, aria) => h('button', { class: 'nudge-b', 'aria-label': aria, onclick: () => onMove(dx, dy) }, label);
  return h('div', { class: 'nudge' }, b('←', -1, 0, 'Geser kiri'), b('↑', 0, -1, 'Geser atas'), b('↓', 0, 1, 'Geser bawah'), b('→', 1, 0, 'Geser kanan'));
}

// ---- Penanda halaman mengambang "3 / 9" ----
export function pageIndicator(list, pages, onTap) {
  const pill = h('button', { class: 'pg-pill mono', 'aria-label': 'Halaman · ketuk untuk daftar halaman' });
  const host = list.parentNode;
  host.append(pill);
  let cur = -1, t = null;
  const place = () => { pill.style.top = list.offsetTop + list.clientHeight - 46 + 'px'; };
  const update = () => {
    const r = list.getBoundingClientRect(), mid = r.top + r.height * 0.4;
    let i = 0;
    for (let k = 0; k < pages.length; k++) { const pr = pages[k].getBoundingClientRect(); if (pr.top <= mid) i = k; else break; }
    place();
    if (i !== cur) { cur = i; pill.textContent = `${i + 1} / ${pages.length}`; list.dispatchEvent(new CustomEvent('pagechange', { detail: i })); }
    pill.classList.add('show'); clearTimeout(t); t = setTimeout(() => pill.classList.remove('show'), 1600);
  };
  list.addEventListener('scroll', update, { passive: true });
  pill.addEventListener('click', () => onTap?.());
  requestAnimationFrame(() => { place(); update(); });
  addEventListener('resize', place);
  return { get current() { return cur; } };
}
