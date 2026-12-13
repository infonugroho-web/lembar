// Tombol/gestur "kembali" Android: tutup lembar yang terbuka, keluar mode pilih, atau kembali ke tab Dokumen
// sebelum keluar dari aplikasi.
const stack = []; // { back(), el? }
// history.back() berjalan asinkron; pushState yang menyusul harus menunggu, kalau tidak riwayat jadi kacau
let pendingBack = 0, queued = 0;

function hPush() {
  if (pendingBack > 0) { queued++; return; }
  history.pushState({ lembar: stack.length }, '');
}
function hBack() {
  if (queued > 0) { queued--; return; } // batalkan push yang belum sempat dilakukan
  pendingBack++;
  history.back();
}
function flush() {
  while (pendingBack === 0 && queued > 0) { queued--; history.pushState({ lembar: stack.length }, ''); }
}

export function pushEntry(e) {
  stack.push(e);
  hPush();
}
export function popEntry(e) {
  const i = stack.lastIndexOf(e);
  if (i < 0) return;
  if (i === stack.length - 1) { stack.pop(); hBack(); }
  else { stack.splice(i, 1); hBack(); }
}

window.addEventListener('popstate', () => {
  if (pendingBack > 0) { pendingBack--; flush(); return; }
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
      stack.push(entry); hPush();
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
