import type { Result } from './types.ts';

/** Below this recognition confidence a number is shown as doubtful. */
export const DOUBT = 0.6;

export const toNumber = (n: string): number => (/\d/.test(n) ? Number(n.replace(/[<>≤≥\s]/g, '').replace(',', '.')) : NaN);
const decimals = (s: string): number => s.split(',')[1]?.length ?? 0;

/** Conversion factors between the two units commonly printed for one test. */
const FACTORS: Record<string, [string, string, number]> = {
  glycemie: ['g/L', 'mmol/L', 5.551],
  uree: ['g/L', 'mmol/L', 16.65],
  creatinine: ['mg/L', 'µmol/L', 8.85],
  calcium: ['mg/L', 'mmol/L', 0.02495],
  bilirubine_totale: ['mg/L', 'µmol/L', 1.71],
  bilirubine_conjuguee: ['mg/L', 'µmol/L', 1.71],
  bilirubine_libre: ['mg/L', 'µmol/L', 1.71],
  cholesterol: ['g/L', 'mmol/L', 2.586],
  hdl: ['g/L', 'mmol/L', 2.586],
  ldl: ['g/L', 'mmol/L', 2.586],
  triglycerides: ['g/L', 'mmol/L', 1.143],
  phosphore: ['mg/L', 'mmol/L', 0.0323],
  magnesium: ['mg/L', 'mmol/L', 0.0411],
  acide_urique: ['mg/L', 'µmol/L', 5.948],
  vitamine_d: ['ng/mL', 'nmol/L', 2.496],
  testosterone: ['ng/mL', 'nmol/L', 3.467],
  t4l: ['ng/L', 'pmol/L', 1.287],
  t3l: ['ng/L', 'pmol/L', 1.536],
  vitamine_b12: ['ng/L', 'pmol/L', 0.738],
};

/** Units that can follow a value; anything else suggests that two lines were mixed up. */
const EXPECTED: Record<string, RegExp> = {
  hematies: /^(T\/L|\/mm³|.*(mm³|µL))$/, hemoglobine: /^(g\/(dL|100mL|L)|mmol\/L)$/, hematocrite: /^(%|L\/L)$/, vgm: /^(fL|µ³)$/, tcmh: /^pg$/,
  ccmh: /^(g\/(dL|100mL|L)|%)$/, leucocytes: /^(G\/L|.*(mm³|µL))$/, plaquettes: /^(G\/L|.*(mm³|µL))$/, sodium: /^(mmol|mEq)\/L$/, potassium: /^(mmol|mEq)\/L$/,
};

/** True when a test is usually printed in both of these units. */
export function pairedUnits(id: string, u: string, v: string): boolean {
  const f = FACTORS[id];
  return !!f && u !== v && f.slice(0, 2).includes(u) && f.slice(0, 2).includes(v);
}
/** The other unit usually printed next to `u`, or "" when there is none. */
export function partnerUnit(id: string, u: string): string {
  const f = FACTORS[id];
  return f?.[0] === u ? f[1] : f?.[1] === u ? f[0] : '';
}
const COUNTS = ['neutrophiles', 'eosinophiles', 'basophiles', 'lymphocytes', 'monocytes'];

/** Set the high/low flag and warn when a number is doubtful or contradicts another one. */
export function check(rs: Result[]): void {
  const warn = (r: Result, w: string) => { if (!r.warnings.includes(w)) r.warnings.push(w); };
  for (const r of rs) {
    const v = toNumber(r.value), lo = toNumber(r.lo), hi = toNumber(r.hi);
    r.flag = v > hi ? 'H' : v < lo ? 'B' : '';
    if (r.value && r.conf < DOUBT) warn(r, 'Lecture incertaine');
    const printed = Math.max(decimals(r.lo), decimals(r.hi));
    if (printed > 0 && decimals(r.value) > printed) warn(r, 'Chiffre peut-être en trop');
    if (lo >= hi) warn(r, 'Norme à vérifier');
    if (r.value && r.unit && EXPECTED[r.id] && !EXPECTED[r.id].test(r.unit)) warn(r, 'Unité inattendue');
    const expectsComma = Math.max(decimals(r.lo), decimals(r.hi), ...r.priors.map(p => decimals(p.value))) > 0;
    if (r.value && !decimals(r.value) && expectsComma && (v > 4 * hi || r.priors.some(p => v > 4 * toNumber(p.value)))) warn(r, 'Virgule peut-être manquante');
    for (const p of r.priors) {
      const q = toNumber(p.value);
      if (v > 0 && q > 0 && Math.max(v / q, q / v) > 5) warn(r, 'Très différent de la valeur antérieure');
      if (p.conf < DOUBT) warn(r, 'Antériorité : lecture incertaine');
    }
  }
  const find = (id: string, unit: string) => rs.find(r => r.id === id && r.value && r.unit === unit);
  const leuco = rs.find(r => r.id === 'leucocytes' && r.value);
  for (const id of COUNTS) {
    const pct = find(id, '%'), count = leuco && find(id, leuco.unit);
    if (!leuco || !pct || !count) continue;
    const want = (toNumber(pct.value) / 100) * toNumber(leuco.value), step = 10 ** -decimals(count.value);
    // Labs round both numbers, and round /mm³ counts to the nearest ten.
    if (Math.abs(want - toNumber(count.value)) > want * 0.06 + 1.1 * step + (leuco.unit === 'G/L' ? 0 : 10)) {
      warn(count, 'Incohérent avec le % et les leucocytes');
      warn(pct, 'Incohérent avec la valeur absolue');
    }
  }
  for (const [id, [a, b, k]] of Object.entries(FACTORS)) {
    const first = find(id, a), second = find(id, b);
    if (!first || !second) continue;
    const y = toNumber(second.value), tolerance = 0.04 * y + 0.6 * k * 10 ** -decimals(first.value) + 0.6 * 10 ** -decimals(second.value);
    if (Math.abs(toNumber(first.value) * k - y) > tolerance) for (const r of [first, second]) warn(r, 'Les deux unités ne concordent pas');
  }
}
