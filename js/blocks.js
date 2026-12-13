// Mengelompokkan teks PDF menjadi paragraf (blok) seperti "Edit teks" di Acrobat.
// Hasil: [{ x0, x1, top, bottom, base0, fs, lh, text, align, font: {name, family, bold, italic, serif}, color }]

export async function pageBlocks(page, vp, lib, canvas) {
  const tc = await page.getTextContent();
  const items = [];
  for (const it of tc.items) {
    if (!it.str) continue;
    const t = lib.Util.transform(vp.transform, it.transform);
    const fs = Math.hypot(t[2], t[3]);
    if (fs < 2) continue;
    // abaikan teks miring/berputar (stempel, tanda air)
    if (Math.abs(t[1]) > 0.01 * fs || Math.abs(t[2]) > 0.01 * fs) continue;
    items.push({ s: it.str, x: t[4], base: t[5], fs, w: it.width * vp.scale, fontName: it.fontName, style: tc.styles[it.fontName] || {} });
  }
  items.sort((a, b) => (Math.abs(a.base - b.base) > Math.min(a.fs, b.fs) * 0.35 ? a.base - b.base : a.x - b.x));

  // 1) Baris: potongan sebaris yang berdekatan. Jarak horizontal besar = kolom/sel tabel → baris terpisah
  const lines = [];
  for (const it of items) {
    const blank = !it.s.trim();
    const ln = lines.findLast?.((l) => Math.abs(l.base - it.base) < it.fs * 0.35) ?? null;
    if (blank) { if (ln && it.x - ln.x1 < it.fs * 0.6 && !ln.s.endsWith(' ')) ln.s += ' '; continue; } // spasi tidak memperlebar baris
    const gap = ln ? it.x - ln.x1 : Infinity;
    if (ln && gap < it.fs * 1.6 && gap > -it.fs * 0.5) {
      const space = gap > it.fs * 0.18 && !ln.s.endsWith(' ') && !it.s.startsWith(' ');
      ln.s += (space ? ' ' : '') + it.s;
      ln.x1 = Math.max(ln.x1, it.x + it.w);
      ln.fs = Math.max(ln.fs, it.fs);
      ln.parts.push(it);
    } else if (it.s.trim()) {
      lines.push({ s: it.s, x0: it.x, x1: it.x + it.w, base: it.base, fs: it.fs, parts: [it] });
    }
  }
  for (const l of lines) { l.s = l.s.replace(/\s+/g, ' ').trim(); l.top = l.base - l.fs * 0.92; l.bottom = l.base + l.fs * 0.25; }
  const used = lines.filter((l) => l.s);
  used.sort((a, b) => a.top - b.top || a.x0 - b.x0);

  // 2) Blok: baris berurutan dengan ukuran huruf mirip, jarak baris wajar, dan posisi horizontal bertumpuk
  const blocks = [];
  const LIST = /^\s*(\d{1,3}[.)]|[a-zA-Z][.)]|[-•–▪●])\s/;
  for (const l of used) {
    let best = null, bestGap = Infinity;
    // butir daftar (1. a. •) selalu jadi blok sendiri
    for (const b of LIST.test(l.s) ? [] : blocks) {
      if (Math.abs(l.fs - b.fs) > b.fs * 0.18) continue;
      const gap = l.top - b.bottom;
      if (gap < -l.fs * 0.3 || gap > l.fs * 0.95) continue;
      const overlap = Math.min(l.x1, b.x1) - Math.max(l.x0, b.x0);
      if (overlap < Math.min(l.x1 - l.x0, b.x1 - b.x0) * 0.25) continue;
      // ada garis (mis. batas sel tabel) di antara keduanya → bukan satu paragraf
      if (canvas && hasRule(canvas, vp, Math.max(l.x0, b.x0), Math.min(l.x1, b.x1), b.bottom - l.fs * 0.1, l.top + l.fs * 0.1)) continue;
      const leftOk = Math.abs(l.x0 - b.x0) < l.fs * 2.2;
      const centerOk = Math.abs((l.x0 + l.x1) / 2 - (b.x0 + b.x1) / 2) < l.fs * 1.2;
      if (!leftOk && !centerOk) continue;
      if (gap < bestGap) { bestGap = gap; best = b; }
    }
    if (best) {
      best.lines.push(l);
      best.x0 = Math.min(best.x0, l.x0); best.x1 = Math.max(best.x1, l.x1); best.bottom = l.bottom;
    } else blocks.push({ lines: [l], x0: l.x0, x1: l.x1, top: l.top, bottom: l.bottom, fs: l.fs });
  }

  const W = vp.width;
  const margin = Math.max(18, Math.min(...blocks.map((x) => x.x0), W * 0.2));
  for (const b of blocks) {
    const L = b.lines;
    // teks: sambung baris, potongan kata berakhiran "-" disatukan
    b.text = L.reduce((acc, l) => (!acc ? l.s : /\p{L}-$/u.test(acc) && /^\p{Ll}/u.test(l.s) ? acc.slice(0, -1) + l.s : acc + ' ' + l.s), '');
    b.base0 = L[0].base;
    b.lh = L.length > 1 ? Math.max(1, Math.min(2.4, (L.at(-1).base - L[0].base) / (L.length - 1) / b.fs)) : 1.2;
    // perataan
    const lefts = L.map((l) => l.x0), rights = L.map((l) => l.x1), mids = L.map((l) => (l.x0 + l.x1) / 2);
    const spread = (a) => Math.max(...a) - Math.min(...a);
    if (L.length > 1) {
      if (spread(lefts) > b.fs && spread(mids) < b.fs * 0.8) b.align = 'center';
      else if (spread(lefts) > b.fs && spread(rights) < b.fs * 0.5) b.align = 'right';
      else if (L.length > 2 && L.slice(0, -1).every((l) => b.x1 - l.x1 < b.fs * 0.6) && spread(lefts) < b.fs * 0.5) b.align = 'justify';
      else b.align = 'left';
    } else {
      const mid = (b.x0 + b.x1) / 2;
      b.align = Math.abs(mid - W / 2) < W * 0.04 && b.x0 > W * 0.15 ? 'center' : 'left';
    }
    // font: potongan terpanjang
    const main = L.flatMap((l) => l.parts).sort((a, c) => c.s.length - a.s.length)[0];
    let f = null;
    try { if (page.commonObjs.has(main.fontName)) f = page.commonObjs.get(main.fontName); } catch { /* belum dimuat */ }
    b.font = { name: f?.name || '', family: main.style.fontFamily || '', bold: !!f?.bold || !!f?.black, italic: !!f?.italic, serif: !!f?.isSerifFont };
    // ruang maksimal untuk teks yang diperpanjang: baris tunggal rata kiri di luar tabel boleh melebar sampai margin kanan
    const inCell = canvas && (hasRule(canvas, vp, b.x0, b.x1, b.top - b.fs * 0.6, b.top - b.fs * 0.05) || hasRule(canvas, vp, b.x0, b.x1, b.bottom + b.fs * 0.05, b.bottom + b.fs * 0.6));
    b.maxW = !inCell && L.length === 1 && b.align === 'left' ? Math.max(b.x1 - b.x0, W - margin - b.x0) : b.x1 - b.x0;
    b.color = canvas ? sampleInk(canvas, vp, b) : '#111318';
    b.bg = canvas ? sampleBg(canvas, vp, b) : '#ffffff';
    delete b.lines;
  }
  return blocks;
}

// Warna tinta: median piksel gelap di area blok pada halaman yang sudah dirender
function sampleInk(canvas, vp, b) {
  try {
    const k = canvas.width / vp.width;
    const x = Math.max(0, Math.floor(b.x0 * k)), y = Math.max(0, Math.floor(b.top * k));
    const w = Math.min(canvas.width - x, Math.ceil((b.x1 - b.x0) * k)), hh = Math.min(canvas.height - y, Math.ceil((b.bottom - b.top) * k));
    if (w < 2 || hh < 2) return '#111318';
    const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(x, y, w, hh).data;
    const px = [];
    for (let i = 0; i < d.length; i += 4 * 3) {
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (l < 150) px.push([d[i], d[i + 1], d[i + 2], l]);
    }
    if (px.length < 5) return '#111318';
    px.sort((a, c) => a[3] - c[3]);
    const m = px[Math.floor(px.length * 0.3)];
    // dekati hitam bila warnanya netral (tepi huruf membuat abu-abu)
    const sat = Math.max(m[0], m[1], m[2]) - Math.min(m[0], m[1], m[2]);
    if (sat < 28) return '#111318';
    return '#' + m.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');
  } catch { return '#111318'; }
}

// Warna latar di sekitar teks (untuk kotak penutup), mis. sel tabel berwarna
function sampleBg(canvas, vp, b) {
  try {
    const k = canvas.width / vp.width;
    const x = Math.max(0, Math.floor(b.x0 * k)), y = Math.max(0, Math.floor(b.top * k));
    const w = Math.min(canvas.width - x, Math.ceil((b.x1 - b.x0) * k)), hh = Math.min(canvas.height - y, Math.ceil((b.bottom - b.top) * k));
    if (w < 2 || hh < 2) return '#ffffff';
    const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(x, y, w, hh).data;
    const count = new Map();
    for (let i = 0; i < d.length; i += 4 * 5) {
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (l < 170) continue;
      const key = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
      count.set(key, (count.get(key) || 0) + 1);
    }
    let best = null, n = 0;
    for (const [kk, v] of count) if (v > n) { n = v; best = kk; }
    if (best == null) return '#ffffff';
    const r = ((best >> 10) & 31) * 8 + 4, g = ((best >> 5) & 31) * 8 + 4, bl = (best & 31) * 8 + 4;
    if (r > 240 && g > 240 && bl > 240) return '#ffffff';
    return '#' + [r, g, bl].map((v) => Math.min(255, v).toString(16).padStart(2, '0')).join('');
  } catch { return '#ffffff'; }
}

// Cari garis horizontal gelap di antara dua baris (batas tabel / garis bawah)
let rctx;
function hasRule(canvas, vp, x0, x1, y0, y1) {
  try {
    const k = canvas.width / vp.width;
    const X = Math.max(0, Math.floor(x0 * k)), W = Math.min(canvas.width - X, Math.ceil((x1 - x0) * k));
    const Y = Math.max(0, Math.floor(Math.min(y0, y1) * k)), H = Math.min(canvas.height - Y, Math.ceil(Math.abs(y1 - y0) * k) + 1);
    if (W < 4 || H < 1) return false;
    if (!rctx || rctx.canvas !== canvas) rctx = canvas.getContext('2d', { willReadFrequently: true });
    const d = rctx.getImageData(X, Y, W, H).data;
    for (let y = 0; y < H; y++) {
      let dark = 0, n = 0;
      for (let x = 0; x < W; x += 2) { const i = (y * W + x) * 4; n++; if (d[i] + d[i + 1] + d[i + 2] < 420) dark++; }
      if (dark / n > 0.6) return true;
    }
    return false;
  } catch { return false; }
}
