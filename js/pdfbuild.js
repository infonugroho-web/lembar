// Membuat PDF dari halaman scan — semua halaman ukurannya seragam (A4/Letter)
import { PAPER, resolvePaper, canvasToBlob, blobToBytes, openPdf, renderPage } from './util.js';

const MM = 72 / 25.4;

/**
 * pages: [{ canvas }] (sudah diluruskan & difilter)
 * opts: { paper: 'A4'|'Letter', margin: mm, fit: 'pas'|'penuh', quality }
 */
export async function imagesToPdf(pages, opts = {}, onProgress) {
  const { PDFDocument } = window.PDFLib;
  const basePaper = opts.paper ? resolvePaper(opts.paper) : PAPER.A4;
  const margin = (opts.margin ?? 0) * MM;
  const pdf = await PDFDocument.create();
  pdf.setProducer('Lembar'); pdf.setCreator('Lembar');
  for (let i = 0; i < pages.length; i++) {
    const cv = pages[i].canvas;
    const paper = pages[i].paper || basePaper;
    // Halaman lanskap otomatis bila gambarnya melebar, ukuran kertas tetap sama
    const land = cv.width > cv.height * 1.08;
    const PW = land ? paper.h : paper.w, PH = land ? paper.w : paper.h;
    const blob = await canvasToBlob(cv, 'image/jpeg', opts.quality ?? 0.82);
    const img = await pdf.embedJpg(await blobToBytes(blob));
    const page = pdf.addPage([PW, PH]);
    const aw = PW - margin * 2, ah = PH - margin * 2;
    const ir = cv.width / cv.height, ar = aw / ah;
    let w, hgt;
    // Jika rasio hampir sama dengan kertas → isi penuh (dokumen hasil scan pas satu halaman)
    if (opts.fit === 'penuh' || Math.abs(ir / ar - 1) < 0.09) { w = aw; hgt = ah; }
    else if (ir > ar) { w = aw; hgt = aw / ir; }
    else { hgt = ah; w = ah * ir; }
    page.drawImage(img, { x: (PW - w) / 2, y: (PH - hgt) / 2, width: w, height: hgt });
    onProgress?.((i + 1) / pages.length);
  }
  return pdf.save();
}

export async function thumbFromCanvas(cv, max = 240) {
  const s = max / Math.max(cv.width, cv.height);
  const t = document.createElement('canvas');
  t.width = Math.round(cv.width * s); t.height = Math.round(cv.height * s);
  t.getContext('2d').drawImage(cv, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.7);
}

export async function thumbFromPdf(bytes) {
  try {
    const doc = await openPdf(bytes);
    const p = await doc.getPage(1);
    const vp = p.getViewport({ scale: 1 });
    const c = await renderPage(p, 240 / Math.max(vp.width, vp.height));
    const pages = doc.numPages;
    doc.destroy();
    return { thumb: c.toDataURL('image/jpeg', 0.7), pages };
  } catch (e) { return { thumb: null, pages: 0, locked: e?.name === 'PasswordException' }; }
}
