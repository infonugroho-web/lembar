// Lembar — kerangka aplikasi, navigasi & daftar dokumen
import { ANDROID, shareFiles, downloadBlob } from './util.js';
import { h, $, $$, toast, busy, fmtBytes, fmtDate, shareOrDownload, pickFiles, baseName, openPdf, renderPage, safeName, ask, confirmBox } from './util.js';
import { all, put, del, saveDoc, persist } from './db.js';
import { initScan, icon, scanCount, addImages } from './scan.js';
import { initMarks, openSigner, choose } from './sign.js';
import { openable } from './tools.js';
import { initTools, pickLibrary, word2pdf, xls2pdf, pdf2word, kompres, editPdf, aturHalaman, nomorHalaman, tandaAir, pdf2jpg, proteksi } from './tools.js';
import { thumbFromPdf } from './pdfbuild.js';
import { pushEntry, popEntry } from './nav.js';
import { loadEditable } from './lock.js';

export const VERSION = '0.3.0';

const views = {
  dokumen: $('#v-dokumen'), scan: $('#v-scan'), ttd: $('#v-ttd'), alat: $('#v-alat'),
};

let viewEntry = null;
function go(name, fromBack) {
  // Tab selain Dokumen tercatat di riwayat → gestur kembali membawa ke Dokumen dulu
  if (!fromBack) {
    if (name !== 'dokumen' && !viewEntry) { viewEntry = { back: () => { viewEntry = null; go('dokumen', true); } }; pushEntry(viewEntry); }
    else if (name === 'dokumen' && viewEntry) { const e = viewEntry; viewEntry = null; popEntry(e); }
  }
  if (name !== 'dokumen') exitSelect(true);
  for (const [k, v] of Object.entries(views)) v.hidden = k !== name;
  $$('.nav-b').forEach((b) => b.classList.toggle('on', b.dataset.v === name));
  document.body.dataset.view = name;
  window.scrollTo(0, 0);
  if (name === 'dokumen') renderLibrary();
}
$$('.nav-b').forEach((b) => b.addEventListener('click', () => go(b.dataset.v)));

// ---------- Dokumen ----------
let query = '';
let selected = null;   // Set id dokumen saat mode pilih
let selEntry = null;
function enterSelect(id) {
  selected = new Set([id]);
  selEntry = { back: () => { selEntry = null; exitSelect(true); } };
  pushEntry(selEntry);
  renderLibrary();
}
function exitSelect(fromBack) {
  if (!selected) return;
  selected = null;
  if (!fromBack && selEntry) { const e = selEntry; selEntry = null; popEntry(e); }
  selEntry = null;
  $('.sel-bar')?.remove();
  if (!views.dokumen.hidden) renderLibrary();
}
const SORTS = [
  ['baru', 'Terbaru', (a, b) => b.created - a.created],
  ['lama', 'Terlama', (a, b) => a.created - b.created],
  ['besar', 'Terbesar', (a, b) => b.size - a.size],
  ['kecil', 'Terkecil', (a, b) => a.size - b.size],
  ['nama', 'Nama A–Z', (a, b) => a.name.localeCompare(b.name, 'id', { numeric: true, sensitivity: 'base' })],
];
let sortBy = (() => { try { return localStorage.getItem('lembar-sort') || 'baru'; } catch { return 'baru'; } })();

async function renderLibrary() {
  const el = views.dokumen;
  const docs = await all('docs');
  const total = docs.reduce((a, d) => a + d.size, 0);
  el.innerHTML = '';
  el.append(h('header', { class: 'hero' },
    h('p', { class: 'eyebrow' }, 'Lembar · scan & ttd tanpa batas'),
    h('h1', { class: 'display xl' }, h('span', { class: 'big-num' }, String(docs.length).padStart(2, '0')), h('span', { class: 'hero-l' }, 'dokumen', h('br'), 'tersimpan')),
    h('p', { class: 'muted mono small' }, `${fmtBytes(total)} · hanya di HP ini`)));
  const impor = h('button', { class: 'btn ghost sm impor', onclick: importPdf }, icon('dl'), 'Impor PDF');
  if (!docs.length) {
    el.append(h('div', { class: 'empty frame' }, h('i'), h('i'), h('i'), h('i'),
      h('p', {}, 'Belum ada dokumen. Ketuk ', h('b', {}, 'Scan'), ' di bawah, atau impor PDF yang sudah ada di HP.'), impor));
    return;
  }
  const search = h('input', { type: 'search', placeholder: 'Cari dokumen…', value: query, enterkeyhint: 'search',
    oninput: (e) => { query = e.target.value; paint(); } });
  const count = h('span', { class: 'mono muted small' });
  const sortRow = h('div', { class: 'chips sort-chips', role: 'radiogroup', 'aria-label': 'Urutkan' }, ...SORTS.map(([id, label]) =>
    h('button', { class: 'chip sm' + (sortBy === id ? ' on' : ''), role: 'radio', 'aria-checked': sortBy === id, onclick: () => {
      sortBy = id; try { localStorage.setItem('lembar-sort', id); } catch {}
      $$('.chip', sortRow).forEach((c, k) => { const on = SORTS[k][0] === id; c.classList.toggle('on', on); c.setAttribute('aria-checked', on); });
      paint();
    } }, label)));
  const selInfo = h('b', { class: 'sel-n' });
  const selAll = h('button', { class: 'btn text' });
  el.append(selected
    ? h('div', { class: 'lib-tools sel-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Batal pilih', onclick: () => exitSelect() }, icon('x')), selInfo, selAll)
    : h('div', { class: 'lib-tools' },
      h('label', { class: 'search' }, h('span', { class: 'search-ic', 'aria-hidden': 'true' }, icon('search')), search),
      impor),
    h('div', { class: 'lib-sort' }, sortRow, count));
  if (!selected) el.append(h('p', { class: 'lib-tip muted small' }, 'Tekan lama dokumen untuk memilih beberapa sekaligus.'));
  const list = h('div', { class: 'doc-list' + (selected ? ' selecting' : '') });
  el.append(list);
  let words = [];
  const paint = () => {
    list.innerHTML = '';
    // Semua kata kunci harus ada di nama (urutan bebas, tanpa beda huruf besar/kecil)
    words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = docs.filter((d) => { const n = d.name.toLowerCase(); return words.every((w) => n.includes(w)); })
      .sort(SORTS.find((s) => s[0] === sortBy)[2]);
    count.textContent = words.length ? `${shown.length} dari ${docs.length}` : '';
    if (!shown.length) list.append(h('p', { class: 'empty-q muted' }, `Tidak ada dokumen dengan kata "${query.trim()}".`));
    shown.forEach((d, i) => list.append(docRow(d, i, shown)));
    syncSel(shown);
  };
  const syncSel = (shown) => {
    if (!selected) return;
    const n = selected.size;
    selInfo.textContent = `${n} dipilih`;
    const allOn = shown.length && shown.every((d) => selected.has(d.id));
    selAll.textContent = allOn ? 'Batal semua' : 'Pilih semua';
    selAll.onclick = () => { shown.forEach((d) => (allOn ? selected.delete(d.id) : selected.add(d.id))); paint(); };
    // urutan sesuai tampilan (dipakai juga untuk urutan Gabung)
    selBar([...docs].sort(SORTS.find((s) => s[0] === sortBy)[2]).filter((d) => selected.has(d.id)));
  };
  const docRow = (d, i, shown) => {
    const on = selected?.has(d.id);
    const row = h('button', { class: 'doc' + (on ? ' on' : ''), style: `--d:${Math.min(i, 8) * 30}ms`, 'aria-pressed': selected ? String(!!on) : null },
        selected ? h('span', { class: 'doc-check', 'aria-hidden': 'true' }, on ? '✓' : '') : null,
        h('span', { class: 'doc-th' }, d.thumb ? h('img', { src: d.thumb, alt: '', loading: 'lazy' }) : h('span', { class: 'ph' }, 'PDF')),
        h('span', { class: 'doc-meta' },
          h('b', { class: 'ell' }, mark(d.name, words)),
          h('span', { class: 'mono muted small' }, `${d.pages} hlm · ${fmtBytes(d.size)}`),
          h('span', { class: 'muted small' }, fmtDate(d.created))),
        selected ? null : h('span', { class: 'chev' }, '›'));
    // Tekan lama → mode pilih; ketuk → buka menu (atau centang saat mode pilih)
    let timer = null, startXY = null, longed = false;
    row.addEventListener('pointerdown', (e) => {
      longed = false; startXY = [e.clientX, e.clientY];
      if (selected) return;
      timer = setTimeout(() => { longed = true; navigator.vibrate?.(25); enterSelect(d.id); }, 480);
    });
    const cancel = () => { clearTimeout(timer); timer = null; };
    row.addEventListener('pointermove', (e) => { if (startXY && Math.hypot(e.clientX - startXY[0], e.clientY - startXY[1]) > 10) cancel(); });
    row.addEventListener('pointerup', cancel); row.addEventListener('pointercancel', cancel); row.addEventListener('pointerleave', cancel);
    row.addEventListener('contextmenu', (e) => e.preventDefault());
    row.addEventListener('click', () => {
      if (longed) return;
      if (!selected) return docActions(d);
      selected.has(d.id) ? selected.delete(d.id) : selected.add(d.id);
      if (!selected.size) return exitSelect();
      row.classList.toggle('on', selected.has(d.id));
      row.querySelector('.doc-check').textContent = selected.has(d.id) ? '✓' : '';
      syncSel(shown);
    });
    return row;
  };
  paint();
}

// Bilah aksi untuk dokumen terpilih
function selBar(chosen) {
  let bar = $('.sel-bar');
  if (!bar) { bar = h('div', { class: 'sel-bar' }); document.body.append(bar); }
  bar.innerHTML = '';
  const total = chosen.reduce((a, d) => a + d.size, 0);
  bar.append(
    h('span', { class: 'mono small sel-size' }, fmtBytes(total)),
    h('button', { class: 'sb', disabled: !chosen.length, onclick: () => shareMany(chosen) }, icon('share'), 'Bagikan'),
    h('button', { class: 'sb', disabled: chosen.length < 2, onclick: () => mergeMany(chosen) }, icon('merge'), 'Gabung'),
    h('button', { class: 'sb danger', disabled: !chosen.length, onclick: () => deleteMany(chosen) }, icon('trash'), 'Hapus'));
}

async function deleteMany(chosen) {
  const n = chosen.length;
  if (!(await confirmBox(`Hapus ${n} dokumen (${fmtBytes(chosen.reduce((a, d) => a + d.size, 0))})? Tidak bisa dibatalkan.`, `Hapus ${n}`, true))) return;
  for (const d of chosen) await del('docs', d.id);
  toast(`${n} dokumen dihapus`);
  exitSelect();
}

async function shareMany(chosen) {
  busy('Menyiapkan file…');
  try { await shareFiles(chosen.map((d) => ({ blob: d.blob, name: `${d.name}.pdf` }))); }
  finally { busy(false); }
}

async function mergeMany(chosen) {
  try {
    busy('Menggabungkan…', 0);
    const out = await window.PDFLib.PDFDocument.create();
    for (let i = 0; i < chosen.length; i++) {
      const src = await loadEditable(await docBytes(chosen[i]), chosen[i].name);
      (await out.copyPages(src, src.getPageIndices())).forEach((p) => out.addPage(p));
      busy('Menggabungkan…', (i + 1) / chosen.length);
    }
    const bytes = await out.save();
    const { thumb, pages } = await thumbFromPdf(bytes);
    const doc = await saveDoc({ name: safeName(`${chosen[0].name} (gabungan ${chosen.length})`), bytes, pages, thumb });
    busy(false);
    toast(`Digabung: ${doc.name}.pdf · ${pages} hlm`);
    exitSelect();
  } catch (e) { console.error(e); busy(false); toast('Gagal menggabung: ' + e.message, 'err'); }
}

// Sorot kata kunci di nama dokumen
function mark(name, words) {
  if (!words.length) return name;
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = name.split(new RegExp(`(${esc.join('|')})`, 'gi'));
  const f = document.createDocumentFragment();
  parts.forEach((p, i) => f.append(i % 2 ? h('mark', {}, p) : p));
  return f;
}

async function docBytes(d) { return new Uint8Array(await d.blob.arrayBuffer()); }
async function srcOf(d) { return { name: d.name, bytes: await docBytes(d), type: 'application/pdf' }; }

function docActions(d) {
  choose(d.name, [
    [ANDROID ? 'Bagikan' : 'Bagikan / simpan ke HP', () => shareOrDownload(d.blob, `${d.name}.pdf`)],
    ...(ANDROID ? [['Simpan ke folder Download', () => downloadBlob(d.blob, `${d.name}.pdf`)]] : []),
    ['Lihat', () => viewDoc(d)],
    ['Tanda tangani / paraf / cap', async () => openSigner({ name: d.name, bytes: await docBytes(d) }, () => renderLibrary())],
    ['Edit (teks, tanggal, tutup, coret)', async () => editPdf(await srcOf(d))],
    ['Lainnya…', () => choose(d.name, [
      ['Atur & putar halaman', async () => aturHalaman(await srcOf(d))],
      ['Nomor halaman', async () => nomorHalaman(await srcOf(d))],
      ['Tanda air', async () => tandaAir(await srcOf(d))],
      ['Kompres', async () => kompres(await srcOf(d))],
      ['Jadikan Word', async () => pdf2word(await srcOf(d))],
      ['Jadikan JPG', async () => pdf2jpg(await srcOf(d))],
      ['Kunci dengan sandi', async () => proteksi(await srcOf(d))],
    ])],
    ['Ganti nama', async () => {
      const n = await ask({ title: 'Ganti nama', label: 'Nama dokumen', value: d.name, ok: 'Simpan' });
      if (n && n.trim()) { d.name = safeName(n); await put('docs', d); renderLibrary(); }
    }],
    ['Hapus', async () => { if (await confirmBox(`Hapus "${d.name}"? Tidak bisa dibatalkan.`, 'Hapus', true)) { await del('docs', d.id); toast('Dokumen dihapus'); renderLibrary(); } }],
  ]);
}

async function viewDoc(d) {
  busy('Membuka…');
  const pdf = await openPdf(await docBytes(d));
  const body = h('div', { class: 'viewer' });
  const sh = h('div', { class: 'sheet full' },
    h('header', { class: 'ed-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Tutup', onclick: () => { sh.remove(); pdf.destroy(); } }, icon('x')),
      h('b', { class: 'ell' }, d.name),
      h('button', { class: 'icon-btn', 'aria-label': 'Bagikan', onclick: () => shareOrDownload(d.blob, `${d.name}.pdf`) }, icon('share'))),
    body);
  document.body.append(sh);
  const w = Math.min(window.innerWidth - 24, 820);
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    const c = await renderPage(p, (w / vp.width) * Math.min(2, devicePixelRatio || 1));
    c.style.width = '100%';
    body.append(h('div', { class: 'sg-page' }, c, h('span', { class: 'sg-num mono' }, `${i}/${pdf.numPages}`)));
    if (i === 1) busy(false);
  }
  busy(false);
}

async function importPdf() {
  const fs = await pickFiles({ accept: 'application/pdf', multiple: true });
  for (const f of fs) {
    let bytes = await openable(new Uint8Array(await f.arrayBuffer()), baseName(f.name));
    if (!bytes) continue;
    busy(`Mengimpor ${f.name}…`);
    const { thumb, pages } = await thumbFromPdf(bytes);
    if (!pages) { toast(`${f.name} tidak bisa dibuka`, 'err'); continue; }
    await saveDoc({ name: safeName(baseName(f.name)), bytes, pages, thumb });
  }
  busy(false);
  if (fs.length) { toast(`${fs.length} PDF diimpor`); renderLibrary(); }
}

async function signFlow() {
  const docs = await all('docs');
  const fromFile = async () => {
    const [f] = await pickFiles({ accept: 'application/pdf' });
    if (!f) return;
    const bytes = await openable(new Uint8Array(await f.arrayBuffer()), baseName(f.name));
    if (bytes) openSigner({ name: baseName(f.name), bytes }, () => renderLibrary());
  };
  if (!docs.length) return fromFile();
  choose('PDF yang ditandatangani', [
    ['Dari dokumen Lembar', async () => { const [d] = await pickLibrary(false); if (d) openSigner(d, () => renderLibrary()); }],
    ['Dari file di HP', fromFile],
  ]);
}

// ---------- File dari aplikasi lain (Bagikan ke Lembar / Buka dengan) ----------
async function receiveFiles(files) {
  if (!files.length) return;
  const pdfs = files.filter((f) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
  const imgs = files.filter((f) => f.type.startsWith('image/'));
  const word = files.find((f) => /\.docx$/i.test(f.name) || /wordprocessingml/.test(f.type));
  const xls = files.find((f) => /\.(xlsx|xls|csv|ods)$/i.test(f.name) || /spreadsheet|ms-excel|csv/.test(f.type));
  if (imgs.length) { go('scan'); await addImages(imgs); toast(`${imgs.length} foto masuk ke sesi scan`); }
  if (word) {
    choose(word.name, [['Ubah jadi PDF', async () => word2pdf({ name: baseName(word.name), bytes: new Uint8Array(await word.arrayBuffer()), type: word.type || 'docx', file: word })]]);
  }
  if (xls) {
    choose(xls.name, [['Ubah jadi PDF', async () => xls2pdf({ name: baseName(xls.name), bytes: new Uint8Array(await xls.arrayBuffer()), type: xls.type, file: xls })]]);
  }
  let last;
  for (const f of pdfs) {
    const bytes = await openable(new Uint8Array(await f.arrayBuffer()), baseName(f.name));
    if (!bytes) continue;
    busy(`Membuka ${f.name}…`);
    const { thumb, pages } = await thumbFromPdf(bytes);
    if (!pages) { toast(`${f.name} tidak bisa dibuka (mungkin terkunci sandi)`, 'err'); continue; }
    last = await saveDoc({ name: safeName(baseName(f.name)), bytes, pages, thumb });
  }
  busy(false);
  if (last) {
    go('dokumen');
    const d = last, b = async () => ({ name: d.name, bytes: await docBytes(d), type: 'application/pdf' });
    choose(`${d.name} · ${d.pages} hlm`, [
      ['Tanda tangani / paraf / cap', async () => openSigner({ name: d.name, bytes: await docBytes(d) }, () => renderLibrary())],
      ['Edit (teks, tanggal, tutup, coret)', async () => editPdf(await b())],
      ['Lihat', () => viewDoc(d)],
      ['Kompres', async () => kompres(await b())],
      ['Jadikan Word', async () => pdf2word(await b())],
      ['Bagikan', () => shareOrDownload(d.blob, `${d.name}.pdf`)],
    ]);
  }
}

async function takeShared() {
  if (!new URLSearchParams(location.search).has('shared')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const c = await caches.open('lembar-share');
    const keys = await c.keys();
    const files = [];
    for (const k of keys) {
      const r = await c.match(k);
      const blob = await r.blob();
      files.push(new File([blob], decodeURIComponent(r.headers.get('x-name') || 'dokumen'), { type: blob.type }));
      await c.delete(k);
    }
    if (!files.length) return toast('File yang dibagikan tidak terbaca, coba lagi', 'err');
    await receiveFiles(files);
  } catch (e) { console.error(e); toast('Gagal menerima file', 'err'); }
}

// Versi APK: file dari "Buka dengan" / "Bagikan" Android
let taking = false;
window.lembarIncoming = async () => {
  if (!ANDROID || taking) return;
  taking = true;
  try {
    const p = JSON.parse(window.LembarAndroid.pending());
    if (!p.files?.length) return;
    busy('Menerima file…');
    const files = [];
    for (let i = 0; i < p.files.length; i++) {
      const r = await fetch(`/__incoming/${p.gen}/${i}`);
      if (!r.ok) continue;
      files.push(new File([await r.blob()], p.files[i].name, { type: p.files[i].type }));
    }
    window.LembarAndroid.clearPending();
    busy(false);
    if (!files.length) return toast('File tidak bisa dibaca', 'err');
    await receiveFiles(files);
  } catch (e) { console.error(e); busy(false); toast('Gagal menerima file', 'err'); }
  finally { taking = false; }
};

// "Buka dengan" (didukung di Chrome desktop & versi APK)
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (p) => {
    if (!p.files?.length) return;
    receiveFiles(await Promise.all(p.files.map((h) => h.getFile())));
  });
}

// ---------- Mulai ----------
initScan(views.scan, { onSaved: () => go('dokumen') });
initMarks(views.ttd);
initTools(views.alat, { refresh: () => { if (!views.dokumen.hidden) renderLibrary(); } });
go('dokumen');
persist();
takeShared();
$('#ver').textContent = 'v' + VERSION + (ANDROID ? ' · APK' : '');
if (ANDROID) window.lembarIncoming();

window.addEventListener('beforeunload', (e) => { if (scanCount()) { e.preventDefault(); e.returnValue = ''; } });

if (!ANDROID && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
