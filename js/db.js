// Penyimpanan lokal (IndexedDB) — semua data tetap di perangkat
const DB = 'lembar', VER = 1;
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('marks')) d.createObjectStore('marks', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx(store, mode, fn) {
  return db().then((d) => new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
    t.onerror = () => rej(t.error);
  }));
}
export const all = (store) => tx(store, 'readonly', (s) => s.getAll());
export const get = (store, id) => tx(store, 'readonly', (s) => s.get(id));
export const put = (store, v, key) => tx(store, 'readwrite', (s) => (key ? s.put(v, key) : s.put(v)));
export const del = (store, id) => tx(store, 'readwrite', (s) => s.delete(id));

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// Dokumen: { id, name, blob (PDF), pages, size, created, used, hash, thumb (dataURL) }
async function sha256(buf) {
  try {
    const h = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}
// File yang isinya persis sama tidak disimpan dua kali: dokumen lama cukup "dinaikkan" ke atas.
export async function saveDoc({ name, bytes, pages, thumb }) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const now = Date.now();
  const hash = await sha256(bytes);
  if (hash) {
    for (const d of await all('docs')) {
      if (d.size !== blob.size) continue;
      if (!d.hash) { d.hash = await sha256(await d.blob.arrayBuffer()); await put('docs', d); }
      if (d.hash === hash) {
        d.used = now;
        await put('docs', d);
        return Object.assign(d, { dup: true });
      }
    }
  }
  const doc = { id: uid(), name, blob, pages, size: blob.size, created: now, used: now, hash, thumb };
  await put('docs', doc);
  return doc;
}

export async function setting(key, val) {
  if (val === undefined) return tx('kv', 'readonly', (s) => s.get(key));
  return put('kv', val, key);
}

// Minta penyimpanan persisten supaya dokumen tidak dibersihkan otomatis
export function persist() { navigator.storage?.persist?.().catch(() => {}); }
