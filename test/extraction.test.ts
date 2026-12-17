// What a reader of a lab report expects from the extraction, whatever the code behind it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { identify } from '../src/catalog.ts';
import { parseDocument } from '../src/parse.ts';
import { merge, preselect, toText, type CopyOptions } from '../src/report.ts';
import type { Result, Word } from '../src/types.ts';

const COLUMNS = [100, 620, 820, 1000, 1300, 1480];
/** Lay text out as a printed page: one string per line, cells separated by "|", one cell per column. */
function page(...lines: string[]): { words: Word[]; width: number } {
  const words = lines.flatMap((line, row) => line.split('|').flatMap((cell, col) => {
    let x = COLUMNS[col];
    return cell.trim().split(' ').filter(Boolean).map(text => {
      const w: Word = { text, conf: 0.99, x0: x, x1: x + text.length * 14, y0: 100 + row * 45, y1: 130 + row * 45 };
      x = w.x1 + 8;
      return w;
    });
  }));
  return { words, width: 1654 };
}
const read = (...lines: string[]) => parseDocument([page(...lines)]).results;
const brief = (r: Result) => [r.id, r.value, r.unit, r.lo, r.hi];

test('reads value, unit, norm and dated previous value of an ordinary line', () => {
  const [r] = read('Prélevé le 22/07/2026', '|Résultat|Unité|Valeurs de référence|20/12/2025', 'Hémoglobine|12.3|g/dL|13,4 à 16,7|11,0');
  assert.deepEqual(brief(r), ['hemoglobine', '12,3', 'g/dL', '13,4', '16,7']);
  assert.deepEqual(r.priors.map(p => [p.date, p.value]), [['20/12/2025', '11,0']]);
  assert.equal(r.flag, 'B');
});

test('keeps one column per previous date', () => {
  const [r] = read('Prélevé le 22/07/2026', 'Analyse|22/07/26|Normes||20/12/25|01/06/25', 'Sodium (Na)|139|136 - 145||141|138');
  assert.equal(r.value, '139');
  assert.deepEqual(r.priors.map(p => [p.date, p.value]), [['20/12/2025', '141'], ['01/06/2025', '138']]);
});

test('reads norms printed before the result', () => {
  const [r] = read('Analyses|Valeurs usuelles|Résultats|Unités', 'CRP|Inférieur à 5,0|48,7|mg/L');
  assert.deepEqual(brief(r), ['crp', '48,7', 'mg/L', '', '5,0']);
});

test('separates percentage and absolute count of the white cell formula', () => {
  const rs = read('|Résultat|Unité|Valeurs de référence', 'Leucocytes|6 000|/mm3|4 000 à 10 000', 'Polynucléaires neutrophiles ... 60,0 %|3 600|/mm3|2 000 à 7 500');
  assert.deepEqual(rs.map(r => [r.id, r.value, r.unit]), [['leucocytes', '6 000', '/mm³'], ['neutrophiles', '60,0', '%'], ['neutrophiles', '3 600', '/mm³']]);
  assert.ok(rs.every(r => !r.warnings.length));
});

test('attaches the second unit to its test even when the method is printed on that line', () => {
  const rs = read('Cholestérol|1,85|g/l|< 2,00', 'Colorimétrie enzymatique Roche|4,8|mmol/l|< 5,2');
  assert.deepEqual(rs.map(brief), [['cholesterol', '1,85', 'g/L', '', '2,00'], ['cholesterol', '4,8', 'mmol/L', '', '5,2']]);
});

test('never shows the norm as the result when the result was not read', () => {
  const rs = read('Sodium|139|mmol/L|136 - 145', 'DFG (CKD-EPI)||mL/min/1,73m²|> 60', 'Potassium|4,1|mmol/L|3,5 - 5,1');
  const dfg = rs.find(r => r.id === 'dfg')!;
  assert.equal(dfg.value, '');
  assert.equal(dfg.lo, '60');
  assert.ok(dfg.warnings.length, 'the missing result must be pointed out');
});

test('keeps results that are themselves below the detection limit', () => {
  const [r] = read('|Résultat|Unité|Valeurs de référence', 'PSA total|< 0,01|ng/mL|< 4,00');
  assert.deepEqual(brief(r), ['psa', '<0,01', 'ng/mL', '', '4,00']);
});

test('ignores interpretation text, patient details and addresses', () => {
  assert.deepEqual(read('Tél. 01 99 00 12 34', 'Né(e) le 27/05/1948 - 75 ans', 'Vitamine D : carence < 12 ng/mL ; insuffisance de 12 à 30 ng/mL.', 'Un rapport inférieur à 15 % est en faveur d\'un cancer'), []);
});

test('recovers an unreadable date title from another page of the same report', () => {
  const head = 'Prélevé le 22/07/2026', table = (title: string, line: string) => page(head, `|Résultat|Unité|Normes|${title}`, line);
  const { results } = parseDocument([table('20/12/2025|01/06/2025', 'Sodium|139|mmol/L|136 - 145|141|138'), table('20/1 /2|01/06/2025', 'Potassium|4,1|mmol/L|3,5 - 5,1|4,4|4,0')]);
  assert.deepEqual(results[1].priors.map(p => p.date), ['20/12/2025', '01/06/2025']);
});

test('points out numbers that contradict each other', () => {
  const missingComma = read('|Résultat|Unité|Valeurs de référence', 'Hémoglobine|123|g/dL|13,4 à 16,7')[0];
  assert.match(missingComma.warnings.join(), /Virgule/);
  const units = read('Créatinine|9,2|mg/L|7,2 à 12,5', '|181|µmol/L|64 à 111');
  assert.ok(units.every(r => r.warnings.some(w => /deux unités/.test(w))));
});

test('recognises French names, abbreviations and slightly misread labels', () => {
  const expected = { 'Globules blancs': 'leucocytes', 'T.C.M.H.': 'tcmh', 'SGOT (ASAT)': 'asat', 'Antigène prostatique spécifique (PSA)': 'psa', 'PSA libre': 'psa_libre', 'Kaliémie': 'potassium', 'CA 19-9': 'ca199', 'Hémoglobine glyquée (HbA1c)': 'hba1c', 'Phosphatases alcalnes': 'pal', 'Lymphocvtes': 'lymphocytes' };
  for (const [label, id] of Object.entries(expected)) assert.equal(identify(label)?.id, id, label);
  assert.equal(identify('Prescripteur'), undefined);
});

const OPTIONS: CopyOptions = { format: 'compact', units: 'premiere', withDate: true, withNorms: false, withPriors: false, markAbnormal: false };
const doc = (date: string, ...lines: string[]) => parseDocument([page(`Prélevé le ${date}`, ...lines)]);

test('older documents of the patient become previous values of the latest one', () => {
  const r = merge([doc('01/02/2026', 'Créatinine|9,0|mg/L|7,2 à 12,5'), doc('22/07/2026', 'Créatinine|11,4|mg/L|7,2 à 12,5')]);
  assert.equal(r.date, '22/07/2026');
  assert.deepEqual(r.rows.map(x => [x.value, x.priors.map(p => [p.date, p.value])]), [['11,4', [['01/02/2026', '9,0']]]]);
});

test('copies the favourites on one line, once per test, with the chosen unit', () => {
  const r = merge([doc('22/07/2026', 'Hémoglobine|12,3|g/dL|13,4 à 16,7', 'Sodium|139|mmol/L|136 à 145', 'Créatinine|9,2|mg/L|7,2 à 12,5', '|81|µmol/L|64 à 111')]);
  const copy = (o: Partial<CopyOptions>) => { const all = { ...OPTIONS, ...o }, keys = preselect(r.rows, ['hemoglobine', 'creatinine'], all.units); return toText(r, r.rows.filter(x => keys.has(x.key)), all); };
  assert.equal(copy({}), 'Bio du 22/07/2026 : Hb 12,3 g/dL ; Créat 9,2 mg/L');
  assert.equal(copy({ units: 'seconde', withDate: false, markAbnormal: true }), 'Hb 12,3 g/dL ↓ ; Créat 81 µmol/L');
  assert.equal(copy({ format: 'tableau', withNorms: true }).split('\n')[1], 'Hémoglobine\t12,3\tg/dL\t13,4 – 16,7');
});
