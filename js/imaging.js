// Pengolahan gambar scan: deteksi tepi kertas, luruskan perspektif, filter dokumen

// ---------- Deteksi 4 sudut kertas ----------
// Kertas biasanya lebih terang dari latar. Ambil komponen terang terbesar (ambang Otsu),
// lalu sudutnya = titik ekstrem (x+y, x−y).
export function detectCorners(src) {
  const W = src.width, H = src.height;
  const s = Math.min(1, 360 / Math.max(W, H));
  const w = Math.max(8, Math.round(W * s)), hh = Math.max(8, Math.round(H * s));
  const c = new OffscreenCanvasOr(w, hh);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.filter = 'blur(2px)';
  ctx.drawImage(src, 0, 0, w, hh);
  const d = ctx.getImageData(0, 0, w, hh).data;
  const g = new Uint8Array(w * hh);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) {
    // Kertas: terang & tidak terlalu berwarna
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    const v = Math.max(0, Math.min(255, (r * 0.299 + gg * 0.587 + b * 0.114) - (mx - mn) * 0.5));
    g[j] = v; hist[v | 0]++;
  }
  const th = otsu(hist, g.length);
  const fallback = inset(W, H, 0.04);
  fallback.found = false;
  // Label komponen terang terbesar (flood fill iteratif)
  const lab = new Int32Array(w * hh);
  let best = 0, bestId = 0, id = 0;
  const stack = new Int32Array(w * hh);
  for (let p = 0; p < g.length; p++) {
    if (lab[p] || g[p] <= th) continue;
    id++; let sp = 0, n = 0; stack[sp++] = p; lab[p] = id;
    while (sp) {
      const q = stack[--sp]; n++;
      const x = q % w, y = (q / w) | 0;
      if (x > 0 && !lab[q - 1] && g[q - 1] > th) { lab[q - 1] = id; stack[sp++] = q - 1; }
      if (x < w - 1 && !lab[q + 1] && g[q + 1] > th) { lab[q + 1] = id; stack[sp++] = q + 1; }
      if (y > 0 && !lab[q - w] && g[q - w] > th) { lab[q - w] = id; stack[sp++] = q - w; }
      if (y < hh - 1 && !lab[q + w] && g[q + w] > th) { lab[q + w] = id; stack[sp++] = q + w; }
    }
    if (n > best) { best = n; bestId = id; }
  }
  const area = best / g.length;
  if (area < 0.15 || area > 0.97) return fallback;
  fallback.found = false;
  let tl, tr, br, bl, mTL = Infinity, mBR = -Infinity, mTR = -Infinity, mBL = Infinity;
  for (let p = 0; p < lab.length; p++) {
    if (lab[p] !== bestId) continue;
    const x = p % w, y = (p / w) | 0;
    const a = x + y, b = x - y;
    if (a < mTL) { mTL = a; tl = [x, y]; }
    if (a > mBR) { mBR = a; br = [x, y]; }
    if (b > mTR) { mTR = b; tr = [x, y]; }
    if (b < mBL) { mBL = b; bl = [x, y]; }
  }
  const pts = [tl, tr, br, bl].map(([x, y]) => ({ x: (x + 0.5) / s, y: (y + 0.5) / s }));
  // Tolak hasil yang terlalu gepeng atau bukan segi empat cembung
  if (quadArea(pts) / (W * H) < 0.12 || !convex(pts)) return fallback;
  pts.found = true;
  pts.area = quadArea(pts) / (W * H);
  return pts;
}

function OffscreenCanvasOr(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}

function otsu(hist, total) {
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, max = 0, th = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) ** 2;
    if (v > max) { max = v; th = t; }
  }
  return th;
}

export function inset(W, H, f) {
  return [{ x: W * f, y: H * f }, { x: W * (1 - f), y: H * f }, { x: W * (1 - f), y: H * (1 - f) }, { x: W * f, y: H * (1 - f) }];
}
export function fullQuad(W, H) { return inset(W, H, 0); }

function convex(p) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[i], b = p[(i + 1) % 4], c = p[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-6) return false;
    if (!sign) sign = Math.sign(z); else if (Math.sign(z) !== sign) return false;
  }
  return true;
}
export function quadArea(p) {
  let a = 0;
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; a += p[i].x * p[j].y - p[j].x * p[i].y; }
  return Math.abs(a) / 2;
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------- Homografi ----------
// Cari H yang memetakan (u,v) di persegi tujuan → (x,y) di foto
function homography(dst, srcPts) {
  // dst: [[u,v]x4], srcPts: [{x,y}x4] — selesaikan 8x8
  const A = [], B = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dst[i], { x, y } = srcPts[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); B.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); B.push(y);
  }
  const hv = solve(A, B);
  return [...hv, 1];
}
function solve(A, B) {
  const n = B.length;
  for (let i = 0; i < n; i++) A[i].push(B[i]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  return A.map((row, i) => row[n] / row[i]);
}

// Ukuran alami dokumen dari 4 sudut
export function quadSize(q) {
  const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  const h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  return { w, h };
}

// Luruskan: hasil kanvas ukuran outW × outH
export function warp(src, quad, outW, outH) {
  const sc = document.createElement('canvas');
  sc.width = src.width; sc.height = src.height;
  const sctx = sc.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(src, 0, 0);
  const S = sctx.getImageData(0, 0, sc.width, sc.height);
  const sd = S.data, SW = sc.width, SH = sc.height;
  const out = document.createElement('canvas');
  out.width = outW; out.height = outH;
  const octx = out.getContext('2d');
  const O = octx.createImageData(outW, outH);
  const od = O.data;
  const Hm = homography([[0, 0], [outW, 0], [outW, outH], [0, outH]], quad);
  const [a, b, c, d, e, f, g, hh] = Hm;
  let o = 0;
  for (let v = 0; v < outH; v++) {
    const vv = v + 0.5;
    for (let u = 0; u < outW; u++) {
      const uu = u + 0.5;
      const z = g * uu + hh * vv + 1;
      let x = (a * uu + b * vv + c) / z - 0.5, y = (d * uu + e * vv + f) / z - 0.5;
      if (x < 0) x = 0; else if (x > SW - 1.001) x = SW - 1.001;
      if (y < 0) y = 0; else if (y > SH - 1.001) y = SH - 1.001;
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
      const i00 = (y0 * SW + x0) * 4, i10 = i00 + 4, i01 = i00 + SW * 4, i11 = i01 + 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      od[o] = sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
      od[o + 1] = sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
      od[o + 2] = sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;
      od[o + 3] = 255;
      o += 4;
    }
  }
  octx.putImageData(O, 0, 0);
  return out;
}

// ---------- Filter ----------
export const FILTERS = [
  { id: 'dokumen', label: 'Dokumen' },
  { id: 'asli', label: 'Asli' },
  { id: 'abu', label: 'Abu-abu' },
  { id: 'hitam', label: 'Hitam-putih' },
];

// Estimasi latar (bayangan/cahaya tak rata) dengan blur besar dari versi kecil
function background(canvas) {
  const W = canvas.width, H = canvas.height;
  const k = Math.max(1, Math.round(Math.max(W, H) / 48));
  const sw = Math.max(4, Math.round(W / k)), sh = Math.max(4, Math.round(H / k));
  const small = document.createElement('canvas'); small.width = sw; small.height = sh;
  const sx = small.getContext('2d', { willReadFrequently: true });
  sx.drawImage(canvas, 0, 0, sw, sh);
  // "Closing": ambil nilai maksimum lokal agar tulisan gelap hilang dari estimasi latar
  const id = sx.getImageData(0, 0, sw, sh), d = id.data, cp = new Uint8ClampedArray(d);
  const R = 2;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    let m0 = 0, m1 = 0, m2 = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const xx = Math.min(sw - 1, Math.max(0, x + dx)), yy = Math.min(sh - 1, Math.max(0, y + dy));
      const i = (yy * sw + xx) * 4;
      if (cp[i] + cp[i + 1] + cp[i + 2] > m0 + m1 + m2) { m0 = cp[i]; m1 = cp[i + 1]; m2 = cp[i + 2]; }
    }
    const i = (y * sw + x) * 4; d[i] = m0; d[i + 1] = m1; d[i + 2] = m2;
  }
  sx.putImageData(id, 0, 0);
  const big = document.createElement('canvas'); big.width = W; big.height = H;
  const bx = big.getContext('2d', { willReadFrequently: true });
  bx.filter = `blur(${Math.max(2, k * 1.5)}px)`;
  bx.drawImage(small, 0, 0, W, H);
  return bx.getImageData(0, 0, W, H).data;
}

export function applyFilter(canvas, filter) {
  const out = document.createElement('canvas');
  out.width = canvas.width; out.height = canvas.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0);
  if (filter === 'asli') return out;
  const img = ctx.getImageData(0, 0, out.width, out.height), d = img.data;
  const bg = background(canvas);
  for (let i = 0; i < d.length; i += 4) {
    // Normalisasi terhadap latar → kertas jadi putih, bayangan hilang
    let r = Math.min(255, (d[i] / Math.max(40, bg[i])) * 255);
    let g = Math.min(255, (d[i + 1] / Math.max(40, bg[i + 1])) * 255);
    let b = Math.min(255, (d[i + 2] / Math.max(40, bg[i + 2])) * 255);
    if (filter === 'dokumen') {
      // Pertegas tinta, jaga warna (cap/tanda tangan biru tetap berwarna)
      r = curve(r); g = curve(g); b = curve(b);
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = 1.25;
      r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
    } else {
      let l = 0.299 * r + 0.587 * g + 0.114 * b;
      if (filter === 'abu') l = curve(l);
      else l = l < 165 ? Math.max(0, (l - 110) * 1.8) : 255; // hitam-putih dengan tepi halus
      r = g = b = l;
    }
    d[i] = r; d[i + 1] = g; d[i + 2] = b;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}
// Kurva kontras: putih dipertahankan bersih, tinta digelapkan
function curve(v) {
  if (v > 225) return 255;
  const t = v / 225;
  return 255 * Math.pow(t, 1.6) * 0.95;
}

export function rotateCanvas(src, deg) {
  const c = document.createElement('canvas');
  const sw = deg % 180 !== 0;
  c.width = sw ? src.height : src.width; c.height = sw ? src.width : src.height;
  const x = c.getContext('2d');
  x.translate(c.width / 2, c.height / 2); x.rotate((deg * Math.PI) / 180);
  x.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

export function scaleToMax(src, max) {
  const s = Math.min(1, max / Math.max(src.width, src.height));
  if (s === 1 && src instanceof HTMLCanvasElement) return src;
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

// ---------- Ekstraksi tanda tangan / stempel dari foto ----------
// mode 'tinta' (ttd/paraf): alpha dari kegelapan; 'cap': alpha dari saturasi + kegelapan, warna dijaga
export function extractMark(srcCanvas, mode = 'tinta', tint) {
  const W = srcCanvas.width, H = srcCanvas.height;
  const ctx0 = srcCanvas.getContext('2d', { willReadFrequently: true });
  const bg = background(srcCanvas);
  const img = ctx0.getImageData(0, 0, W, H), d = img.data;
  const out = new ImageData(W, H), o = out.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = Math.min(255, (d[i] / Math.max(40, bg[i])) * 255);
    const g = Math.min(255, (d[i + 1] / Math.max(40, bg[i + 1])) * 255);
    const b = Math.min(255, (d[i + 2] / Math.max(40, bg[i + 2])) * 255);
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    let a;
    if (mode === 'cap') a = Math.max((235 - l) * 1.6, (mx - mn - 25) * 2.4);
    else a = (225 - l) * 1.9;
    a = Math.max(0, Math.min(255, a));
    if (a < 18) a = 0;
    if (tint) { o[i] = tint[0]; o[i + 1] = tint[1]; o[i + 2] = tint[2]; }
    else {
      // perdalam warna tinta supaya tidak pucat
      const k = mode === 'cap' ? 0.8 : 0.6;
      o[i] = r * k; o[i + 1] = g * k; o[i + 2] = b * k;
    }
    o[i + 3] = a;
  }
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  c.getContext('2d').putImageData(out, 0, 0);
  return trim(c);
}

// Potong area transparan di sekeliling
export function trim(c, pad = 6) {
  const x = c.getContext('2d', { willReadFrequently: true });
  const { data } = x.getImageData(0, 0, c.width, c.height);
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let xx = 0; xx < c.width; xx++) {
    if (data[(y * c.width + xx) * 4 + 3] > 24) {
      if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(c.width - 1, x1 + pad); y1 = Math.min(c.height - 1, y1 + pad);
  const o = document.createElement('canvas');
  o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  return o;
}
