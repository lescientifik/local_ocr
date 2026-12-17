/** Download, verify and keep the original engine in the browser (IndexedDB), so it is fetched only once. The optimised one is part of the page. */

export type Mode = 'optimise' | 'standard' | 'rapide';
export interface ModelFile { key: string; url: string; size: number; sha256: string }

/** Filled at build time with pinned URLs, sizes and SHA-256 sums. */
declare const MODEL_FILES: ModelFile[];

const NEEDS: Record<Mode, string[]> = {
  optimise: [],
  rapide: ['runtime', 'det-tiny', 'rec-tiny'],
  standard: ['runtime', 'det-tiny', 'rec-tiny', 'rec-small'],
};
export const filesFor = (mode: Mode): ModelFile[] => MODEL_FILES.filter(f => NEEDS[mode].includes(f.key));

function db(): Promise<IDBDatabase> {
  return new Promise((ok, ko) => {
    const r = indexedDB.open('bilan-ocr', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((ok, ko) => {
      const t = d.transaction('files', mode), r = act(t.objectStore('files'));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => ko(t.error ?? new Error('Enregistrement impossible dans le navigateur'));
    });
  } finally { d.close(); }
}

// The key carries the checksum: a new model version never reuses an old file.
const slot = (f: ModelFile) => `${f.key}:${f.sha256.slice(0, 12)}`;

export async function missing(mode: Mode): Promise<ModelFile[]> {
  if (!filesFor(mode).length) return [];
  const keys = new Set(await tx('readonly', s => s.getAllKeys()));
  return filesFor(mode).filter(f => !keys.has(slot(f)));
}

export async function load(mode: Mode): Promise<Record<string, ArrayBuffer>> {
  const out: Record<string, ArrayBuffer> = {};
  for (const f of filesFor(mode)) out[f.key] = await tx<ArrayBuffer>('readonly', s => s.get(slot(f)));
  return out;
}

export const clear = (): Promise<undefined> => tx('readwrite', s => s.clear());

async function keep(f: ModelFile, data: ArrayBuffer): Promise<void> {
  const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(b => b.toString(16).padStart(2, '0')).join('');
  if (sum !== f.sha256) throw new Error(`Fichier reçu incomplet ou modifié (${f.key}). Réessayez.`);
  await tx('readwrite', s => s.put(data, slot(f)));
}

/** Download whatever is missing for a mode; `progress` receives bytes done and total. */
export async function download(mode: Mode, progress: (done: number, total: number) => void, signal?: AbortSignal): Promise<void> {
  const todo = await missing(mode), total = todo.reduce((n, f) => n + f.size, 0);
  let done = 0;
  progress(0, total);
  for (const f of todo) {
    let res: Response;
    try { res = await fetch(f.url, { signal }); } catch (e) {
      if (signal?.aborted) throw e;
      throw new Error(`Impossible de joindre ${new URL(f.url).host}. Vérifiez la connexion, ou importez le fichier moteur depuis les réglages.`);
    }
    if (!res.ok || !res.body) throw new Error(`Téléchargement refusé par ${new URL(f.url).host} (${res.status}).`);
    const data = new Uint8Array(f.size), reader = res.body.getReader();
    let at = 0;
    for (let c = await reader.read(); !c.done; c = await reader.read()) {
      if (at + c.value.length > f.size) throw new Error(`Fichier reçu inattendu (${f.key}).`);
      data.set(c.value, at); at += c.value.length; done += c.value.length;
      progress(done, total);
    }
    await keep(f, data.buffer);
  }
}

/** One portable file with every installed model, for computers whose network blocks the download. */
export async function exportPack(mode: Mode): Promise<Blob> {
  const files = filesFor(mode), data = await load(mode);
  return new Blob([JSON.stringify(files.map(f => ({ key: f.key, size: f.size }))) + '\n', ...files.map(f => data[f.key])], { type: 'application/octet-stream' });
}

export async function importPack(pack: Blob): Promise<void> {
  const head = await pack.slice(0, 4096).text(), end = head.indexOf('\n');
  let list: { key: string; size: number }[];
  try { list = JSON.parse(head.slice(0, end)); } catch { throw new Error("Ce fichier n'est pas un moteur exporté par cette page."); }
  let at = end + 1;
  for (const { key, size } of list) {
    const f = MODEL_FILES.find(m => m.key === key);
    if (f) await keep(f, await pack.slice(at, at + size).arrayBuffer());
    at += size;
  }
}
