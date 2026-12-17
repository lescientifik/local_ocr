// The judge of quality: one document's recognised words against its truth, number by number and row by row.
import { cleanUnit, parseDocument } from '../src/parse.ts';
import type { Result, Word } from '../src/types.ts';

export interface TruthRow { id: string; label: string; value: string; unit: string; lo: string; hi: string; priors: Record<string, string>; page: number }
export interface Truth { profile: string; style: string; rows: TruthRow[] }
export type Status = 'juste' | 'muet' | 'signalé' | 'absent';
export interface RowVerdict { label: string; page: number; status: Status; warned: boolean; unit: boolean; range: boolean; priors: boolean[]; notes: string[] }
export interface Verdict { rows: RowVerdict[]; extra: Result[]; numbers: { page: number; text: string; found: boolean }[] }

const norm = (s: string) => s.replace(/\s/g, '').replace('.', ',');
const full = (d: string) => d.replace(/\/(\d\d)$/, '/20$1');
const unitKey = (u: string) => cleanUnit(u).toLowerCase();
export const group = (t: Truth): string => (t.style === 'reel' ? (t.profile === 'bureau' ? 'RÉEL bureau' : 'RÉEL extrême') : t.style);

/** Printed numbers of the table (values, limits, previous results) present in the recognised text, page by page. */
function numbers(pages: { words: Word[] }[], rows: TruthRow[]): Verdict['numbers'] {
  const bags = pages.map(p => {
    const bag = new Map<string, number>();
    for (const [m] of p.words.map(w => w.text).join(' ').replace(/,/g, '.').matchAll(/\d+(?:\.\d+)?/g)) bag.set(m, (bag.get(m) ?? 0) + 1);
    return bag;
  });
  return rows.flatMap(r => [r.value, r.lo, r.hi, ...Object.values(r.priors)].filter(Boolean).flatMap(v => v.replace(/[<>]/g, '').split(' ')).map(text => {
    const bag = bags[r.page - 1], key = text.replace(/,/g, '.'), left = bag?.get(key) ?? 0;
    if (left) bag!.set(key, left - 1);
    return { page: r.page, text, found: left > 0 };
  }));
}

export function judge(pages: { words: Word[] }[], truth: Truth): Verdict {
  const left = new Set(parseDocument(pages.map(p => ({ words: p.words, width: 1654 }))).results);
  const rows = truth.rows.map((t): RowVerdict => {
    const same = [...left].filter(r => r.id === t.id && r.page === t.page);
    const r = same.find(r => norm(r.value) === norm(t.value)) ?? same.find(r => unitKey(r.unit) === unitKey(t.unit));
    const v: RowVerdict = { label: t.label, page: t.page, status: 'absent', warned: false, unit: false, range: false, priors: Object.keys(t.priors).map(() => false), notes: [] };
    if (!r) { v.notes.push(`ABSENT  ${t.label} = ${t.value} ${t.unit}`); return v; }
    left.delete(r);
    v.warned = r.warnings.length > 0;
    if (norm(r.value) === norm(t.value)) { v.status = 'juste'; if (v.warned) v.notes.push(`alerte  ${t.label} ${t.value}: ${r.warnings}`); } else {
      v.status = v.warned ? 'signalé' : 'muet';
      v.notes.push(`FAUX${v.warned ? ' signalé' : ' MUET'}  ${t.label}: lu ${r.value}, vrai ${t.value}`);
    }
    v.unit = unitKey(r.unit) === unitKey(t.unit);
    if (!v.unit) v.notes.push(`unité   ${t.label}: lu "${r.unit}", vrai "${t.unit}"`);
    v.range = norm(r.lo) === norm(t.lo) && norm(r.hi) === norm(t.hi);
    if (!v.range) v.notes.push(`norme   ${t.label}: lu ${r.lo}..${r.hi}, vrai ${t.lo}..${t.hi}`);
    v.priors = Object.entries(t.priors).map(([d, value]) => {
      const p = r.priors.find(p => p.date === full(d)), ok = !!p && norm(p.value) === norm(value);
      if (!ok) v.notes.push(`antér.  ${t.label}: lu ${JSON.stringify(r.priors.map(p => [p.date, p.value]))}, vrai ${full(d)} ${value}`);
      return ok;
    });
    return v;
  });
  return { rows, extra: [...left], numbers: numbers(pages, truth.rows) };
}
