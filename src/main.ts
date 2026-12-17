import { BY_ID, CATALOG, DEFAULT_FAVOURITES, fold } from './catalog.ts';
import { check, DOUBT } from './check.ts';
import { Engine as OriginalEngine, type Assets } from './engine.ts';
import { Engine as FastEngine } from './fast/engine.ts';
import { readFile, setupPdf } from './input.ts';
import { parseDocument, type PageResult } from './parse.ts';
import { isUndated, merge, norms, preselect, toText, type CopyOptions, type Report, type Row } from './report.ts';
import { clear, download, exportPack, filesFor, importPack, load, missing, type Mode } from './store.ts';
import type { Box, Gray, Word } from './types.ts';

declare const PARTS: { worker: string; pdfWorker: string; binaries: Record<string, string>; charsets: Record<'light' | 'careful', { size: number; at: [number, string][] }> };
/** The optimised engine, embedded in the page: gzip then base64, except its worker and character lists. */
declare const FAST: { worker: string; chars: { light: string[]; careful: string[] }; files: Record<'code' | 'det' | 'light' | 'careful', string> };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
};
const megabytes = (n: number) => `${Math.round(n / 1e6)} Mo`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- settings (kept in localStorage; documents and results never are) ----------
interface Settings extends CopyOptions { favourites: string[]; moteur: Mode }
const DEFAULTS: Settings = { favourites: DEFAULT_FAVOURITES, moteur: 'optimise', format: 'compact', units: 'premiere', withDate: true, withNorms: false, withPriors: false, markAbnormal: false };
const MODE_NAMES: Mode[] = ['optimise', 'standard', 'rapide'];
const KEY = 'bilan-ocr.reglages';
function readSettings(): Settings {
  try { const s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } as Settings; return { ...s, moteur: MODE_NAMES.includes(s.moteur) ? s.moteur : DEFAULTS.moteur }; } catch { return { ...DEFAULTS }; }
}
const settings = readSettings();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private window: settings last for the session */ } };

// ---------- engine ----------
const blobUrl = (code: string) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
const workerUrl = blobUrl(PARTS.worker);
setupPdf(blobUrl(PARTS.pdfWorker), Object.fromEntries(Object.entries(PARTS.binaries).map(([k, v]) => [k, Uint8Array.from(atob(v), c => c.charCodeAt(0))])));
const charset = (c: { size: number; at: [number, string][] }) => { const t: (string | undefined)[] = new Array(c.size).fill(undefined); for (const [i, s] of c.at) t[i] = s; return t; };
const MODES: Record<Mode, { name: string; label: string; hint: string }> = {
  optimise: { name: 'Moteur optimisé (recommandé)', label: 'moteur optimisé', hint: "3 à 6 fois plus rapide selon l'ordinateur. Chaque nombre est lu par deux modèles. Inclus dans la page, rien à télécharger." },
  standard: { name: 'Moteur initial', label: 'moteur initial', hint: 'Chaque nombre est lu par deux modèles ; un désaccord est signalé.' },
  rapide: { name: 'Moteur initial, sans second avis', label: 'moteur initial sans second avis', hint: 'Deux fois plus rapide que le moteur initial complet, mais un seul modèle et pas de second avis : pour des scans nets.' },
};
interface Reader { read(rgba: Uint8ClampedArray, w: number, h: number): Promise<{ words: Word[]; gray: Gray }>; stop(): void }
let engine: Promise<Reader> | undefined;

async function unpack(text: string): Promise<ArrayBuffer> {
  const raw = atob(text), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** Half the logical processors, between 2 and 8: beyond that memory grows faster than speed. */
const workerCount = () => Math.max(2, Math.min(8, Math.floor((navigator.hardwareConcurrency || 4) / 2)));

async function startFast(): Promise<Reader> {
  const code = await unpack(FAST.files.code);
  // The engine uses relaxed SIMD instructions, which browsers older than Chrome 114 do not know.
  if (!WebAssembly.validate(code)) throw new Error('ce navigateur est trop ancien pour le moteur optimisé. Choisissez le moteur initial dans les réglages.');
  const [det, light, careful] = await Promise.all([FAST.files.det, FAST.files.light, FAST.files.careful].map(unpack));
  return FastEngine.start(blobUrl(FAST.worker), { code, models: { det, light, careful }, chars: FAST.chars }, workerCount());
}

async function startEngine(): Promise<Reader> {
  if (settings.moteur === 'optimise') return startFast();
  const f = await load(settings.moteur);
  const assets: Assets = { wasm: f.runtime, det: f['det-tiny'], light: f['rec-tiny'], lightChars: charset(PARTS.charsets.light) };
  if (f['rec-small']) Object.assign(assets, { careful: f['rec-small'], carefulChars: charset(PARTS.charsets.careful) });
  return OriginalEngine.start(workerUrl, assets, workerCount());
}

let refreshes = 0;
async function refreshEngine(): Promise<void> {
  const turn = ++refreshes;
  const old = engine;
  engine = undefined;
  old?.then(e => e.stop(), () => {});
  const lack = await missing(settings.moteur).catch(() => filesFor(settings.moteur));
  // Another engine was chosen meanwhile: that later call decides.
  if (turn !== refreshes) return;
  const need = lack.reduce((n, f) => n + f.size, 0);
  $('setup').hidden = !need;
  $('install').textContent = `Télécharger le moteur (${megabytes(need)})`;
  $('engine').textContent = need ? 'Moteur non installé' : `Lecture sur cet appareil, ${MODES[settings.moteur].label}`;
  $('packTools').hidden = settings.moteur === 'optimise';
  if (!need) {
    engine = startEngine();
    const mine = engine;
    mine.catch(e => { if (engine !== mine) return; engine = undefined; $('engine').textContent = 'Moteur indisponible'; refreshRun(); $('status').textContent = `Lecture impossible : ${message(e)}`; $('status').className = 'note error'; });
  }
  refreshRun();
}

async function install(): Promise<void> {
  const note = $('installNote'), bar = $('installBar'), button = $<HTMLButtonElement>('install');
  button.disabled = true; bar.hidden = false; note.className = 'note';
  try {
    navigator.storage?.persist?.().catch(() => false);
    await download(settings.moteur, (done, total) => {
      (bar.firstElementChild as HTMLElement).style.width = `${(100 * done) / total}%`;
      note.textContent = `${megabytes(done)} sur ${megabytes(total)}`;
    });
    note.textContent = '';
    await refreshEngine();
  } catch (e) { note.textContent = message(e); note.className = 'note error'; }
  button.disabled = false; bar.hidden = true;
}

async function importFrom(file: File, note: HTMLElement): Promise<void> {
  note.className = 'note'; note.textContent = 'Vérification du fichier…';
  try { await importPack(file); await refreshEngine(); note.textContent = 'Moteur importé.'; } catch (e) { note.textContent = message(e); note.className = 'note error'; }
}

// ---------- files ----------
let files: File[] = [];
let busy = false;
function refreshRun(): void {
  $<HTMLButtonElement>('run').disabled = busy || !files.length || !engine;
  $('reset').hidden = busy || !files.length;
  $('list').replaceChildren(...files.map((f, i) => {
    const drop = el('button', { textContent: '×', title: `Retirer ${f.name}`, disabled: busy, onclick: () => { files.splice(i, 1); refreshRun(); } });
    drop.setAttribute('aria-label', `Retirer ${f.name}`);
    return el('li', {}, el('span', { textContent: f.name }), drop);
  }));
  if (!busy) $('status').textContent = files.length && !engine ? 'Installez d\'abord le moteur de lecture.' : '';
}
function addFiles(list: Iterable<File>): void {
  if (busy) return;
  const all = [...list], ok = all.filter(f => f.type === 'application/pdf' || f.type.startsWith('image/') || /\.(pdf|png|jpe?g|webp|bmp|gif)$/i.test(f.name));
  files.push(...ok.filter(f => !files.some(o => o.name === f.name && o.size === f.size && o.lastModified === f.lastModified)));
  refreshRun();
  if (ok.length < all.length) $('status').textContent = 'Seuls les PDF et les images sont acceptés.';
}

// ---------- reading ----------
interface ReadPage { gray: Gray; words: Word[] }
let scans: ReadPage[][] = [];
let report: Report = { rows: [], date: '', dates: [], births: [] };
let picked = new Set<string>();
let view = 'tous';

async function run(): Promise<void> {
  if (!engine) return;
  busy = true; refreshRun();
  const status = $('status'), bar = $('runBar'), started = performance.now();
  status.className = 'note'; status.textContent = 'Lecture en cours…'; bar.hidden = false;
  const fill = bar.firstElementChild as HTMLElement;
  fill.style.width = '3%';
  try {
    const e = await engine, docs: ReadPage[][] = [];
    let seen = 0, done = 0;
    for (const [d, file] of files.entries()) {
      const pages: Promise<ReadPage>[] = [];
      try {
        for await (const p of readFile(file)) {
          seen++;
          // Keep at most four pages in flight, to bound memory.
          if (pages.length >= 4) await pages[pages.length - 4];
          const expected = Math.max(seen, p.count - pages.length - 1 + seen) + (files.length - d - 1);
          pages.push(e.read(p.rgba, p.w, p.h).then(r => {
            done++;
            fill.style.width = `${Math.min(98, (100 * done) / expected)}%`;
            status.textContent = `Page ${done} sur ${expected}`;
            return { gray: r.gray, words: r.words };
          }));
        }
        docs.push(await Promise.all(pages));
      } catch (err) {
        await Promise.allSettled(pages);
        throw new Error(`${file.name} n'a pas pu être lu : ${/password/i.test(message(err)) ? 'le PDF est protégé par un mot de passe.' : message(err)}`);
      }
    }
    scans = docs;
    show(docs.map(pages => parseDocument(pages.map(p => ({ words: p.words, width: p.gray.w })))));
    status.textContent = `${seen} page${seen > 1 ? 's' : ''} lue${seen > 1 ? 's' : ''} en ${((performance.now() - started) / 1000).toFixed(1).replace('.', ',')} s (${MODES[settings.moteur].label})`;
  } catch (err) { status.textContent = message(err); status.className = 'note error'; }
  const text = status.textContent;
  busy = false; bar.hidden = true; refreshRun();
  status.textContent = text;
}

function show(docs: PageResult[]): void {
  report = merge(docs);
  picked = preselect(report.rows, settings.favourites, settings.units);
  view = 'tous';
  $('drop').classList.add('compact');
  $('results').hidden = false;
  $('copybar').hidden = !report.rows.length;
  draw();
  $('results').scrollIntoView({ block: 'start' });
}

// ---------- table ----------
const doubtful = (r: Row) => r.warnings.length > 0;
const shown = (r: Row) => view === 'tous' || (view === 'favoris' && settings.favourites.includes(r.id)) || (view === 'anormaux' && !!r.flag) || (view === 'verifier' && doubtful(r));
const groupOf = (r: Row) => (r.id.startsWith('urine:') ? 'Urines' : BY_ID.get(r.id)?.group ?? 'Autres résultats');

function draw(): void {
  const { rows, date, dates } = report;
  $('title').textContent = date ? `Bilan du ${date}` : 'Résultats';
  const head = el('tr', {}, el('th', { className: 'pick' }), ...['Analyse', 'Résultat', 'Normes', ...dates.map(d => (isUndated(d) ? d.replace('a', 'A') : d)), ''].map(t => el('th', { textContent: t })));
  const body = el('tbody'), visible = rows.filter(shown);
  const groups = [...new Set(visible.map(groupOf))];
  for (const g of groups) {
    body.append(el('tr', { className: 'group' }, el('th', { textContent: g, colSpan: 5 + dates.length, scope: 'rowgroup' })));
    let last = '';
    for (const r of visible.filter(v => groupOf(v) === g)) { body.append(drawRow(r, r.id === last)); last = r.id; }
  }
  $('table').replaceChildren(el('thead', {}, head), body);
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    b.setAttribute('aria-pressed', String(b.dataset.view === view));
    if (b.dataset.view === 'verifier') b.textContent = `À vérifier (${rows.filter(doubtful).length})`;
  }
  $('mixed').hidden = report.births.length < 2;
  $('mixed').textContent = `Attention : dates de naissance différentes sur ces fichiers (${report.births.join(', ')}). Ils concernent peut-être des patients différents.`;
  const empty = $('empty');
  empty.hidden = visible.length > 0;
  empty.textContent = rows.length ? 'Aucune ligne dans cette vue.' : 'Aucun résultat reconnu sur ces pages. Vérifiez que le scan est lisible.';
  refreshCopy();
}

function drawRow(r: Row, repeated: boolean): HTMLTableRowElement {
  const tr = el('tr', { className: [r.flag, doubtful(r) ? 'doubt' : '', picked.has(r.key) ? 'picked' : ''].join(' ') });
  const name = BY_ID.get(r.id)?.name ?? r.label;
  const box = el('input', { type: 'checkbox', checked: picked.has(r.key), disabled: !r.value, onchange: () => { if (box.checked) picked.add(r.key); else picked.delete(r.key); tr.classList.toggle('picked', box.checked); refreshCopy(); } });
  box.setAttribute('aria-label', `Copier ${name}`);
  const value = el('input', { type: 'text', value: r.value, onchange: () => {
    // A value corrected by hand is trusted: its reading warnings no longer apply.
    r.value = value.value.trim().replace('.', ','); r.conf = 1; r.edited = true;
    for (const o of report.rows) o.warnings = [];
    check(report.rows);
    draw();
  } });
  value.setAttribute('aria-label', `Valeur de ${name}`);
  // On a wide table the second line of a test leaves its name out; on a phone it is shown again.
  const label = el('td', { className: 'name' }, el('span', { className: repeated ? 'again' : '', textContent: name }));
  if (!repeated && fold(name) !== fold(r.label)) label.append(el('small', { textContent: r.label }));
  if (r.warnings.length) label.append(el('span', { className: 'why', textContent: (repeated ? '' : ' ') + r.warnings.join('. ') }));
  const cell = (text: string, title: string, unsure = false) => { const td = el('td', { className: unsure ? 'num unsure' : 'num', textContent: text }); td.dataset.label = title; return td; };
  const see = el('button', { className: 'ghost', textContent: 'Voir', title: 'Comparer avec le scan', onclick: () => {
    const open = tr.nextElementSibling?.classList.contains('proof');
    document.querySelectorAll('tr.proof').forEach(p => p.remove());
    if (!open) tr.after(el('tr', { className: 'proof' }, el('td', { colSpan: 5 + report.dates.length }, el('div', { className: 'strip' }, crop(scans[r.doc]?.[r.page - 1]?.gray, r.box)))));
    // On a phone the strip is wider than the screen: start near the results rather than on the name.
    const strip = document.querySelector('.strip');
    if (strip) strip.scrollLeft = strip.scrollWidth * 0.3;
  } });
  see.setAttribute('aria-label', `Voir ${name} sur le scan`);
  tr.append(
    el('td', { className: 'pick' }, el('label', {}, box)), label,
    el('td', { className: 'val' }, value, ` ${r.unit} `, el('span', { className: 'arrow', textContent: r.flag === 'H' ? '↑' : r.flag === 'B' ? '↓' : '' })),
    cell(norms(r), 'Normes'),
    ...report.dates.map(d => { const p = r.priors.find(x => x.date === d); return cell(p?.value ?? '', isUndated(d) ? d.replace('a', 'A') : d, !!p && p.conf < DOUBT); }),
    el('td', { className: 'see' }, see),
  );
  return tr;
}

/** The strip of the scan a row was read from, so a doubtful value can be checked at a glance. */
function crop(g: Gray | undefined, b: Box): HTMLElement {
  if (!g) return el('p', { textContent: 'Scan indisponible.' });
  const pad = (b.y1 - b.y0) * 0.6, y0 = Math.max(0, Math.floor(b.y0 - pad)), y1 = Math.min(g.h, Math.ceil(b.y1 + pad)), x0 = Math.max(0, Math.floor(b.x0 - 20)), x1 = Math.min(g.w, Math.ceil(b.x1 + 20));
  const c = el('canvas', { width: x1 - x0, height: y1 - y0 }), ctx = c.getContext('2d')!, img = ctx.createImageData(c.width, c.height);
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const v = g.data[(y0 + y) * g.w + x0 + x], i = 4 * (y * c.width + x);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- copy ----------
const chosen = () => report.rows.filter(r => picked.has(r.key) && r.value);
function refreshCopy(): void {
  const rows = chosen(), doubts = rows.filter(doubtful).length;
  $('preview').textContent = toText(report, rows, settings) || 'Cochez les valeurs à copier.';
  $<HTMLButtonElement>('copy').disabled = !rows.length;
  $('copynote').textContent = doubts ? `${doubts} valeur${doubts > 1 ? 's' : ''} à vérifier dans cette sélection.` : '';
}
async function copy(): Promise<void> {
  const text = toText(report, chosen(), settings), button = $('copy');
  try { await navigator.clipboard.writeText(text); } catch {
    const area = el('textarea', { value: text });
    document.body.append(area); area.select(); document.execCommand('copy'); area.remove();
  }
  button.textContent = 'Copié';
  setTimeout(() => { button.textContent = 'Copier'; }, 1500);
}

// ---------- settings dialog ----------
function drawFavourites(): void {
  const query = fold($<HTMLInputElement>('search').value), groups = [...new Set(CATALOG.map(a => a.group))];
  $('favs').replaceChildren(...groups.flatMap(g => {
    const list = CATALOG.filter(a => a.group === g && (!query || a.syn.some(s => s.includes(query)) || fold(a.short).includes(query)));
    if (!list.length) return [];
    return [el('h3', { textContent: g }), el('div', {}, ...list.map(a => {
      const box = el('input', { type: 'checkbox', checked: settings.favourites.includes(a.id), onchange: () => {
        const on = new Set(settings.favourites);
        if (box.checked) on.add(a.id); else on.delete(a.id);
        // Catalogue order is also the order of the copied text.
        settings.favourites = CATALOG.filter(x => on.has(x.id)).map(x => x.id);
        applySettings();
      } });
      return el('label', { className: 'check' }, box, a.name);
    }))];
  }));
  if (!$('favs').childElementCount) $('favs').append(el('p', { className: 'note', textContent: 'Aucune analyse à ce nom.' }));
}
function applySettings(): void {
  save();
  $<HTMLSelectElement>('format').value = settings.format;
  if (!report.rows.length) return;
  picked = preselect(report.rows, settings.favourites, settings.units);
  draw();
}
function drawSettings(): void {
  drawFavourites();
  for (const i of document.querySelectorAll<HTMLInputElement>('[data-opt]')) i.checked = settings[i.dataset.opt as 'withDate'];
  $<HTMLSelectElement>('units').value = settings.units;
  $('modes').replaceChildren(...(Object.keys(MODES) as Mode[]).map(m => {
    const radio = el('input', { type: 'radio', name: 'mode', disabled: busy, checked: settings.moteur === m, onchange: () => { settings.moteur = m; save(); void refreshEngine(); } });
    const size = filesFor(m).reduce((n, f) => n + f.size, 0);
    return el('label', { className: 'check' }, radio, el('span', {}, MODES[m].name, el('small', { textContent: `${MODES[m].hint}${size ? ` ${megabytes(size)} à télécharger une fois.` : ''}` })));
  }));
}

// ---------- wiring ----------
const drop = $('drop');
for (const t of ['dragenter', 'dragover']) addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) drop.classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer?.files ?? []); });
addEventListener('paste', e => { if (e.clipboardData?.files.length) addFiles(e.clipboardData.files); });
$<HTMLInputElement>('files').onchange = e => { const i = e.target as HTMLInputElement; addFiles(i.files ?? []); i.value = ''; };
$('run').onclick = () => void run();
$('reset').onclick = () => {
  files = []; scans = []; report = { rows: [], date: '', dates: [], births: [] }; picked.clear();
  $('results').hidden = $('copybar').hidden = true; drop.classList.remove('compact'); refreshRun();
};
$('install').onclick = () => void install();
$('copy').onclick = () => void copy();
$<HTMLSelectElement>('format').onchange = e => { settings.format = (e.target as HTMLSelectElement).value as Settings['format']; save(); refreshCopy(); };
$<HTMLSelectElement>('units').onchange = e => { settings.units = (e.target as HTMLSelectElement).value as Settings['units']; applySettings(); };
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-view]')) b.onclick = () => { view = b.dataset.view!; draw(); };
for (const i of document.querySelectorAll<HTMLInputElement>('[data-opt]')) i.onchange = () => { settings[i.dataset.opt as 'withDate'] = i.checked; save(); refreshCopy(); };
$('search').oninput = drawFavourites;
$('openSettings').onclick = () => { drawSettings(); $<HTMLDialogElement>('settings').showModal(); };
const pack = $<HTMLInputElement>('packFile');
let packNote = $('installNote');
$('importPack').onclick = () => { packNote = $('installNote'); pack.click(); };
$('importPack2').onclick = () => { packNote = $('engineNote'); pack.click(); };
pack.onchange = () => { const f = pack.files?.[0]; if (f) void importFrom(f, packNote); pack.value = ''; };
$('exportPack').onclick = async () => {
  if ((await missing(settings.moteur)).length) { $('engineNote').textContent = "Installez d'abord le moteur."; return; }
  const a = el('a', { href: URL.createObjectURL(await exportPack(settings.moteur)), download: `moteur-bilans-${settings.moteur}.bin` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};
$('clearEngine').onclick = async () => { await clear(); await refreshEngine(); $('engineNote').textContent = 'Moteur supprimé de ce navigateur.'; };

$<HTMLSelectElement>('format').value = settings.format;
void refreshEngine();
