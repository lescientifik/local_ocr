/** Merge the documents of one patient into a single table, and turn chosen rows into text. */
import { BY_ID } from './catalog.ts';
import { check } from './check.ts';
import { dateKey, FORMULA, UNDATED, type PageResult } from './parse.ts';
import type { Result } from './types.ts';

export interface Row extends Result { key: string; date: string; doc: number; edited?: boolean }
export interface Report { rows: Row[]; date: string; dates: string[]; births: string[] }

export const isUndated = (d: string): boolean => d.startsWith(UNDATED);

/** Newest document first; older documents feed the previous-values columns. */
export function merge(docs: PageResult[]): Report {
  const order = docs.map((d, doc) => ({ ...d, doc })).sort((a, b) => dateKey(b.date ?? '').localeCompare(dateKey(a.date ?? '')));
  const date = order[0]?.date ?? '', rows: Row[] = [];
  for (const d of order) for (const r of d.results) {
    const same = rows.find(o => o.id === r.id && o.unit === r.unit && (o.doc !== d.doc || (o.value === r.value && o.page !== r.page)));
    const own = d.date ?? date;
    if (!same) { rows.push({ ...r, priors: [...r.priors], warnings: [...r.warnings], key: `${d.doc}-${rows.length}`, date: own, doc: d.doc }); continue; }
    const add = (when: string, value: string, conf: number) => {
      if (value && when !== same.date && !same.priors.some(p => p.date === when || (isUndated(when) && p.value === value))) same.priors.push({ date: when, value, conf });
    };
    add(own, r.value, r.conf);
    for (const p of r.priors) add(p.date, p.value, p.conf);
    if (own === same.date && r.value && same.value && r.value !== same.value) same.warnings.push(`Autre valeur lue à la même date : ${r.value}`);
    if (!same.value && own === same.date && r.value) Object.assign(same, { value: r.value, conf: r.conf, box: r.box, page: r.page, warnings: [...r.warnings] });
    if (!same.lo && !same.hi) { same.lo = r.lo; same.hi = r.hi; }
  }
  // A result found only in an older document is a previous value, not a current one.
  for (const r of rows) if (r.date && date && r.date !== date) { r.priors.push({ date: r.date, value: r.value, conf: r.conf, box: r.box }); r.value = ''; r.flag = ''; }
  check(rows);
  const dates = [...new Set(rows.flatMap(r => r.priors.map(p => p.date)))].sort((a, b) => (isUndated(a) || isUndated(b) ? Number(isUndated(a)) - Number(isUndated(b)) || a.localeCompare(b) : dateKey(b).localeCompare(dateKey(a))));
  return { rows, date, dates, births: [...new Set(docs.flatMap(d => d.birth ?? []))] };
}

export interface CopyOptions {
  format: 'compact' | 'lignes' | 'tableau';
  units: 'premiere' | 'seconde' | 'toutes';
  withDate: boolean;
  withNorms: boolean;
  withPriors: boolean;
  markAbnormal: boolean;
}

/** Rows ticked automatically: favourites, one unit per test, counts rather than percentages. */
export function preselect(rows: Row[], favourites: string[], units: CopyOptions['units']): Set<string> {
  const chosen = new Set<string>();
  for (const id of favourites) {
    let mine = rows.filter(r => r.id === id && r.value);
    if (FORMULA.has(id) && mine.some(r => r.unit !== '%')) mine = mine.filter(r => r.unit !== '%');
    const pick = units === 'toutes' ? mine : units === 'seconde' ? mine.slice(1, 2).concat(mine.slice(1, 2).length ? [] : mine.slice(0, 1)) : mine.slice(0, 1);
    for (const r of pick) chosen.add(r.key);
  }
  return chosen;
}

export const shortName = (r: Result): string => (r.id.startsWith('urine:') ? 'U. ' : '') + (BY_ID.get(r.id.replace('urine:', ''))?.short ?? r.label);
export const norms = (r: Result): string => (r.lo && r.hi ? `${r.lo} – ${r.hi}` : r.hi ? `< ${r.hi}` : r.lo ? `> ${r.lo}` : '');
const shortDate = (d: string) => d.replace(/\/20(\d\d)$/, '/$1');

export function toText(report: Report, rows: Row[], o: CopyOptions): string {
  const kept = rows.filter(r => r.value), mark = (r: Row) => (o.markAbnormal && r.flag ? (r.flag === 'H' ? ' ↑' : ' ↓') : '');
  const value = (r: Row) => `${r.value}${r.unit === '%' ? ' %' : r.unit ? ' ' + r.unit : ''}${mark(r)}`;
  const past = (r: Row) => r.priors.filter(p => p.value);
  if (!kept.length) return '';
  if (o.format === 'tableau') {
    const dates = o.withPriors ? report.dates.filter(d => kept.some(r => r.priors.some(p => p.date === d))) : [];
    const head = ['Analyse', report.date || 'Résultat', 'Unité', ...(o.withNorms ? ['Normes'] : []), ...dates];
    return [head, ...kept.map(r => [BY_ID.get(r.id)?.name ?? r.label, r.value + mark(r), r.unit, ...(o.withNorms ? [norms(r)] : []), ...dates.map(d => r.priors.find(p => p.date === d)?.value ?? '')])].map(l => l.join('\t')).join('\n');
  }
  const one = (r: Row, name: string, sep: string) => {
    const extra = [o.withNorms && norms(r) ? `N : ${norms(r)}` : '', o.withPriors && past(r).length ? past(r).map(p => `${p.value}${isUndated(p.date) ? ' antérieurement' : ` le ${shortDate(p.date)}`}`).join(', ') : ''].filter(Boolean);
    return `${name}${sep}${value(r)}${extra.length ? ` (${extra.join(' ; ')})` : ''}`;
  };
  const date = o.withDate && report.date ? `Bio du ${report.date} : ` : '';
  if (o.format === 'compact') return date + kept.map(r => one(r, shortName(r), ' ')).join(' ; ');
  return [...(date ? [date.trim()] : []), ...kept.map(r => one(r, BY_ID.get(r.id)?.name ?? r.label, ' : '))].join('\n');
}
