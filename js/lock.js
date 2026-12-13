// PDF terkunci: buka batasan / sandi (bila sandi diketahui) & beri proteksi. Mesin: qpdf (WebAssembly).
import { loadScript, ask, toast, busy, openPdf } from './util.js';

const L = (p) => new URL('../lib/' + p, import.meta.url).href;
let factory;
async function qpdf(args, input) {
  if (!factory) {
    const old = window.Module;
    await loadScript(L('qpdf.js'));
    factory = window.Module;
    window.Module = old;
  }
  let err = '';
  const q = await factory({ locateFile: () => L('qpdf.wasm'), print: () => {}, printErr: (t) => (err += t + '\n'), noInitialRun: true });
  q.FS.writeFile('/in.pdf', input);
  let code;
  const realErr = console.error, realLog = console.log;
  console.error = (t) => (err += t + '\n');
  try { code = q.callMain(args.map((a) => (a === 'IN' ? '/in.pdf' : a === 'OUT' ? '/out.pdf' : a))); }
  catch (e) { code = e?.status ?? 1; }
  finally { console.error = realErr; console.log = realLog; }
  let out = null;
  try { out = q.FS.readFile('/out.pdf'); } catch {}
  // kode 3 = berhasil dengan peringatan
  return { ok: (code === 0 || code === 3) && !!out, out, err };
}

// Status kunci sebuah PDF
export async function lockState(bytes) {
  try {
    const doc = await openPdf(bytes);
    doc.destroy();
  } catch (e) {
    if (e?.name === 'PasswordException') return 'sandi';
    return 'rusak';
  }
  try {
    const d = await window.PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return d.isEncrypted ? 'batasan' : 'bebas';
  } catch { return 'bebas'; }
}

/** Buka kunci. Mengembalikan bytes tanpa enkripsi, atau null bila dibatalkan/gagal. */
export async function unlock(bytes, name = 'PDF', { quiet } = {}) {
  const st = await lockState(bytes);
  if (st === 'bebas') { if (!quiet) toast('PDF ini tidak terkunci'); return bytes; }
  if (st === 'rusak') { toast('File PDF rusak atau bukan PDF', 'err'); return null; }
  if (st === 'batasan') {
    busy('Membuka batasan…');
    const r = await qpdf(['--decrypt', 'IN', 'OUT'], bytes);
    busy(false);
    if (r.ok) return r.out;
    // batasan dengan sandi pemilik yang wajib → minta sandi
  }
  for (let i = 0; i < 3; i++) {
    const pw = await ask({ title: `${name} dikunci sandi`, label: i ? 'Sandi salah, coba lagi' : 'Masukkan sandi untuk membuka', type: 'password', ok: 'Buka',
      note: 'Sandi hanya dipakai di HP ini untuk membuka file, tidak disimpan.' });
    if (pw == null) return null;
    busy('Membuka kunci…');
    const r = await qpdf([`--password=${pw}`, '--decrypt', 'IN', 'OUT'], bytes);
    busy(false);
    if (r.ok) return r.out;
  }
  toast('Sandi salah 3 kali', 'err');
  return null;
}

/** Beri sandi. opts: { allowPrint } */
export async function protect(bytes, pw, { allowPrint = true } = {}) {
  const owner = crypto.getRandomValues(new Uint32Array(4)).join('-');
  const args = ['--encrypt', pw, owner, '256'];
  if (!allowPrint) args.push('--print=none');
  args.push('--', 'IN', 'OUT');
  busy('Mengunci PDF…');
  const r = await qpdf(args, bytes);
  busy(false);
  if (!r.ok) throw new Error(r.err || 'gagal mengunci');
  return r.out;
}

/** Muat dengan pdf-lib; bila terenkripsi, buka dulu (tanpa/dengan sandi). */
export async function loadEditable(bytes, name) {
  const { PDFDocument } = window.PDFLib;
  let d = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (!d.isEncrypted) return d;
  const open = await unlock(bytes, name, { quiet: true });
  if (!open) throw new Error('PDF terkunci');
  return PDFDocument.load(open);
}

/** Perbaiki PDF rusak: qpdf membangun ulang struktur (tabel xref, stream) */
export async function repair(bytes) {
  // 1) qpdf: bangun ulang struktur
  const r = await qpdf(['IN', 'OUT'], bytes);
  if (r.ok) return r.out;
  // 2) pdf-lib membaca objek satu per satu (tidak bergantung tabel xref yang rusak)
  try {
    const d = await window.PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false });
    if (d.getPageCount() > 0) return await d.save();
  } catch { /* lanjut */ }
  // 3) pdf.js (sangat toleran) → halaman dijadikan gambar
  try {
    const { openPdf, renderPage, canvasToBlob, blobToBytes } = await import('./util.js');
    const src = await openPdf(bytes);
    const out = await window.PDFLib.PDFDocument.create();
    for (let i = 1; i <= src.numPages; i++) {
      const p = await src.getPage(i); const vp = p.getViewport({ scale: 1 });
      const c = await renderPage(p, 2);
      const img = await out.embedJpg(await blobToBytes(await canvasToBlob(c, 'image/jpeg', 0.85)));
      out.addPage([vp.width, vp.height]).drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
    }
    src.destroy();
    if (out.getPageCount()) return await out.save();
  } catch { /* gagal total */ }
  return null;
}
