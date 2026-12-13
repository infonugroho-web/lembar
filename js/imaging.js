// Pengolahan gambar scan: deteksi tepi kertas, luruskan perspektif, filter dokumen

// ---------- Deteksi 4 sudut kertas ----------
// Beberapa cara memisahkan kertas dari latar dicoba, lalu dipilih yang paling meyakinkan:
//  A. kertas lebih terang dari latar (kertas putih di meja gelap)
//  B. kertas lebih gelap dari latar (map/sertifikat di lantai putih)
//  C. warna kertas (contoh dari tengah foto) beda dari warna pinggir foto (sertifikat hijau di keramik putih)
// Sudut diambil dari selubung cembung bentuk kertas, jadi tahan terhadap posisi miring.
export function detectCorners(src) {
  const W = src.width, H = src.height;
  const s = Math.min(1, 320 / Math.max(W, H));
  const w = Math.max(8, Math.round(W * s)), hh = Math.max(8, Math.round(H * s));
  const c = new OffscreenCanvasOr(w, hh);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.filter = 'blur(2px)';
  ctx.drawImage(src, 0, 0, w, hh);
  const d = ctx.getImageData(0, 0, w, hh).data;
  const N = w * hh;
  const g = new Uint8Array(N), sat = new Uint8Array(N);
  const hist = new Uint32Array(256), hs = new Uint32Array(256);
  for (let i = 0, j = 0; j < N; i += 4, j++) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    const v = Math.max(0, Math.min(255, (r * 0.299 + gg * 0.587 + b * 0.114) - (mx - mn) * 0.5));
    g[j] = v; hist[v | 0]++;
    sat[j] = mx - mn; hs[mx - mn]++;
  }
  const masks = [];
  // 1–2) kertas lebih terang / lebih gelap dari latar
  const th = otsu(hist, N);
  const mA = new Uint8Array(N), mB = new Uint8Array(N);
  for (let j = 0; j < N; j++) { mA[j] = g[j] > th ? 1 : 0; mB[j] = 1 - mA[j]; }
  masks.push(mA, mB);
  // 3) benda berwarna (sampul, map, sertifikat) di latar netral; bayangan & lantai putih tidak berwarna
  const ts = otsu(hs, N);
  if (ts >= 22) {
    const mS = new Uint8Array(N);
    for (let j = 0; j < N; j++) mS[j] = sat[j] > ts ? 1 : 0;
    masks.push(mS);
  }
  // 4) beda warna tengah vs pinggir foto
  const mC = colorMask(d, w, hh);
  if (mC) masks.push(mC);

  let best = null;
  for (const m of masks) {
    close(m, w, hh, 2);
    open(m, w, hh, 2); // putus "jembatan" tipis: nat keramik, ujung bayangan
    for (const r of quadsFromMask(m, w, hh)) if (!best || r.score > best.score) best = r;
  }
  if (typeof window !== 'undefined') window.__det = best && { score: +best.score.toFixed(2), fill: +best.fill.toFixed(2), frac: +best.frac.toFixed(2) };
  const fallback = inset(W, H, 0.04);
  fallback.found = false;
  // benda kecil (difoto dari jauh) harus lebih meyakinkan agar tidak salah tangkap gambar di dalam kertas
  if (!best || best.score < (best.frac < 0.16 ? 0.75 : 0.62)) return fallback;
  const pts = best.quad.map(([x, y]) => ({ x: Math.max(0, Math.min(W, (x + 0.5) / s)), y: Math.max(0, Math.min(H, (y + 0.5) / s)) }));
  if (quadArea(pts) / (W * H) < 0.04 || !convex(pts)) return fallback;
  pts.found = true;
  pts.area = quadArea(pts) / (W * H);
  pts.score = best.score;
  return pts;
}

// Klasifikasi warna: rata-rata tengah foto vs beberapa kelompok warna di pinggir foto
function colorMask(d, w, h) {
  const px = (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  const R = [], G = [], B = [];
  for (let y = Math.floor(h * 0.35); y < h * 0.65; y += 2) for (let x = Math.floor(w * 0.35); x < w * 0.65; x += 2) { const p = px(x, y); R.push(p[0]); G.push(p[1]); B.push(p[2]); }
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const cen = [med(R), med(G), med(B)];
  const border = [];
  const m = Math.max(2, Math.round(Math.min(w, h) * 0.04));
  for (let x = 0; x < w; x += 2) for (let k = 0; k < m; k += 2) { border.push(px(x, k), px(x, h - 1 - k)); }
  for (let y = 0; y < h; y += 2) for (let k = 0; k < m; k += 2) { border.push(px(k, y), px(w - 1 - k, y)); }
  let cs = [border[0], border[Math.floor(border.length / 2)], border[border.length - 1]].map((p) => p.slice());
  for (let it = 0; it < 6; it++) {
    const acc = cs.map(() => [0, 0, 0, 0]);
    for (const p of border) { let bi = 0, bd = 1e9; cs.forEach((c, k) => { const dd = dist3(p, c); if (dd < bd) { bd = dd; bi = k; } }); const a = acc[bi]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3]++; }
    cs = acc.map((a, k) => (a[3] ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]] : cs[k]));
  }
  cs = cs.filter((c) => dist3(c, cen) >= 16);
  if (!cs.length) return null;
  const out = new Uint8Array(w * h);
  for (let j = 0, i = 0; j < out.length; j++, i += 4) {
    const p = [d[i], d[i + 1], d[i + 2]];
    const dc = dist3(p, cen);
    let db = 1e9; for (const c of cs) db = Math.min(db, dist3(p, c));
    out[j] = dc < db ? 1 : 0;
  }
  return out;
}
function dist3(a, b) { return Math.hypot(a[0] - b[0], (a[1] - b[1]) * 1.2, a[2] - b[2]); }

// dilasi (val=true) / erosi (val=false) kotak (2r+1), dipisah baris lalu kolom agar cepat
function morph(src, dst, w, h, r, val) {
  const t = new Uint8Array(src.length), want = val ? 1 : 0;
  for (let y = 0; y < h; y++) { const o = y * w; for (let x = 0; x < w; x++) { let hit = 1 - want; for (let k = Math.max(0, x - r), e = Math.min(w - 1, x + r); k <= e; k++) if (src[o + k] === want) { hit = want; break; } t[o + x] = hit; } }
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) { let hit = 1 - want; for (let k = Math.max(0, y - r), e = Math.min(h - 1, y + r); k <= e; k++) if (t[k * w + x] === want) { hit = want; break; } dst[y * w + x] = hit; }
}
// Tutup lubang kecil (tulisan di atas kertas): dilasi lalu erosi
function close(m, w, h, r) { const t = new Uint8Array(m.length); morph(m, t, w, h, r, true); morph(t, m, w, h, r, false); }
// Buang tonjolan tipis: erosi lalu dilasi
function open(m, w, h, r) { const t = new Uint8Array(m.length); morph(m, t, w, h, r, false); morph(t, m, w, h, r, true); }

// Setiap komponen besar → selubung cembung → 4 sudut; nilai keyakinan 0..1
function quadsFromMask(m, w, h) {
  const lab = new Int32Array(w * h), stack = new Int32Array(w * h);
  const comps = [];
  let id = 0;
  for (let p = 0; p < m.length; p++) {
    if (!m[p] || lab[p]) continue;
    id++; let sp = 0, n = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, edge = 0;
    stack[sp++] = p; lab[p] = id;
    while (sp) {
      const q = stack[--sp]; n++;
      const x = q % w, y = (q / w) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge++;
      if (x > 0 && m[q - 1] && !lab[q - 1]) { lab[q - 1] = id; stack[sp++] = q - 1; }
      if (x < w - 1 && m[q + 1] && !lab[q + 1]) { lab[q + 1] = id; stack[sp++] = q + 1; }
      if (y > 0 && m[q - w] && !lab[q - w]) { lab[q - w] = id; stack[sp++] = q - w; }
      if (y < h - 1 && m[q + w] && !lab[q + w]) { lab[q + w] = id; stack[sp++] = q + w; }
    }
    if (n >= m.length * 0.03 && edge < (w + h) * 0.9) comps.push({ id, n, x0, x1, y0, y1 });
  }
  comps.sort((a, b) => b.n - a.n);
  const out = [];
  for (const cp of comps.slice(0, 4)) {
    const r = quadOf(lab, cp, w, h);
    if (r) out.push(r);
  }
  return out;
}

function quadOf(lab, cp, w, h) {
  const { id, x0, x1, y0, y1 } = cp;
  // isi lubang di dalam komponen (gambar/tulisan di sampul) agar luasnya adil
  const bw = x1 - x0 + 3, bh = y1 - y0 + 3, inn = (x, y) => { const X = x + x0 - 1, Y = y + y0 - 1; return X >= 0 && Y >= 0 && X < w && Y < h && lab[Y * w + X] === id; };
  const outside = new Uint8Array(bw * bh), st = [0];
  outside[0] = 1; let nOut = 0;
  while (st.length) {
    const q = st.pop(); nOut++;
    const x = q % bw, y = (q / bw) | 0;
    const nb = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
    for (const [a, b] of nb) { if (a < 0 || b < 0 || a >= bw || b >= bh) continue; const k = b * bw + a; if (!outside[k] && !inn(a, b)) { outside[k] = 1; st.push(k); } }
  }
  const area = bw * bh - nOut;
  const pts = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const q = y * w + x;
    if (lab[q] !== id) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || lab[q - 1] !== id || lab[q + 1] !== id || lab[q - w] !== id || lab[q + w] !== id) pts.push([x, y]);
  }
  const hull = convexHull(pts);
  if (hull.length < 4) return null;
  let a = 0, b = 0, md = -1;
  for (let i = 0; i < hull.length; i++) for (let j = i + 1; j < hull.length; j++) {
    const dd = (hull[i][0] - hull[j][0]) ** 2 + (hull[i][1] - hull[j][1]) ** 2;
    if (dd > md) { md = dd; a = i; b = j; }
  }
  const A = hull[a], B = hull[b];
  let c1 = null, c2 = null, d1 = 0, d2 = 0;
  for (const p of hull) {
    const cr = (B[0] - A[0]) * (p[1] - A[1]) - (B[1] - A[1]) * (p[0] - A[0]);
    if (cr > d1) { d1 = cr; c1 = p; }
    if (-cr > d2) { d2 = -cr; c2 = p; }
  }
  if (!c1 || !c2) return null;
  let quad = [A, c1, B, c2];
  const mx = quad.reduce((s, p) => s + p[0], 0) / 4, my = quad.reduce((s, p) => s + p[1], 0) / 4;
  quad.sort((p, q) => Math.atan2(p[1] - my, p[0] - mx) - Math.atan2(q[1] - my, q[0] - mx));
  let k0 = 0; quad.forEach((p, k) => { if (p[0] + p[1] < quad[k0][0] + quad[k0][1]) k0 = k; });
  quad = [...quad.slice(k0), ...quad.slice(0, k0)];
  const qa = quadArea(quad.map(([x, y]) => ({ x, y })));
  const frac = qa / (w * h);
  if (frac < 0.04 || frac > 0.985) return null;
  // kertas asli mengisi segi empatnya hampir penuh; kertas+bayangan tidak
  const fill = Math.min(1, area / qa), over = Math.max(0, area / qa - 1);
  // sudut harus mendekati siku (kertas difoto miring tetap < ±35°)
  let ang = 1;
  for (let i = 0; i < 4; i++) {
    const p = quad[(i + 3) % 4], q = quad[i], r2 = quad[(i + 1) % 4];
    const v1 = [p[0] - q[0], p[1] - q[1]], v2 = [r2[0] - q[0], r2[1] - q[1]];
    const cos = Math.abs(v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1);
    if (cos > 0.57) ang *= 0.6;
  }
  // utamakan yang dekat tengah foto & cukup besar
  const ccx = (x0 + x1) / 2 / w - 0.5, ccy = (y0 + y1) / 2 / h - 0.5;
  const cen = 1 - Math.min(0.25, Math.hypot(ccx, ccy) * 0.35);
  const size = frac < 0.1 ? 0.85 + frac * 1.5 : 1;
  const score = fill * (1 - over) * ang * cen * size * (frac > 0.93 ? 0.6 : 1);
  return { quad, score, fill, frac };
}

function convexHull(pts) {
  if (pts.length < 3) return pts;
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop();
  return lo.concat(up);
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
