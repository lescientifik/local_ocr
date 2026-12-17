/** Words and units printed on French lab reports. A label read exactly as one of these needs no second opinion; anything else does. */
import { CATALOG, fold } from '../catalog.ts';

const UNITS = new Set(
  ('% fL fl pg mm sec s mm/h ml/mn mL/mn ml/min mL/min /mm3 /mm³ Giga/L Téra/L Giga/l Téra/l G/L T/L G/l T/l mEq/L mEq/l mg/g mg/mmol g/mol ' +
    ['g', 'mg', 'µg', 'ng', 'pg', 'mol', 'mmol', 'µmol', 'nmol', 'pmol', 'U', 'UI', 'mU', 'mUI', 'kU', 'kUI', 'µU', 'µUI', 'µkat'].flatMap(u => ['L', 'l', 'dL', 'dl', 'mL', 'ml'].map(v => `${u}/${v}`)).join(' ')).split(' '),
);
const HEADINGS = `resultat resultats resultats actuels unite unites norme normes normales valeur valeurs usuelles usuelle reference references de ref intervalle analyse analyses examen examens parametre parametres dosage
  anteriorite anteriorites anterieur anterieurs anterieure precedent precedents min max mini maxi hematologie biochimie hormonologie hemostase coagulation immunologie serologie bacteriologie microbiologie
  endocrinologie enzymologie proteines lipides ionogramme bilan hepatique renal martial lipidique inflammatoire thyroidien sanguin numeration formule globulaire leucocytaire sang urines urine serum plasma
  marqueurs tumoraux vitamines total totale libre directe indirecte conjuguee calcule calculee corrigee page laboratoire docteur madame monsieur medecin prescripteur patient dossier demande edite valide le la les du des et en a`;
const KNOWN = new Set([...CATALOG.flatMap(a => a.syn), ...HEADINGS.split(/\s+/)].flatMap(s => s.split(' ')).filter(w => !/\d/.test(w)));

/** The text holds no digit and every word is known, or it is exactly a unit. */
export function familiar(text: string): boolean {
  const t = text.trim().replaceAll('μ', 'µ');
  if (UNITS.has(t)) return true;
  // Capital or word start, so that a unit that lost its slash ("gl", "UL") is never taken for a word.
  return !/\d/.test(t) && /^[A-ZÀ-Ý][\p{L} .'()-]{2,}$/u.test(t) && fold(t).split(' ').every(w => KNOWN.has(w));
}
