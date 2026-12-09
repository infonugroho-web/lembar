// Lembar — kerangka aplikasi, navigasi & daftar dokumen
import { h, $, $$, toast, busy, fmtBytes, fmtDate, shareOrDownload, pickFiles, baseName, openPdf, renderPage, safeName } from './util.js';
import { all, put, del, saveDoc, persist } from './db.js';
import { initScan, icon, scanCount } from './scan.js';
import { initMarks, openSigner, choose } from './sign.js';
import { initTools, pickLibrary } from './tools.js';
import { thumbFromPdf } from './pdfbuild.js';

export const VERSION = '0.1.0';

const views = {
  dokumen: $('#v-dokumen'), scan: $('#v-scan'), ttd: $('#v-ttd'), alat: $('#v-alat'),
};

function go(name) {
  for (const [k, v] of Object.entries(views)) v.hidden = k !== name;
  $$('.nav-b').forEach((b) => b.classList.toggle('on', b.dataset.v === name));
  document.body.dataset.view = name;
  window.scrollTo(0, 0);
  if (name === 'dokumen') renderLibrary();
}
$$('.nav-b').forEach((b) => b.addEventListener('click', () => go(b.dataset.v)));

// ---------- Dokumen ----------
let query = '';
async function renderLibrary() {
  const el = views.dokumen;
  const docs = (await all('docs')).sort((a, b) => b.created - a.created);
  const total = docs.reduce((a, d) => a + d.size, 0);
  el.innerHTML = '';
  el.append(h('header', { class: 'hero' },
    h('p', { class: 'eyebrow' }, 'Lembar · scan & ttd tanpa batas'),
    h('h1', { class: 'display xl' }, h('span', { class: 'big-num' }, String(docs.length).padStart(2, '0')), h('span', { class: 'hero-l' }, 'dokumen', h('br'), 'tersimpan')),
    h('p', { class: 'muted mono small' }, `${fmtBytes(total)} · hanya di HP ini`)));
  el.append(h('div', { class: 'quick' },
    h('button', { class: 'q q-scan', onclick: () => go('scan') }, icon('cam'), h('b', {}, 'Scan'), h('span', {}, 'kertas jadi PDF')),
    h('button', { class: 'q', onclick: importPdf }, icon('doc'), h('b', {}, 'Impor'), h('span', {}, 'PDF dari HP')),
    h('button', { class: 'q', onclick: signFlow }, icon('pen'), h('b', {}, 'Tanda tangani'), h('span', {}, 'PDF apa saja'))));
  if (!docs.length) {
    el.append(h('div', { class: 'empty frame' }, h('i'), h('i'), h('i'), h('i'),
      h('p', {}, 'Belum ada dokumen. Mulai dari ', h('b', {}, 'Scan'), ' atau impor PDF yang sudah ada.')));
    return;
  }
  if (docs.length > 6) {
    el.append(h('label', { class: 'search' }, h('input', { type: 'search', placeholder: 'Cari nama dokumen', value: query, oninput: (e) => { query = e.target.value; paint(); } })));
  }
  const list = h('div', { class: 'doc-list' });
  el.append(list);
  const paint = () => {
    list.innerHTML = '';
    const q = query.toLowerCase();
    docs.filter((d) => !q || d.name.toLowerCase().includes(q)).forEach((d, i) => list.append(
      h('button', { class: 'doc', style: `--d:${Math.min(i, 8) * 30}ms`, onclick: () => docActions(d) },
        h('span', { class: 'doc-th' }, d.thumb ? h('img', { src: d.thumb, alt: '', loading: 'lazy' }) : h('span', { class: 'ph' }, 'PDF')),
        h('span', { class: 'doc-meta' },
          h('b', { class: 'ell' }, d.name),
          h('span', { class: 'mono muted small' }, `${d.pages} hlm · ${fmtBytes(d.size)}`),
          h('span', { class: 'muted small' }, fmtDate(d.created))),
        h('span', { class: 'chev' }, '›'))));
  };
  paint();
}

async function docBytes(d) { return new Uint8Array(await d.blob.arrayBuffer()); }

function docActions(d) {
  choose(d.name, [
    ['Bagikan / simpan ke HP', () => shareOrDownload(d.blob, `${d.name}.pdf`)],
    ['Lihat', () => viewDoc(d)],
    ['Tanda tangani / paraf / cap', async () => openSigner({ name: d.name, bytes: await docBytes(d) }, () => renderLibrary())],
    ['Ganti nama', async () => {
      const n = prompt('Nama baru', d.name);
      if (n && n.trim()) { d.name = safeName(n); await put('docs', d); renderLibrary(); }
    }],
    ['Hapus', async () => { if (confirm(`Hapus "${d.name}"? Tidak bisa dibatalkan.`)) { await del('docs', d.id); toast('Dokumen dihapus'); renderLibrary(); } }],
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
    busy(`Mengimpor ${f.name}…`);
    const bytes = new Uint8Array(await f.arrayBuffer());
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
    if (f) openSigner({ name: baseName(f.name), bytes: new Uint8Array(await f.arrayBuffer()) }, () => renderLibrary());
  };
  if (!docs.length) return fromFile();
  choose('PDF yang ditandatangani', [
    ['Dari dokumen Lembar', async () => { const [d] = await pickLibrary(false); if (d) openSigner(d, () => renderLibrary()); }],
    ['Dari file di HP', fromFile],
  ]);
}

// ---------- Mulai ----------
initScan(views.scan, { onSaved: () => go('dokumen') });
initMarks(views.ttd);
initTools(views.alat, { refresh: () => {} });
go('dokumen');
persist();
$('#ver').textContent = 'v' + VERSION;

window.addEventListener('beforeunload', (e) => { if (scanCount()) { e.preventDefault(); e.returnValue = ''; } });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
