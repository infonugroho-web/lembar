// Tombol/gestur "kembali" Android: tutup lembar yang terbuka, keluar mode pilih, atau kembali ke tab Dokumen
// sebelum keluar dari aplikasi.
const stack = []; // { back(), el? }
let ignore = 0;

export function pushEntry(e) {
  stack.push(e);
  history.pushState({ lembar: stack.length }, '');
}
export function popEntry(e) {
  const i = stack.lastIndexOf(e);
  if (i < 0) return;
  if (i === stack.length - 1) { stack.pop(); ignore++; history.back(); }
  else stack.splice(i, 1);
}

window.addEventListener('popstate', () => {
  if (ignore > 0) { ignore--; return; }
  const e = stack.pop();
  e?.back();
});

// ---- Lembar/jendela yang muncul di atas layar dilacak otomatis ----
const OVERLAY = '.sheet-bg, .sheet.full, .camera';
const tracked = new Map();

function closeOverlay(el) {
  if (el.classList.contains('camera')) return el.querySelector('.cam-top .icon-btn')?.click();
  if (el.classList.contains('sheet-bg')) {
    el.click(); // pemicu "batal" bawaan (klik di luar lembar)
    setTimeout(() => { if (el.isConnected && topOverlay() === el) el.remove(); }, 60);
    return;
  }
  const x = el.querySelector('.ed-head .icon-btn');
  if (x) x.click(); else el.remove();
}
function topOverlay() {
  const all = [...document.querySelectorAll(OVERLAY)];
  return all[all.length - 1];
}

function track(el) {
  if (tracked.has(el)) return;
  const entry = {
    el,
    back() {
      // tetap di tumpukan sampai benar-benar tertutup (mis. ada konfirmasi "Tutup tanpa menyimpan?")
      stack.push(entry); history.pushState({ lembar: stack.length }, '');
      closeOverlay(el);
    },
  };
  tracked.set(el, entry);
  pushEntry(entry);
}
function untrack(el) {
  const e = tracked.get(el);
  if (!e) return;
  tracked.delete(el);
  popEntry(e);
}

new MutationObserver((muts) => {
  for (const m of muts) {
    m.addedNodes.forEach((n) => { if (n.nodeType === 1 && n.matches(OVERLAY)) track(n); });
    m.removedNodes.forEach((n) => { if (n.nodeType === 1 && tracked.has(n)) untrack(n); });
  }
}).observe(document.body, { childList: true });
