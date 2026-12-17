import { fold, identify } from './catalog.ts';
import { check, pairedUnits, partnerUnit, toNumber } from './check.ts';
import type { Box, Prior, Result, Word } from './types.ts';

const NUM = String.raw`(?:\d{1,3}(?: \d{3})+(?![\d.,])|\d+(?:[.,]\d+)?)`;
const UNITS = [
  String.raw`m[lL] ?/ ?mi?n(?: ?/ ?1[.,]73 ?m ?[²2*"']?)?`,
  String.raw`(?:x ?)?10 ?[\^*]? ?(?:9|12|6|3|⁹|³) ?/ ?(?:[lLI]|mm ?[3³])`,
  String.raw`(?:giga|t[ée]ra|millions?|milliers?) ?/ ?(?:[lLI]|mm ?[3³])`,
  String.raw`(?:m|µ|u|n|p|f|k|c|d)?(?:g|mol|UI|U|IU|[ée]q|kat) ?/ ?(?:100 ?m[lL]|(?:m|d|µ|c)?[lLI1i|](?![A-Za-z0-9])|mmol|mol|g(?![A-Za-z])|24 ?[hH]|kg|mm ?[3³])`,
  String.raw`[GTM] ?/ ?[lLI1i|](?![A-Za-z0-9])`,
  String.raw`/ ?(?:mm ?[3³]|[µu]l|ml|champ)`,
  String.raw`(?:µ|u) ?[3³]`,
  String.raw`mm ?/ ?h`,
  String.raw`(?:mmol|f[lLI]|pg|sec(?:ondes)?|mm)(?![A-Za-z])`,
  String.raw`[TG][AI1l]?L(?![A-Za-z])`,
  String.raw`9 ?\/ ?[lLI](?![A-Za-z0-9])`,
  String.raw`TA(?![A-Za-z])`,
  String.raw`(?:m|µ|n)?(?:g|mol)L(?![A-Za-z])`,
  String.raw`U[AI1l]?[LI](?![A-Za-z])`,
  String.raw`[mµ]mo[l1]?1? ?\/ ?[lLI1]`,
  '%',
];
const UNIT = new RegExp(`(?:${UNITS.join('|')})`, 'y');
const RANGE = new RegExp(String.raw`[(\[{]? ?(?:de |entre |N ?: ?)?(${NUM}) {0,2}(?:[àaáâ]\.?|et|[-–—;:~=]| [.•·*'] ) {0,2}(${NUM}) ?[)\]}]?`, 'iy');
const BOUND = new RegExp(String.raw`[(\[]? ?(<|>|≤|≥|«|»|in[ft](?:[ée]rieure?)?\.?(?: ?ou [ée]gale?)?|sup(?:[ée]rieure?)?\.?(?: ?ou [ée]gale?)?|moins de|plus de) ?=? ?(?:[àaáâ] )?(${NUM}) ?[)\]]?`, 'iy');
/** Bracketed pair of numbers whose separator was misread. */
const LOOSE_RANGE = new RegExp(String.raw`[(\[{] ?(${NUM})[^\d()\[\]{}]{1,4}(${NUM}) ?[)\]}]`, 'y');
const DATE = /(\d{2}) ?[/.-] ?(\d{2}) ?[/.-] ?(\d{4}|\d{2})(?!\d)/y;
const TIME = /\d{1,2} ?[hH:] ?\d{2}(?!\d)/y;
const PARTIAL_DATE = /(\d{2})\/(\d{2})\/(?!\d)/y;
const FLAG = /(?:[*↑↓▲▼+]+|[HB])(?![A-Za-zÀ-ÿ0-9.])/y;
const QUAL = /(?:n[ée]gati(?:fs?|ve)|positi(?:fs?|ve)|absence|pr[ée]sence|non d[ée]tect[ée]e?s?|non calculable|calculable|ind[ée]tectable|traces?|normal)(?![a-zà-ÿ])/iy;
const NUMBER = new RegExp(NUM, 'y');

const NOT_A_TEST = /^(age|poids|taille|dossier|tel|fax|page|ne|nee|prelev|edit|enregistr|recu|stade|objectif|interpretation|prescri|dr|docteur|rue|code|finess|accredit|cofrac|valid|impr|demande|patient|sexe|le|du|au|entre|selon|conclusion|commentaire|remarque|nb|n b|reference|rpps|siret|iban|valeurs|changement)/;
const VALUE_HEAD = /^(resultats?|valeurs? (?:du )?patient|valeur|vos resultats)\b/;
const REF_HEAD = /(valeurs? (?:de |d )?(?:reference|usuelle|normale|ref)|normes?\b|normales|usuelles|intervalles?|references?|v usuelles)/;
const PRIOR_HEAD = /(anterior|anter[ie]?[eu]{1,2}r|precedent|historique)/;
const PERSONAL = /\b(ne|nee|preleve|edite|imprime|recu|valide|dossier)\b/;
const SECTION = /^(hemato|bioch|hemog|bilan|urin|marqueur|hormon|iono|lipid|enzym|proteine|coag|hemostase|immuno|serolog|numeration|formule|ecbu|cytobact)/;

/** Tests printed as a percentage followed by an absolute count. */
export const FORMULA = new Set(['neutrophiles', 'eosinophiles', 'basophiles', 'lymphocytes', 'monocytes', 'reticulocytes', 'myelemie']);

type Kind = 'num' | 'range' | 'bound' | 'unit' | 'flag' | 'qual' | 'word' | 'date' | 'tab';
interface Item { kind: Kind; text: string; x0: number; x1: number; conf: number; unit?: string; spelled?: boolean; bracketed?: boolean; lo?: string; hi?: string }
interface Head { kind: 'value' | 'ref' | 'prior' | 'min' | 'max' | 'unit' | 'date'; x0: number; x1: number; date?: string }
interface Line { words: Word[]; cy: number; h: number; x0: number; x1: number; y0: number; y1: number }
interface Span { x0: number; x1: number }
/** Column titles of one table: the dated ones, and the others, which show where the table stands. */
interface Columns { past: Head[]; fixed: Head[] }
interface Segment { label: Item[]; cells: Item[]; gap: boolean }

export interface PageResult { results: Result[]; date?: string; birth?: string }

/** French display form of a printed number: comma decimals, thousands spacing kept. */
const tidy = (n: string): string => n.replace('.', ',').trim();
const fullDate = (d: string, m: string, y: string) => `${d}/${m}/${y.length === 2 ? '20' + y : y}`;
/** Title of a previous-values column whose date could not be read. */
export const UNDATED = 'antérieur';
/** Sortable key of a dd/mm/yyyy date. */
export const dateKey = (d: string): string => d.split('/').reverse().join('');
const letters = (s: string) => s.replace(/[^A-Za-zÀ-ÿ]/g, '').length;
const textOf = (items: Item[]) => items.map(i => i.text).join(' ');
const isNumber = (i: Item | undefined) => !!i && (i.kind === 'num' || i.kind === 'bound' || i.kind === 'range' || i.kind === 'qual');

/** The detector sometimes returns the same word twice: keep the better reading. */
function withoutDuplicates(words: Word[]): Word[] {
  const area = (w: Box) => (w.x1 - w.x0) * (w.y1 - w.y0);
  const same = (a: Word, b: Word) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)) > 0.6 * Math.min(area(a), area(b));
  const kept: Word[] = [];
  for (const w of [...words].sort((a, b) => b.conf * Math.min(b.text.length, 8) - a.conf * Math.min(a.text.length, 8))) if (!kept.some(k => same(k, w))) kept.push(w);
  return kept;
}

/** Group words into text lines, tolerating small baseline shifts between columns. */
export function toLines(all: Word[]): Line[] {
  const words = withoutDuplicates(all);
  const lines: Line[] = [];
  const clash = (l: Line, w: Word) => l.words.some(o => Math.min(o.x1, w.x1) - Math.max(o.x0, w.x0) > 0.4 * Math.min(o.x1 - o.x0, w.x1 - w.x0));
  // Ordinary-height words set the lines; unusual ones (merged or tiny boxes) join afterwards.
  const heights = words.map(w => w.y1 - w.y0).sort((a, b) => a - b), typical = heights[heights.length >> 1];
  const odd = (w: Word) => Math.round(Math.abs(w.y1 - w.y0 - typical) / (0.15 * typical));
  // Dot leaders carry no text and their boxes may overlap two lines.
  for (const w of words.filter(w => !/^[.…·•_]+$/.test(w.text)).sort((a, b) => odd(a) - odd(b) || a.y0 - b.y0)) {
    const cy = (w.y0 + w.y1) / 2, h = w.y1 - w.y0;
    let best: Line | undefined, gap = Infinity;
    for (const l of lines) {
      const d = Math.abs(l.cy - cy);
      if (d < gap && d < Math.max(h * 0.5, Math.min(l.h, h * 1.8) * 0.42) && !clash(l, w)) { best = l; gap = d; }
    }
    if (!best) { lines.push({ words: [w], cy, h, x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1 }); continue; }
    best.words.push(w);
    best.x0 = Math.min(best.x0, w.x0); best.x1 = Math.max(best.x1, w.x1);
    best.y0 = Math.min(best.y0, w.y0); best.y1 = Math.max(best.y1, w.y1);
  }
  for (const l of lines) l.words.sort((a, b) => a.x0 - b.x0);
  return lines.sort((a, b) => a.cy - b.cy);
}

/** Undo the classic letter/digit confusions, only inside tokens that are clearly numbers. */
function fixDigits(t: string): string {
  return /^[<>(\[]?[\dOoIl|]+[.,][\dOoIl|]+[)\]%*]?$/.test(t) && /\d/.test(t) ? t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1') : t;
}

/** Turn a line into typed items. Wide gaps and dot leaders become tabs. */
function scan(line: Line): Item[] {
  let s = '';
  const pos: number[] = [], conf: number[] = [];
  const push = (text: string, x0: number, x1: number, c: number) => {
    for (let i = 0; i < text.length; i++) { s += text[i]; pos.push(x0 + ((x1 - x0) * i) / text.length); conf.push(c); }
  };
  line.words.forEach((w, i) => {
    const prev = line.words[i - 1];
    if (prev) push(w.x0 - prev.x1 > Math.min(line.h, (w.y1 - w.y0) * 1.2) * 0.75 ? '\t' : ' ', prev.x1, w.x0, 1);
    push(fixDigits(w.text).replace(/μ/g, 'µ'), w.x0, w.x1, w.conf);
  });
  // Same-length replacements, so that positions stay valid. \u0001 marks a space inside a decimal number.
  s = s.replace(/[.·•…_]{3,}|…+|(?<=[\t ])(?<!\d[\t ])[.·•]+(?=[\t ])/g, m => '\t'.repeat(m.length));
  s = s.replace(/(\d)([.,]) (\d)/g, '$1$2\u0001$3').replace(/(\d) ([.,]\d)/g, '$1\u0001$2');

  const items: Item[] = [];
  let i = 0;
  const at = (re: RegExp) => { re.lastIndex = i; return re.exec(s); };
  const add = (kind: Kind, n: number, extra: Partial<Item> = {}) => {
    const end = i + n;
    items.push({ kind, text: s.slice(i, end).replace(/\u0001/g, '').trim(), x0: pos[i], x1: pos[end] ?? line.x1, conf: Math.min(1, ...conf.slice(i, end)), ...extra });
    i = end;
  };
  while (i < s.length) {
    if (s[i] === '\t') { let n = 1; while (/[\t ]/.test(s[i + n] ?? '')) n++; add('tab', n); continue; }
    if (s[i] === ' ' || (s[i] === '.' && !/[\w.]/.test(s[i - 1] ?? ' ') && /[A-Za-zµ]/.test(s[i + 1] ?? ''))) { i++; continue; }
    const start = i === 0 || /[\s(\[:;=.]/.test(s[i - 1]) || (items.length > 0 && items.at(-1)!.kind !== 'word');
    if (start) {
      let m: RegExpExecArray | null;
      if ((m = at(DATE))) { add('date', m[0].length, { text: fullDate(m[1], m[2], m[3]) }); continue; }
      if ((m = at(PARTIAL_DATE))) { add('date', m[0].length, { text: '' }); continue; }
      if ((m = at(TIME)) && !at(RANGE)) { add('word', m[0].length); continue; }
      if ((m = at(/24 ?[hH](?![A-Za-z])/y))) { add('word', m[0].length); continue; }
      if ((m = at(UNIT))) { add('unit', m[0].length); continue; }
      if ((m = at(RANGE) ?? at(LOOSE_RANGE)) && !/[A-Za-z]/.test(s[i + m[0].length] ?? '')) { add('range', m[0].length, { lo: tidy(m[1]), hi: tidy(m[2]) }); continue; }
      if ((m = at(BOUND))) {
        const low = /^(>|≥|»|sup|plus)/i.test(m[1]), n = tidy(m[2]);
        add('bound', m[0].length, { text: (low ? '>' : '<') + n, ...(low ? { lo: n } : { hi: n }), spelled: /^[a-z]/i.test(m[1]), bracketed: /^[(\[]/.test(m[0]) });
        continue;
      }
      const joined = /^\d+(?:\u0001?[.,]\u0001?\d+)/.exec(s.slice(i));
      const len = joined && joined[0].includes('\u0001') ? joined[0].length : (m = at(NUMBER)) ? m[0].length : 0;
      if (len) {
        const rest = s.slice(i + len);
        UNIT.lastIndex = 0;
        // "13,2g/dL" and "12.5H" are numbers; "3A" or "1ere" are not.
        if (!/^[A-Za-zÀ-ÿ²³]/.test(rest) || UNIT.test(rest) || /^[HB](?![A-Za-z])/.test(rest)) { add('num', len, { text: tidy(s.slice(i, i + len).replace(/\u0001/g, '')) }); continue; }
      }
      if ((m = at(QUAL))) { add('qual', m[0].length); continue; }
      if (i > 0 && (m = at(FLAG))) { add('flag', m[0].length); continue; }
    }
    let n = 1;
    while (i + n < s.length && !/[\s(\[:;]/.test(s[i + n])) n++;
    add('word', n);
  }
  return items;
}

/** Split a scanned line into "label + cells" segments (two tables may sit side by side). */
function segments(items: Item[]): Segment[] {
  const out: Segment[] = [];
  let i = 0;
  while (i < items.length) {
    const label: Item[] = [], cells: Item[] = [];
    let gap = false;
    while (i < items.length && (items[i].kind === 'tab' || /^[•·\-–—.*°]+$/.test(items[i].text))) i++;
    for (; i < items.length; i++) {
      const it = items[i], next = items[i + 1];
      if (it.kind === 'tab') {
        // "Bilirubine libre   (calculée)": a trailing piece of the same label.
        if (label.length && next?.kind === 'word' && letters(next.text) >= 3 && !/:$/.test(label.at(-1)!.text) && (next.text.startsWith('(') || !identify(next.text))) continue;
        gap = true;
        break;
      }
      if (!label.length && it.kind !== 'word' && !(it.kind === 'num' && next?.kind === 'word' && letters(next.text) >= 2)) break;
      if (label.length && /:$/.test(label.at(-1)!.text)) { gap = true; break; }
      if (label.length && isNumber(it)) {
        const name = textOf(label), known = identify(name), longer = identify(`${name} ${it.text}`);
        const open = name.split('(').length > name.split(')').length;
        const closes = !next || next.kind === 'tab' || next.kind === 'unit' || next.kind === 'flag';
        if (closes && known && !open && (!longer || longer === known)) break;
      }
      label.push(it);
    }
    for (; i < items.length; i++) {
      const it = items[i];
      if (it.kind === 'word' && letters(it.text) >= 3 && items[i - 1]?.kind === 'tab' && cells.some(isNumber)) break;
      if (it.kind !== 'tab') cells.push(it);
    }
    if (!label.length && !cells.length) break;
    out.push({ label, cells, gap });
  }
  return out;
}

/** Recognise column titles in a line. */
function headsOf(items: Item[]): Head[] {
  const groups: Item[][] = [[]];
  for (const it of items) if (it.kind === 'tab') groups.push([]); else groups.at(-1)!.push(it);
  const heads: Head[] = [];
  for (const g of groups.filter(g => g.length)) {
    const text = fold(textOf(g.filter(x => x.kind !== 'date'))), dates = g.filter(x => x.kind === 'date');
    const x0 = g[0].x0, x1 = g.at(-1)!.x1;
    // "29 10/25" or "1/06": a date title too damaged to be trusted, but still a column.
    const raw = textOf(g), broken = !dates.some(d => d.text) && (dates.length > 0 || /\d\/\d|\/\d{2}/.test(raw)) && /^[\d/ .]{0,12}$/.test(raw) && groups.length > 2;
    if (broken) heads.push({ kind: 'prior', x0, x1 });
    else if (PRIOR_HEAD.test(text)) heads.push({ kind: 'prior', x0, x1, date: dates[0]?.text });
    else if (dates.length && !text.replace(/\b(le|du|au)\b|\d/g, '').trim()) for (const d of dates) heads.push(d.text ? { kind: 'date', x0: d.x0, x1: d.x1, date: d.text } : { kind: 'prior', x0: d.x0, x1: d.x1 });
    else if (REF_HEAD.test(text) && text.length < 45) heads.push({ kind: 'ref', x0, x1 });
    else if (VALUE_HEAD.test(text)) heads.push({ kind: 'value', x0, x1 });
    else if (/^min(i|imum)?$/.test(text)) heads.push({ kind: 'min', x0, x1 });
    else if (/^max(i|imum)?$/.test(text)) heads.push({ kind: 'max', x0, x1 });
    else if (/^unites?$/.test(text)) heads.push({ kind: 'unit', x0, x1 });
  }
  return heads;
}

const away = (a: { x0: number; x1: number }, b: { x0: number; x1: number }) =>
  Math.min(Math.abs(a.x0 - b.x0), Math.abs(a.x1 - b.x1), Math.abs((a.x0 + a.x1 - b.x0 - b.x1) / 2));

/** Tests always given in one unit: used when the unit itself could not be read. */
const USUAL_UNIT: Record<string, [string, number, number]> = { hematocrite: ['%', 10, 80], vgm: ['fL', 50, 150], tcmh: ['pg', 10, 60] };
const PERCENTAGES = new Set([...FORMULA, 'hematocrite', 'tp', 'hba1c', 'cst', 'ccmh']);

/**
 * Rebuild the result table of a document. Two passes: date columns whose title is
 * unreadable on one page are recovered from the same column elsewhere.
 */
export function parseDocument(pages: { words: Word[]; width: number }[]): PageResult {
  const blocks: Columns[] = [];
  let date: string | undefined;
  // Where results are printed on each page, learnt before any doubtful line is judged.
  const spans: Span[][] = pages.map(() => []);
  pages.forEach((p, i) => { date ??= parsePage(p.words, i + 1, p.width, blocks, spans[i]).date; });
  const best = blocks.reduce<Columns>((a, b) => (b.past.length > a.past.length ? b : a), { past: [], fixed: [] });
  const results = pages.flatMap((p, i) => parsePage(p.words, i + 1, p.width, [], spans[i], best, date).results);
  check(results);
  return { results, date, birth: birthDate(pages.flatMap(p => p.words)) };
}

/** Date of birth printed in the patient block, only used to notice that two patients were mixed. */
function birthDate(words: Word[]): string | undefined {
  for (const l of toLines(words)) {
    const m = /(?:\bn[ée]+\s?(?:\(e\))?e?\s?(?:\(e\)\s?)?le|naissance)\D{0,6}(\d{2})[/.-](\d{2})[/.-](\d{4})/i.exec(l.words.map(w => w.text).join(' '));
    if (m && l.words.every(w => w.conf > 0.3)) return fullDate(m[1], m[2], m[3]);
  }
  return undefined;
}

/** Rebuild one page. `seen` collects the dated columns of each table; `recall` is the most complete set. */
function parsePage(words: Word[], page: number, width: number, seen: Columns[], valueSpans: Span[], recall: Columns = { past: [], fixed: [] }, date?: string): PageResult {
  const lines = toLines(words), results: Result[] = [];
  let heads: Head[] = [], headY = -Infinity, sections: { x0: number; text: string }[] = [], rowsSinceHead = false, sampled = date;
  for (const l of sampled ? [] : lines) {
    const m = /(?:pr[ée]l[eèé]v|re[çc]u|du pr)\D{0,25}(\d{2})[/.-](\d{2})[/.-](\d{4}|\d{2})/i.exec(l.words.map(w => w.text).join(' '));
    if (m) { sampled = fullDate(m[1], m[2], m[3]); break; }
  }
  for (const line of lines) {
    const items = scan(line), raw = line.words.map(w => w.text).join(' '), text = fold(raw);
    if (!items.some(i => i.kind !== 'tab')) continue;
    const found = headsOf(items);
    if (found.length && !items.some(i => i.kind === 'range') && !PERSONAL.test(text)) {
      if (rowsSinceHead || line.cy - headY > line.h * 5) heads = [];
      const earlier = [...heads];
      for (const h of found) {
        const above = h.kind === 'date' ? earlier.find(o => (o.kind === 'prior' || o.kind === 'value') && !o.date && away(o, h) < width * 0.07) : undefined;
        if (above) { above.date = h.date; above.x0 = Math.min(above.x0, h.x0); above.x1 = Math.max(above.x1, h.x1); } else if (!h.date || !heads.some(o => o.date === h.date)) heads.push(h);
      }
      const past = heads.filter(h => h.kind === 'prior' || (h.kind === 'date' && h.date !== sampled)).sort((a, b) => a.x0 - b.x0);
      const fixed = heads.filter(h => h.kind === 'value' || h.kind === 'ref' || h.kind === 'unit');
      if (past.every(h => h.date)) seen.push({ past: past.map(h => ({ ...h })), fixed: fixed.map(h => ({ ...h })) });
      const missing = recall.past.filter(r => !past.some(h => h.date === r.date));
      if (past.length === recall.past.length) {
        // Same number of columns: an unreadable date takes its rank, if the readable ones agree.
        if (past.every((h, i) => !h.date || h.date === recall.past[i].date)) past.forEach((h, i) => { h.date = recall.past[i].date; });
      } else if (past.length && past.every(h => h.date)) {
        // A whole title is missing: trust the position only when the other columns did not move.
        const still = past.every(h => recall.past.some(r => r.date === h.date && away(r, h) < width * 0.015));
        if (still) heads.push(...missing.map(r => ({ ...r })));
      } else if (!past.length) {
        // All date titles are unreadable: take those of another table of the report, if the columns that can be read stand at the same place.
        const pairs = fixed.flatMap(h => { const r = recall.fixed.find(o => o.kind === h.kind); return r ? [away(r, h)] : []; });
        if (pairs.length && pairs.every(d => d < width * 0.012)) heads.push(...missing.map(r => ({ ...r })));
      }
      headY = line.cy; rowsSinceHead = false;
      continue;
    }
    let used = false;
    const sectionAt = (seg: Segment) => sections.findLast(x => x.x0 <= (seg.label[0] ?? seg.cells[0]).x0 + width * 0.05)?.text ?? sections[0]?.text ?? '';
    for (const seg of segments(items)) {
      const rows = readSegment(seg, line, { heads, valueSpans, sampled, before: results, page, section: sectionAt(seg), width });
      if (rows.length) { results.push(...rows); used = true; }
    }
    if (used) rowsSinceHead = true;
    else if (!/\d/.test(text) && text.length > 3 && line.words.length < 7 && SECTION.test(text)) {
      // Titles side by side head side-by-side tables.
      sections = [];
      for (const it of items) {
        if (it.kind !== 'tab' && (!sections.length || items[items.indexOf(it) - 1]?.kind === 'tab')) sections.push({ x0: it.x0, text: it.text });
        else if (it.kind !== 'tab') sections.at(-1)!.text += ' ' + it.text;
      }
    }
  }
  return { results, date: sampled };
}

interface Context { heads: Head[]; valueSpans: Span[]; sampled?: string; before: Result[]; page: number; section: string; width: number }

function readSegment(seg: Segment, line: Line, ctx: Context): Result[] {
  const { width } = ctx;
  const name = textOf(seg.label).replace(/^[•·\-–—.*\s]+/, '').replace(/[\s:.…]+$/, '').replace(/\( /g, '(').trim();
  const cells = seg.cells.filter(c => c.kind !== 'date');
  const first = cells.findIndex(isNumber);
  if (first < 0) return [];
  // Prose: real words between the name and the numbers, or several after them.
  const isWord = (c: Item) => c.kind === 'word' && letters(c.text) >= 3;
  if (cells.slice(0, first).some(isWord) || cells.slice(first).filter(isWord).length >= 2) return [];
  const hasLabel = letters(name) >= 1, known = hasLabel ? identify(name) : undefined;
  const above = ctx.before.findLast(r => r.page === ctx.page && r.box.x0 < seg.cells[0].x1 && seg.cells[0].x0 - r.box.x0 < width * 0.75 && line.cy - r.box.y1 < line.h * 2.2);
  // A method name ("Colorimétrie cobas c") printed under the test, level with the value in the second unit.
  const firstUnit = cells.find(c => c.kind === 'unit');
  const isSecond = !!above && !!firstUnit && !known && (pairedUnits(above.id, above.unit, cleanUnit(firstUnit.text)) || (!above.unit && !!partnerUnit(above.id, cleanUnit(firstUnit.text))));
  if (hasLabel && !known && !isSecond && (NOT_A_TEST.test(fold(name)) || !seg.gap)) return [];
  if (fold(name).split(' ').length > 10) return [];

  // A percent sign is often misread as a lone digit glued to the value: "8.3 8   0.56".
  cells.forEach((c, i) => {
    const prev = cells[i - 1]?.kind === 'flag' ? cells[i - 2] : cells[i - 1];
    if (known && PERCENTAGES.has(known.id) && c.kind === 'num' && /^[0-9]$/.test(c.text) && prev?.kind === 'num' && prev.text.includes(',') && i < cells.length - 1 && c.x1 - c.x0 < line.h && c.x0 - prev.x1 < line.h * 5) cells[i] = { ...c, kind: 'unit', text: '%' };
  });

  // Units belong to the number they follow.
  const values: Item[] = [], units: Item[] = [];
  let last: Item | undefined;
  for (const c of cells) {
    if (c.kind === 'unit') { units.push(c); if (last && !last.unit && !last.spelled && last.kind !== 'range') last.unit = c.text; last = undefined; }
    else if (isNumber(c)) { values.push(c); last = c; }
  }

  const cols = ctx.heads.filter(h => h.kind !== 'unit');
  const dated = cols.filter(h => h.kind === 'date').sort((a, b) => dateKey(b.date!).localeCompare(dateKey(a.date!)));
  const current = cols.find(h => h.kind === 'value') ?? dated.find(h => h.date === ctx.sampled) ?? (ctx.sampled || cols.some(h => h.kind === 'prior') ? undefined : dated[0]);
  const columnOf = (v: Item): Head | undefined => {
    let best: Head | undefined, d = width * 0.075;
    for (const h of cols) { const a = away(v, h); if (a < d) { d = a; best = h; } }
    return best;
  };
  const isPrior = (h: Head | undefined) => !!h && h !== current && (h.kind === 'prior' || h.kind === 'date');

  let value: Item | undefined, percent: Item | undefined, lo = '', hi = '', hasRef = false;
  const strays: Item[] = [];
  const priors: Prior[] = [];
  const setRef = (a = '', b = '') => { if (!hasRef) { lo = a; hi = b; hasRef = true; } };
  // A limit standing alone, with nothing telling which column it is in, may be the reference value.
  let ambiguous = false;
  const undated = () => { const n = priors.filter(p => p.date.startsWith(UNDATED)).length; return n ? `${UNDATED} ${n + 1}` : UNDATED; };
  const addPrior = (v: Item, h?: Head) => priors.push({ date: h?.date ?? undated(), value: v.text, conf: v.conf, box: { x0: v.x0, x1: v.x1, y0: line.y0, y1: line.y1 } });
  values.forEach((v, i) => {
    const h = columnOf(v), next = values[i + 1];
    if (v.kind === 'range') return setRef(v.lo, v.hi);
    // "< 34" may be a result or a limit. Alone on its line and outside the results column, it is the limit:
    // the result itself was not read, and must not be replaced by the reference value.
    const alone = v.kind === 'bound' && !value && !values.slice(i + 1).some(o => o.kind === 'bound' || o.kind === 'range');
    const misplaced = ctx.valueSpans.length > 0 && !ctx.valueSpans.some(s => away(s, v) < width * 0.06);
    if (v.kind === 'bound' && !value && (v.bracketed || (alone && h !== current) || (alone && misplaced))) return setRef(v.lo, v.hi);
    if (v.kind === 'bound' && (v.spelled || h?.kind === 'ref' || (value && !isPrior(h)))) return setRef(v.lo, v.hi);
    if (h?.kind === 'min') { lo = v.text; hasRef = true; return; }
    if (h?.kind === 'max') { hi = v.text; hasRef = true; return; }
    if (isPrior(h) && (value || hasRef || percent || current)) {
      // Two values under one title: the title of the neighbouring column was not read.
      const rival = priors.find(p => p.date === h!.date && p.box);
      if (!rival) return addPrior(v, h);
      if (away(rival.box!, h!) > away(v, h!)) { rival.date = undated(); return addPrior(v, h); }
      return addPrior(v);
    }
    // Lone numbers in the reference column: a range whose dash or comma was misread.
    if (v.kind === 'num' && h?.kind === 'ref' && (value || values.slice(i + 1).some(o => columnOf(o) === current))) { strays.push(v); return; }
    if (!value) {
      const counted = next && next.kind === 'num' && next.unit !== '%' && !isPrior(columnOf(next));
      if (v.kind === 'bound' && alone && !current && !ctx.valueSpans.length) ambiguous = true;
      const pair = known && FORMULA.has(known.id) && !percent && counted && (v.unit === '%' || (!v.unit && !!next.unit));
      if (pair) percent = v; else value = v;
      return;
    }
    addPrior(v, cols.find(c => isPrior(c) && !priors.some(p => p.date === c.date)));
  });
  const digits = (s: string) => s.split(',')[1]?.length ?? 0;
  if (strays.length === 2 && digits(strays[0].text) === digits(strays[1].text)) setRef(strays[0].text, strays[1].text);
  const lostRef = strays.length > 0 && !hasRef;
  // TypeScript cannot see assignments made inside the callback above.
  const val = value as Item | undefined, pct = percent as Item | undefined;
  if (!val && !pct && !(known && (hasRef || (priors.length && current)))) return [];
  if (val && val.kind === 'num') { ctx.valueSpans.push({ x0: val.x0, x1: val.x1 }); }

  const all = [...seg.label, ...seg.cells];
  const box: Box = { x0: Math.min(...all.map(i => i.x0)), x1: Math.max(...all.map(i => i.x1)), y0: line.y0, y1: line.y1 };
  let unit = cleanUnit(val?.unit ?? units.find(u => !pct || u.text !== '%')?.text ?? '');
  const usual = known && USUAL_UNIT[known.id], size = toNumber(val?.text ?? '');
  if (!unit && usual && size > usual[1] && size < usual[2]) unit = usual[0];
  // "µ" is often read "p"; picograms per litre only make sense for a few hormones.
  if (unit === 'pg/L' && known && known.group !== 'Hormones et vitamines') unit = 'µg/L';
  const make = (id: string, label: string, v: Item | undefined, u: string): Result =>
    ({ id, label, value: v?.text ?? '', unit: u, lo: '', hi: '', priors: [], page: ctx.page, section: ctx.section, conf: v?.conf ?? 1, box, flag: '', warnings: [] });

  if (!hasLabel || isSecond) {
    const up = above;
    if (up && val && !up.unit) up.unit = partnerUnit(up.id, unit);
    if (!up || !val || val.kind === 'qual' || !pairedUnits(up.id, up.unit, unit)) return [];
    return [{ ...make(up.id, up.label, val, unit), lo, hi, priors, box: { ...box, x0: Math.min(up.box.x0, box.x0) } }];
  }
  if (!known && !hasRef && (!units.length || val?.kind === 'qual')) return [];
  const urine = /urin|ecbu|cytobact/.test(fold(ctx.section)) && !/urie$/.test(known?.id ?? '');
  const id = known ? (urine ? 'urine:' : '') + known.id : 'x:' + fold(name);
  const out: Result[] = [];
  if (pct) out.push({ ...make(id, name, pct, '%'), warnings: pct.unit === '%' ? [] : ['Signe % non lu'] });
  if (val || !pct) out.push({ ...make(id, name, val, unit), lo, hi, priors, warnings: [...(val ? [] : ['Résultat absent ou non lu']), ...(lostRef ? ['Norme non lue'] : []), ...(ambiguous ? ['Résultat ou norme ?'] : [])] });
  return out;
}

/** Canonical spelling of a unit, repairing usual OCR slips (g/I, umol/l...). */
export function cleanUnit(u: string): string {
  let t = u.replace(/\s+/g, '').replace(/μ/g, 'µ').replace(/\/[lI1i|]$/, '/L').replace(/\/(m|d|µ|c)[lI1i|]$/, '/$1L');
  t = t.replace(/^u(?=mol|g\/|[3³])/, 'µ').replace(/mm3$/, 'mm³').replace(/^µ3$/, 'µ³').replace(/100ml$/, '100mL');
  if (/^m[lL]\/mi?n\/1/.test(t)) return 'mL/min/1,73m²';
  if (/^m[lL]\/mi?n$/.test(t)) return 'mL/min';
  if (/^f[lLI]$/.test(t)) return 'fL';
  if (/^(T[AI1l]?L|TA)$/.test(t)) return 'T/L';
  if (/^[mµn]?(g|mol)L$/.test(t)) return t.replace(/L$/, '/L');
  if (/^G[AI1l]?L$/.test(t)) return 'G/L';
  if (/^U[AI1l]?[LI]$/.test(t)) return 'U/L';
  if (t === '9/L') return 'g/L';
  if (/^[mµ]mo[l1]?1?\/[lLI1]$/.test(t)) return `${t[0]}mol/L`;
  if (/^(x?10[\^*]?[9⁹]|giga)\/L$/i.test(t)) return 'G/L';
  if (/^(x?10[\^*]?12|t[ée]ra)\/L$/i.test(t)) return 'T/L';
  return t;
}
