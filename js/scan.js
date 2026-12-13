// Layar Scan: foto → deteksi tepi → luruskan → filter → PDF ukuran seragam
import { h, $, pickFiles, fileToImage, toast, busy, stamp, PAPER, PAPER_CHOICES, resolvePaper, setCustomPaper, getCustomPaper, nextFrame, safeName, ask, confirmBox } from './util.js';
import { detectCorners, fullQuad, quadSize, warp, applyFilter, rotateCanvas, scaleToMax, FILTERS } from './imaging.js';
import { imagesToPdf, thumbFromCanvas } from './pdfbuild.js';
import { saveDoc, setting } from './db.js';
import { openCamera, cameraSupported } from './camera.js';

const MAX_SRC = 2600;     // sisi terpanjang foto asli yang diolah
const OUT_LONG = 2200;    // sisi terpanjang hasil (±190 dpi di A4)

const S = { pages: [], paper: 'Auto', filter: 'dokumen', name: '' };
let root, onSaved;

export async function initScan(el, opts) {
  root = el; onSaved = opts.onSaved;
  S.paper = (await setting('paper2')) || 'Auto';
  setCustomPaper(await setting('customPaper'));
  S.filter = (await setting('filter')) || 'dokumen';
  render();
}

export function scanCount() { return S.pages.length; }

// Dipakai juga saat foto dibagikan dari aplikasi lain
export async function addImages(files) { await addFrom(false, files); }

async function addSource(img) {
  const src = toCanvas(scaleToMax(img, MAX_SRC));
  const quad = detectCorners(src);
  const pg = { src, quad, rot: 0, filter: S.filter };
  await process(pg);
  S.pages.push(pg);
  return pg;
}
function toCanvas(c) {
  if (c instanceof HTMLCanvasElement) return c;
  const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; t.getContext('2d').drawImage(c, 0, 0); return t;
}

async function startCamera() {
  if (cameraSupported()) {
    const ok = await openCamera({
      count: S.pages.length,
      lastThumb: S.pages.at(-1)?.thumb,
      onShot: async (img) => { const pg = await addSource(img); return pg.thumb; },
    });
    if (ok !== false) { render(); return; }
  }
  addFrom(true); // cadangan: kamera bawaan HP
}

async function addFrom(capture, given) {
  const files = given || await pickFiles({ accept: 'image/*', multiple: !capture, capture: capture ? 'environment' : undefined });
  if (!files.length) return;
  for (let i = 0; i < files.length; i++) {
    busy(`Mengolah halaman ${S.pages.length + 1}…`, files.length > 1 ? i / files.length : null);
    await nextFrame();
    try { await addSource(await fileToImage(files[i])); }
    catch (e) { console.error(e); toast('Ada foto yang gagal dibaca', 'err'); }
  }
  busy(false);
  render();
  if (capture) $('.scan-next')?.classList.add('pulse');
}

async function process(pg) {
  const { w, h: hh } = quadSize(pg.quad);
  const land = w > hh * 1.02;
  const long = Math.max(w, hh), short = Math.min(w, hh);
  // Ukuran kertas: tebak dari rasio (Otomatis) atau ikut pilihan
  const paper = resolvePaper(S.paper, long / short);
  const pr = paper.h / paper.w;
  let ratio = long / short;
  // Bila mendekati rasio kertas, kunci ke rasio kertas persis → ukuran seragam
  if (Math.abs(ratio / pr - 1) < 0.12) ratio = pr;
  const W = land ? OUT_LONG : Math.round(OUT_LONG / ratio);
  const H = land ? Math.round(OUT_LONG / ratio) : OUT_LONG;
  let c = warp(pg.src, pg.quad, W, H);
  if (pg.rot) c = rotateCanvas(c, pg.rot);
  pg.paper = paper;
  pg.flat = c;
  pg.out = applyFilter(c, pg.filter);
  pg.thumb = await thumbFromCanvas(pg.out, 360);
}

async function refilter(pg) {
  pg.out = applyFilter(pg.flat, pg.filter);
  pg.thumb = await thumbFromCanvas(pg.out, 360);
}

function paperName(k) {
  if (k === 'Auto') return 'Otomatis';
  if (k === 'Custom') { const c = getCustomPaper(); return `Custom ${c.w}×${c.h}`; }
  return k;
}

function render() {
  root.innerHTML = '';
  const n = S.pages.length;
  if (!n) {
    root.append(
      h('section', { class: 'scan-empty' },
        h('div', { class: 'frame big' }, h('i'), h('i'), h('i'), h('i'),
          h('div', { class: 'frame-inner' },
            h('p', { class: 'eyebrow' }, 'Scan tanpa batas'),
            h('h2', { class: 'display' }, 'Arahkan kamera ke kertas.'),
            h('p', { class: 'muted' }, 'Kamera menjepret sendiri begitu kertas terdeteksi dan HP diam. Tiap halaman diluruskan, dibersihkan, lalu dipasang di kertas yang sama ukurannya. Tanpa watermark, tanpa batas halaman.'))),
        h('div', { class: 'cta-col' },
          h('button', { class: 'btn primary xl', onclick: startCamera }, icon('cam'), 'Mulai scan'),
          h('button', { class: 'btn ghost xl', onclick: () => addFrom(false) }, icon('img'), 'Pilih dari galeri')),
        paperPicker()));
    return;
  }
  const grid = h('div', { class: 'pages' });
  S.pages.forEach((pg, i) => {
    grid.append(h('figure', { class: 'page-card', onclick: () => openEditor(i) },
      h('img', { src: pg.thumb, alt: `Halaman ${i + 1}` }),
      pg.quad.found === false ? h('span', { class: 'edge-warn' }, 'Atur tepi') : null,
      h('figcaption', {}, h('b', { class: 'num' }, String(i + 1).padStart(2, '0')), h('span', {}, `${pg.paper?.label || ''} · ${labelFilter(pg.filter)}`))));
  });
  grid.append(h('button', { class: 'page-add scan-next', onclick: startCamera }, icon('plus'), h('span', {}, 'Halaman berikutnya')));
  root.append(
    h('header', { class: 'sec-head' },
      h('div', {}, h('p', { class: 'eyebrow' }, 'Sesi scan'),
        h('h2', { class: 'display' }, h('span', { class: 'big-num' }, n), h('span', { class: 'unit' }, 'halaman'))),
      h('button', { class: 'btn text', onclick: () => addFrom(false) }, icon('img'), 'Galeri')),
    grid,
    h('div', { class: 'scan-foot' },
      paperPicker(),
      h('label', { class: 'field' }, h('span', {}, 'Nama file'),
        h('input', { id: 'scan-name', value: S.name || `Scan ${stamp()}`, oninput: (e) => (S.name = e.target.value) })),
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost', onclick: discard }, 'Buang'),
        h('button', { class: 'btn primary grow', onclick: save }, icon('check'), 'Simpan PDF'))));
}

function paperPicker() {
  const sub = (k) => (k === 'Auto' ? 'ikut kertas' : k === 'Custom' ? 'mm' : PAPER[k].mm);
  return h('div', { class: 'paper-pick' },
    h('span', { class: 'paper-lbl' }, 'Ukuran kertas'),
    h('div', { class: 'chips paper-chips', role: 'radiogroup', 'aria-label': 'Ukuran kertas' },
      ...PAPER_CHOICES.map((k) => h('button', {
        class: 'pchip' + (S.paper === k ? ' on' : ''), role: 'radio', 'aria-checked': S.paper === k,
        onclick: async () => {
          if (k === 'Custom') {
            const c = getCustomPaper();
            const v = await ask({ title: 'Ukuran custom (milimeter)', ok: 'Pakai', fields: [
              { label: 'Lebar (mm)', value: c.w, type: 'number', inputmode: 'decimal' },
              { label: 'Tinggi (mm)', value: c.h, type: 'number', inputmode: 'decimal' }],
              note: 'Contoh: F4 = 215 × 330, kuitansi = 210 × 99' });
            if (!v) return;
            const w = +v[0], hh = +v[1];
            if (!(w >= 50 && w <= 1200 && hh >= 50 && hh <= 1200)) return toast('Ukuran 50–1200 mm', 'err');
            setCustomPaper({ w, h: hh }); setting('customPaper', { w, h: hh });
          } else if (S.paper === k) return;
          S.paper = k; setting('paper2', k);
          if (S.pages.length) { busy('Menyesuaikan ukuran kertas…'); await nextFrame(); for (const p of S.pages) await process(p); busy(false); }
          render();
        },
      }, h('b', {}, paperName(k).replace(/^Custom .*/, 'Custom')), h('small', {}, k === 'Custom' && S.paper === 'Custom' ? paperName(k).slice(7) : sub(k))))));
}

function labelFilter(id) { return FILTERS.find((f) => f.id === id)?.label || id; }

async function discard() {
  if (!(await confirmBox(`Buang ${S.pages.length} halaman yang belum disimpan?`, 'Buang', true))) return;
  S.pages = []; S.name = ''; render();
}

async function save() {
  const name = safeName(S.name || `Scan ${stamp()}`);
  try {
    busy('Menyusun PDF…', 0);
    const bytes = await imagesToPdf(S.pages.map((p) => ({ canvas: p.out, paper: p.paper })), { margin: 0 }, (p) => busy('Menyusun PDF…', p));
    const doc = await saveDoc({ name, bytes, pages: S.pages.length, thumb: S.pages[0].thumb });
    busy(false);
    S.pages = []; S.name = '';
    render();
    toast(`Tersimpan: ${name}.pdf`);
    onSaved?.(doc);
  } catch (e) { console.error(e); busy(false); toast('Gagal menyimpan PDF', 'err'); }
}

// ---------- Editor halaman ----------
function openEditor(idx) {
  const pg = S.pages[idx];
  let quad = pg.quad.map((p) => ({ ...p }));
  let mode = pg.quad.found === false ? 'potong' : 'hasil'; // tepi tidak terdeteksi → langsung atur sudut
  const modal = h('div', { class: 'sheet full editor' });
  const stage = h('div', { class: 'ed-stage' });
  const bar = h('div', { class: 'ed-bar' });
  const close = () => modal.remove();

  async function apply() {
    const changed = JSON.stringify(quad) !== JSON.stringify(pg.quad);
    if (changed) { pg.quad = quad.map((p) => ({ ...p })); busy('Meluruskan…'); await nextFrame(); await process(pg); busy(false); }
  }

  function drawHasil() {
    stage.innerHTML = '';
    const img = h('img', { class: 'ed-result', src: pg.out.toDataURL('image/jpeg', 0.8), alt: 'Hasil' });
    stage.append(img);
    bar.innerHTML = '';
    bar.append(
      h('div', { class: 'chips' }, ...FILTERS.map((f) => h('button', {
        class: 'chip' + (pg.filter === f.id ? ' on' : ''),
        onclick: async () => { pg.filter = f.id; S.filter = f.id; setting('filter', f.id); busy('Menerapkan filter…'); await nextFrame(); await refilter(pg); busy(false); drawHasil(); },
      }, f.label))),
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost sm', onclick: () => { mode = 'potong'; draw(); } }, icon('crop'), 'Potong'),
        h('button', { class: 'btn ghost sm', onclick: async () => { pg.rot = (pg.rot + 90) % 360; busy('Memutar…'); await nextFrame(); await process(pg); busy(false); drawHasil(); } }, icon('rot'), 'Putar'),
        h('button', { class: 'btn ghost sm', disabled: idx === 0, onclick: () => { move(-1); } }, '←'),
        h('button', { class: 'btn ghost sm', disabled: idx === S.pages.length - 1, onclick: () => { move(1); } }, '→'),
        h('button', { class: 'btn danger sm', onclick: async () => { if (await confirmBox('Hapus halaman ini?', 'Hapus', true)) { S.pages.splice(idx, 1); close(); render(); } } }, icon('trash'))));
  }

  function move(d) {
    const j = idx + d;
    [S.pages[idx], S.pages[j]] = [S.pages[j], S.pages[idx]];
    close(); render(); openEditor(j);
  }

  function drawPotong() {
    stage.innerHTML = '';
    const src = pg.src;
    const cv = h('canvas', { class: 'ed-canvas' });
    const wrap = h('div', { class: 'crop-wrap' }, cv);
    stage.append(wrap);
    const ro = () => {
      const r = stage.getBoundingClientRect();
      const s = Math.min((r.width - 32) / src.width, (r.height - 32) / src.height);
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      cv.width = Math.round(src.width * s * dpr); cv.height = Math.round(src.height * s * dpr);
      cv.style.width = Math.round(src.width * s) + 'px'; cv.style.height = Math.round(src.height * s) + 'px';
      cv.dataset.s = s; cv.dataset.d = dpr;
      paint();
    };
    const ctx = cv.getContext('2d');
    function paint() {
      const s = +cv.dataset.s * +cv.dataset.d;
      ctx.drawImage(src, 0, 0, cv.width, cv.height);
      ctx.save();
      ctx.fillStyle = 'rgba(14,16,20,.55)';
      ctx.beginPath(); ctx.rect(0, 0, cv.width, cv.height);
      ctx.moveTo(quad[0].x * s, quad[0].y * s);
      for (let i = 3; i >= 1; i--) ctx.lineTo(quad[i].x * s, quad[i].y * s);
      ctx.closePath(); ctx.fill('evenodd');
      ctx.strokeStyle = '#E8452C'; ctx.lineWidth = 2 * +cv.dataset.d;
      ctx.beginPath(); quad.forEach((p, i) => (i ? ctx.lineTo(p.x * s, p.y * s) : ctx.moveTo(p.x * s, p.y * s))); ctx.closePath(); ctx.stroke();
      for (const p of quad) {
        const d = +cv.dataset.d;
        ctx.beginPath(); ctx.arc(p.x * s, p.y * s, 13 * d, 0, 7); ctx.fillStyle = 'rgba(232,69,44,.25)'; ctx.fill();
        ctx.beginPath(); ctx.arc(p.x * s, p.y * s, 6 * d, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
    let drag = -1;
    cv.addEventListener('pointerdown', (e) => {
      const s = +cv.dataset.s, r = cv.getBoundingClientRect();
      const x = (e.clientX - r.left) / s, y = (e.clientY - r.top) / s;
      let best = 1e9;
      quad.forEach((p, i) => { const d = Math.hypot(p.x - x, p.y - y); if (d < best) { best = d; drag = i; } });
      if (best * s > 48) drag = -1; else cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      if (drag < 0) return;
      const s = +cv.dataset.s, r = cv.getBoundingClientRect();
      quad[drag] = { x: Math.max(0, Math.min(src.width, (e.clientX - r.left) / s)), y: Math.max(0, Math.min(src.height, (e.clientY - r.top) / s)) };
      paint();
    });
    cv.addEventListener('pointerup', () => (drag = -1));
    requestAnimationFrame(ro);
    bar.innerHTML = '';
    bar.append(h('div', { class: 'row' },
      h('button', { class: 'btn ghost sm', onclick: () => { quad = detectCorners(src); paint(); } }, 'Deteksi otomatis'),
      h('button', { class: 'btn ghost sm', onclick: () => { quad = fullQuad(src.width, src.height); paint(); } }, 'Seluruh foto'),
      h('button', { class: 'btn primary sm grow', onclick: async () => { await apply(); mode = 'hasil'; draw(); } }, 'Terapkan')));
  }

  function draw() { mode === 'hasil' ? drawHasil() : drawPotong(); }

  modal.append(
    h('header', { class: 'ed-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Tutup', onclick: () => { close(); render(); } }, icon('x')),
      h('b', {}, `Halaman ${idx + 1} dari ${S.pages.length}`),
      h('button', { class: 'btn text', onclick: async () => { if (mode === 'potong') await apply(); close(); render(); } }, 'Selesai')),
    stage, bar);
  document.body.append(modal);
  draw();
}

// ---------- Ikon garis sederhana ----------
export function icon(name) {
  const P = {
    cam: 'M4 8h3l2-3h6l2 3h3v11H4z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    img: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15.5 9.5a1.5 1.5 0 1 0 0-.01',
    plus: 'M12 5v14 M5 12h14',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    crop: 'M7 3v14h14 M3 7h14v14',
    rot: 'M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7',
    trash: 'M5 7h14 M10 7V4h4v3 M7 7l1 13h8l1-13',
    x: 'M6 6l12 12 M18 6L6 18',
    pen: 'M4 20l4-1 11-11-3-3L5 16z M14 6l3 3',
    doc: 'M6 3h8l4 4v14H6z M14 3v4h4',
    tools: 'M4 7h10 M18 7h2 M4 17h4 M12 17h8 M16 5v4 M10 15v4',
    share: 'M12 15V4 M8 8l4-4 4 4 M5 12v8h14v-8',
    dl: 'M12 4v11 M8 11l4 4 4-4 M5 20h14',
    home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
    stamp: 'M9 4h6v6l2 3H7l2-3z M5 16h14v4H5z',
    edit: 'M4 20h4L19 9l-4-4L4 16z',
    merge: 'M6 4v6l6 4 6-4V4 M12 14v6',
    split: 'M12 4v6 M12 10l-6 4v6 M12 10l6 4v6',
    zip: 'M6 3h8l4 4v14H6z M10 7h2 M10 10h2 M10 13h2 M10 16h2v2h-2z',
    word: 'M6 3h8l4 4v14H6z M8.5 11l1.5 6 2-5 2 5 1.5-6',
    xls: 'M6 3h8l4 4v14H6z M9 11l6 7 M15 11l-6 7',
    search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z M15.5 15.5L20 20',
    num: 'M5 4h6v6H5z M13 4h6v6h-6z M5 14h6v6H5z M13 14h6v6h-6z',
    lock: 'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
    unlock: 'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
    fix: 'M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z',
    ppt: 'M6 3h8l4 4v14H6z M10 17v-6h2.5a2 2 0 0 1 0 4H10',
    txt: 'M6 3h8l4 4v14H6z M9 11h6 M12 11v7',
    ocr: 'M4 8V4h4 M16 4h4v4 M20 16v4h-4 M8 20H4v-4 M8 10h8 M8 14h5',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'ic'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', P[name] || ''); svg.append(p);
  return svg;
}
