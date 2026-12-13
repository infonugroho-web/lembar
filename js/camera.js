// Kamera scan dengan jepret otomatis: deteksi tepi kertas langsung di layar,
// foto diambil sendiri saat kertas terdeteksi & HP diam.
import { h, toast, sleep } from './util.js';
import { detectCorners } from './imaging.js';
import { icon } from './scan.js';

const STABLE_MS = 900;      // berapa lama harus diam sebelum jepret
const TICK_MS = 140;        // jeda deteksi
const MOVE_TOL = 0.025;     // toleransi gerak (proporsi diagonal)

export function cameraSupported() {
  return !!navigator.mediaDevices?.getUserMedia;
}

/**
 * Membuka kamera. onShot(canvas) dipanggil untuk setiap foto (boleh async).
 * Resolves saat ditutup. Mengembalikan false bila kamera tidak bisa dibuka.
 */
export async function openCamera({ onShot, count = 0, lastThumb }) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
    });
  } catch (e) {
    console.warn(e);
    toast(e.name === 'NotAllowedError' ? 'Izin kamera ditolak. Pakai kamera bawaan HP.' : 'Kamera tidak bisa dibuka. Pakai kamera bawaan HP.', 'err');
    return false;
  }
  const track = stream.getVideoTracks()[0];
  let auto = localStorage.getItem('lembar-auto') !== '0';
  let torch = false, busyShot = false, closed = false;
  let n = count;

  const video = h('video', { class: 'cam-video', autoplay: true, playsinline: true, muted: true });
  video.srcObject = stream;
  const overlay = h('canvas', { class: 'cam-overlay' });
  const hint = h('p', { class: 'cam-hint' }, 'Arahkan ke kertas');
  const ring = h('span', { class: 'cam-ring' });
  const thumb = h('button', { class: 'cam-thumb', 'aria-label': 'Selesai' }, lastThumb ? h('img', { src: lastThumb, alt: '' }) : null, h('b', { class: 'cam-count mono' }, String(n)));
  const autoBtn = h('button', { class: 'cam-pill' + (auto ? ' on' : ''), onclick: () => { auto = !auto; localStorage.setItem('lembar-auto', auto ? '1' : '0'); autoBtn.classList.toggle('on', auto); autoBtn.textContent = auto ? 'Otomatis' : 'Manual'; reset(); } }, auto ? 'Otomatis' : 'Manual');
  const caps = track.getCapabilities?.() || {};
  const torchBtn = caps.torch ? h('button', { class: 'cam-pill', onclick: async () => {
    torch = !torch;
    try { await track.applyConstraints({ advanced: [{ torch }] }); torchBtn.classList.toggle('on', torch); } catch { torch = false; }
  } }, 'Lampu') : null;
  const shutter = h('button', { class: 'cam-shutter', 'aria-label': 'Ambil foto', onclick: () => shoot() }, ring);
  const flash = h('div', { class: 'cam-flash' });
  const view = h('div', { class: 'camera' },
    h('div', { class: 'cam-stage' }, video, overlay, flash),
    h('div', { class: 'cam-top' },
      h('button', { class: 'icon-btn light', 'aria-label': 'Tutup', onclick: () => close() }, icon('x')),
      h('div', { class: 'row' }, torchBtn, autoBtn)),
    hint,
    h('div', { class: 'cam-bottom' },
      thumb, shutter,
      h('button', { class: 'cam-done', onclick: () => close() }, 'Selesai')));
  thumb.addEventListener('click', () => close());
  document.body.append(view);

  let resolveDone;
  const done = new Promise((r) => (resolveDone = r));
  function close() {
    if (closed) return;
    closed = true;
    stream.getTracks().forEach((t) => t.stop());
    view.remove();
    resolveDone(true);
  }

  await new Promise((r) => { if (video.readyState >= 2) r(); else video.onloadeddata = () => r(); });
  video.play().catch(() => {});

  // ---- loop deteksi ----
  const probe = document.createElement('canvas');
  let prev = null, stableSince = 0, armed = true, lastSeen = 0, shotQuad = null;
  function reset() { prev = null; stableSince = 0; ring.style.setProperty('--p', 0); }

  function drawQuad(q, s, found, prog) {
    const r = overlay.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (overlay.width !== Math.round(r.width * dpr)) { overlay.width = Math.round(r.width * dpr); overlay.height = Math.round(r.height * dpr); }
    const x = overlay.getContext('2d');
    x.clearRect(0, 0, overlay.width, overlay.height);
    if (!q || !found) return;
    // posisi video di layar (object-fit: contain)
    const vw = video.videoWidth, vh = video.videoHeight;
    const k = Math.min(overlay.width / vw, overlay.height / vh);
    const ox = (overlay.width - vw * k) / 2, oy = (overlay.height - vh * k) / 2;
    const P = q.map((p) => [ox + (p.x / s) * k, oy + (p.y / s) * k]);
    x.fillStyle = `rgba(214,67,42,${0.12 + 0.18 * prog})`;
    x.strokeStyle = prog >= 1 ? '#fff' : '#E8452C';
    x.lineWidth = 3 * dpr; x.lineJoin = 'round';
    x.beginPath(); P.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fill(); x.stroke();
    // tanda sudut
    x.lineWidth = 5 * dpr; x.strokeStyle = '#fff';
    P.forEach(([a, b], i) => {
      const n1 = P[(i + 1) % 4], n0 = P[(i + 3) % 4], L = 22 * dpr;
      const seg = (t) => { const dx = t[0] - a, dy = t[1] - b, d = Math.hypot(dx, dy) || 1; return [a + (dx / d) * L, b + (dy / d) * L]; };
      const p1 = seg(n1), p0 = seg(n0);
      x.beginPath(); x.moveTo(...p0); x.lineTo(a, b); x.lineTo(...p1); x.stroke();
    });
  }

  async function tick() {
    while (!closed) {
      const t0 = performance.now();
      if (!busyShot && video.videoWidth) {
        const vw = video.videoWidth, vh = video.videoHeight;
        const s = 360 / Math.max(vw, vh);
        probe.width = Math.round(vw * s); probe.height = Math.round(vh * s);
        probe.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0, probe.width, probe.height);
        const q = detectCorners(probe);
        // dari jauh pun boleh (≥6% layar), asal yakin
        const found = q.found && q.area > 0.06 && q.score >= 0.75;
        const diag = Math.hypot(probe.width, probe.height);
        let prog = 0;
        if (found) {
          lastSeen = t0;
          const dist = (a) => Math.max(...q.map((p, i) => Math.hypot(p.x - a[i].x, p.y - a[i].y))) / diag;
          const moved = prev ? dist(prev) : 1;
          // siap jepret lagi hanya bila kertas sudah berganti/bergeser dari foto terakhir
          if (!armed && shotQuad && dist(shotQuad) > 0.08) armed = true;
          if (moved < MOVE_TOL && prev) { if (!stableSince) stableSince = t0; }
          else stableSince = 0;
          prev = q;
          prog = stableSince ? Math.min(1, (t0 - stableSince) / STABLE_MS) : 0;
          if (!auto) hint.textContent = 'Kertas terdeteksi · tekan tombol';
          else if (!armed) hint.textContent = 'Ganti halaman berikutnya';
          else hint.textContent = prog > 0 ? 'Tahan…' : 'Kertas terdeteksi';
          if (auto && armed && prog >= 1) { armed = false; shotQuad = q; drawQuad(q, s, true, 1); await shoot(); continue; }
        } else {
          if (t0 - lastSeen > 700) { prev = null; stableSince = 0; armed = true; shotQuad = null; }
          hint.textContent = 'Arahkan ke kertas · latar gelap lebih mudah';
        }
        ring.style.setProperty('--p', auto && armed ? prog : 0);
        drawQuad(found ? q : prev, s, found || (prev && t0 - lastSeen < 400), prog);
      }
      const dt = performance.now() - t0;
      await sleep(Math.max(30, TICK_MS - dt));
    }
  }

  async function grab() {
    // Foto resolusi penuh bila didukung; jika tidak, ambil dari bingkai video
    if ('ImageCapture' in window) {
      try {
        const ic = new ImageCapture(track);
        const blob = await Promise.race([ic.takePhoto(), sleep(3500).then(() => { throw new Error('timeout'); })]);
        const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        if (bmp.width >= video.videoWidth) return bmp;
      } catch (e) { console.warn('takePhoto gagal, pakai bingkai video', e); }
    }
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    return c;
  }

  async function shoot() {
    if (busyShot || closed) return;
    if (prev) { armed = false; shotQuad = prev; }
    busyShot = true;
    flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
    navigator.vibrate?.(30);
    hint.textContent = 'Memproses…';
    try {
      const img = await grab();
      const t = await onShot(img);
      n++;
      thumb.innerHTML = '';
      if (t) thumb.append(h('img', { src: t, alt: '' }));
      thumb.append(h('b', { class: 'cam-count mono' }, String(n)));
      thumb.classList.remove('pop'); void thumb.offsetWidth; thumb.classList.add('pop');
    } catch (e) { console.error(e); toast('Gagal mengambil foto', 'err'); }
    busyShot = false;
    reset();
  }

  tick();
  return done;
}
