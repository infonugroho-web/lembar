// Font pengganti dengan ukuran huruf identik:
// Calibri → Carlito, Cambria → Caladea, Arial/Helvetica → Liberation Sans, Times → Liberation Serif.
import { loadScript } from './util.js';

const L = (p) => new URL('../lib/' + p, import.meta.url).href;

export const FAMS = {
  carlito: { file: 'Carlito', label: 'Calibri', asc: 0.9521, desc: 0.2686 },
  caladea: { file: 'Caladea', label: 'Cambria', asc: 0.9, desc: 0.25 },
  sans: { file: 'LiberationSans', label: 'Arial', asc: 0.9053, desc: 0.2119 },
  serif: { file: 'LiberationSerif', label: 'Times', asc: 0.8911, desc: 0.2163 },
};
const style = (bold, italic) => (bold && italic ? 'BoldItalic' : bold ? 'Bold' : italic ? 'Italic' : 'Regular');

/** Cocokkan font PDF (nama, mis. "ABCDEF+Calibri-Bold") ke salah satu keluarga di atas */
export function matchFont(info = {}) {
  const n = (info.name || '').replace(/^[A-Z]{6}\+/, '');
  const fam = (info.family || '').toLowerCase();
  let key;
  if (/calibri|carlito/i.test(n)) key = 'carlito';
  else if (/cambria|caladea/i.test(n)) key = 'caladea';
  else if (/times|liberationserif|tinos|georgia|garamond|bookman|serif/i.test(n) && !/sans/i.test(n)) key = 'serif';
  else if (/arial|helvetica|liberationsans|arimo|verdana|tahoma|segoe/i.test(n)) key = 'sans';
  else if (info.serif || (fam.includes('serif') && !fam.includes('sans'))) key = 'serif';
  else key = 'carlito'; // dokumen kantor paling sering memakai Calibri
  return {
    key,
    bold: !!info.bold || /bold|black|heavy|semibold|demi/i.test(n),
    italic: !!info.italic || /italic|oblique/i.test(n),
  };
}

// Huruf di layar (pratinjau) memakai file yang sama
const faces = new Map();
export async function cssFamily(key, bold, italic) {
  const id = `LB-${FAMS[key].file}`;
  const k = `${id}-${bold}-${italic}`;
  if (!faces.has(k)) {
    const f = new FontFace(id, `url(${L(`fonts/${FAMS[key].file}-${style(bold, italic)}.ttf`)})`, { weight: bold ? '700' : '400', style: italic ? 'italic' : 'normal' });
    faces.set(k, f.load().then((ff) => { document.fonts.add(ff); return ff; }).catch(() => null));
  }
  await faces.get(k);
  return `"${id}"`;
}

// Tanamkan ke PDF (hanya huruf yang dipakai)
let fontkitP;
export async function embedFont(pdfDoc, key, bold, italic, cache) {
  const k = `${key}-${bold}-${italic}`;
  if (cache.has(k)) return cache.get(k);
  if (!fontkitP) fontkitP = loadScript(L('fontkit.umd.min.js')).then(() => window.fontkit);
  const fk = await fontkitP;
  if (!pdfDoc._lbFk) { pdfDoc.registerFontkit(fk); pdfDoc._lbFk = true; }
  const bytes = await fetch(L(`fonts/${FAMS[key].file}-${style(bold, italic)}.ttf`)).then((r) => r.arrayBuffer());
  const font = await pdfDoc.embedFont(bytes, { subset: true });
  cache.set(k, font);
  return font;
}

/** Bungkus teks menjadi baris selebar maxW (pt) memakai lebar huruf sebenarnya */
export function wrapText(text, font, size, maxW) {
  const out = [];
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (!line || font.widthOfTextAtSize(t, size) <= maxW + 0.5) line = t;
      else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}
