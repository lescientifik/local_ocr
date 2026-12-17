/** Known analytes: id, short name for compact copy, full name, group, synonyms (accent- and case-insensitive). */
export interface Analyte { id: string; short: string; name: string; group: string; syn: string[] }

const T = (group: string, rows: [string, string, string, string][]): Analyte[] =>
  rows.map(([id, short, name, syn]) => ({ id, short, name, group, syn: [name, ...syn.split('|').filter(Boolean)].map(fold) }));

export function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/œ/g, 'oe')
    .replace(/(?<=\b[a-z])\.(?=[a-z]\b)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

export const CATALOG: Analyte[] = [
  ...T('NFS', [
    ['hematies', 'GR', 'Hématies', 'globules rouges|erythrocytes|numeration globulaire|numeration erythrocytaire'],
    ['hemoglobine', 'Hb', 'Hémoglobine', 'hb|taux d hemoglobine'],
    ['hematocrite', 'Ht', 'Hématocrite', 'hte|hct'],
    ['vgm', 'VGM', 'VGM', 'volume globulaire moyen|vol globulaire moyen'],
    ['tcmh', 'TCMH', 'TCMH', 'tgmh|teneur corpusculaire moyenne|teneur globulaire moyenne|teneur corp moy hb'],
    ['ccmh', 'CCMH', 'CCMH', 'cgmh|concentration corpusculaire moyenne|concentration globulaire moyenne|conc corp moy hb'],
    ['idr', 'IDR', 'IDR', 'rdw|indice de distribution des globules rouges|indice de distribution erythrocytaire|indice d anisocytose'],
    ['leucocytes', 'GB', 'Leucocytes', 'globules blancs|numeration leucocytaire'],
    ['neutrophiles', 'PNN', 'Polynucléaires neutrophiles', 'neutrophiles|p neutrophiles|poly neutrophiles|pnn|granulocytes neutrophiles'],
    ['eosinophiles', 'PNE', 'Polynucléaires éosinophiles', 'eosinophiles|p eosinophiles|poly eosinophiles|pne|granulocytes eosinophiles'],
    ['basophiles', 'PNB', 'Polynucléaires basophiles', 'basophiles|p basophiles|poly basophiles|pnb|granulocytes basophiles'],
    ['lymphocytes', 'Lympho', 'Lymphocytes', ''],
    ['monocytes', 'Mono', 'Monocytes', ''],
    ['plaquettes', 'Plaq', 'Plaquettes', 'numeration plaquettaire|numeration des plaquettes|thrombocytes'],
    ['vpm', 'VPM', 'VPM', 'volume plaquettaire moyen'],
    ['reticulocytes', 'Rétic', 'Réticulocytes', ''],
    ['myelemie', 'Myélémie', 'Myélémie', 'metamyelocytes|myelocytes'],
    ['vs', 'VS', 'Vitesse de sédimentation', 'vs 1ere heure|vs 1 ere heure|vitesse de sedimentation 1ere heure'],
  ]),
  ...T('Hémostase', [
    ['tp', 'TP', 'Taux de prothrombine', 'tp|temps de quick'],
    ['inr', 'INR', 'INR', ''],
    ['tca', 'TCA', 'TCA', 'temps de cephaline activee|temps de cephaline|ratio tca'],
    ['fibrinogene', 'Fg', 'Fibrinogène', ''],
    ['ddimeres', 'D-dimères', 'D-dimères', 'd dimeres'],
  ]),
  ...T('Rein et ionogramme', [
    ['creatinine', 'Créat', 'Créatinine', 'creatininemie|creatinine serique|creatinine plasmatique|creatinine sanguine'],
    ['dfg', 'DFG', 'DFG', 'dfg estime|debit de filtration glomerulaire|debit filtration glomerulaire|ckd epi|mdrd|dfg ckd epi|dfg ckd epi 2009|estimation du dfg'],
    ['clairance', 'Clairance', 'Clairance (Cockcroft)', 'clairance|cockcroft|cockroft|clairance de la creatinine'],
    ['uree', 'Urée', 'Urée', 'uremie'],
    ['acide_urique', 'Ac. urique', 'Acide urique', 'uricemie|urate'],
    ['sodium', 'Na', 'Sodium', 'natremie|na|sodium na'],
    ['potassium', 'K', 'Potassium', 'kaliemie|k|potassium k'],
    ['chlore', 'Cl', 'Chlore', 'chlorures|chlorure|chloremie|cl|chlore cl'],
    ['bicarbonates', 'HCO3', 'Bicarbonates', 'hco3|reserve alcaline|co2 total'],
    ['trou_anionique', 'TA', 'Trou anionique', ''],
    ['calcium', 'Ca', 'Calcium', 'calcemie|calcium total|ca|calcium ca'],
    ['calcium_corrige', 'Ca corr', 'Calcium corrigé', 'calcemie corrigee|calcium corrige de l albumine'],
    ['calcium_ionise', 'Ca ion', 'Calcium ionisé', 'calcium ionise'],
    ['phosphore', 'Ph', 'Phosphore', 'phosphoremie|phosphates|phosphate|phosphore mineral'],
    ['magnesium', 'Mg', 'Magnésium', 'magnesemie|mg'],
    ['proteines', 'Prot', 'Protéines totales', 'protides|protidemie|proteines|protides totaux|proteinemie'],
    ['proteinurie', 'Protéinurie', 'Protéinurie', 'proteines urinaires'],
    ['glycosurie', 'Glycosurie', 'Glycosurie', 'glucose urinaire'],
    ['microalbuminurie', 'µalb', 'Microalbuminurie', 'albuminurie|micro albuminurie'],
    ['creatininurie', 'Créat U', 'Créatinine urinaire', 'creatininurie'],
    ['rapport_pu_cu', 'P/C', 'Rapport protéinurie / créatininurie', 'rapport albumine creatinine|rapport albuminurie creatininurie'],
  ]),
  ...T('Foie', [
    ['asat', 'ASAT', 'ASAT', 'tgo|sgot|asat tgo|sgot asat|transaminases asat|transaminases sgot|transaminase tgo|aspartate aminotransferase|aspartate amino transferase|got|tgo asat'],
    ['alat', 'ALAT', 'ALAT', 'tgp|sgpt|alat tgp|sgpt alat|transaminases alat|transaminases sgpt|transaminase tgp|alanine aminotransferase|alanine amino transferase|gpt|tgp alat'],
    ['ggt', 'GGT', 'Gamma GT', 'ggt|gamma glutamyltransferase|gamma glutamyl transferase|gamma glutamyl transpeptidase|gammagt|y gt'],
    ['pal', 'PAL', 'Phosphatases alcalines', 'pal|phosphatase alcaline|phosphatases alcalines pal'],
    ['bilirubine_totale', 'Bili T', 'Bilirubine totale', 'bilirubine'],
    ['bilirubine_conjuguee', 'Bili C', 'Bilirubine conjuguée', 'bilirubine directe'],
    ['bilirubine_libre', 'Bili L', 'Bilirubine libre', 'bilirubine indirecte|bilirubine non conjuguee'],
    ['ldh', 'LDH', 'LDH', 'lactate deshydrogenase|lactico deshydrogenase|lacticodeshydrogenase'],
    ['albumine', 'Alb', 'Albumine', 'albuminemie|serum albumine'],
    ['prealbumine', 'Préalb', 'Préalbumine', 'transthyretine|pre albumine'],
    ['lipase', 'Lipase', 'Lipase', 'lipasemie'],
    ['amylase', 'Amylase', 'Amylase', 'amylasemie'],
    ['cpk', 'CPK', 'CPK', 'ck|creatine phosphokinase|creatine kinase'],
  ]),
  ...T('Inflammation et fer', [
    ['crp', 'CRP', 'CRP', 'proteine c reactive|c reactive proteine|crp ultrasensible|proteine c reactive crp'],
    ['pct', 'PCT', 'Procalcitonine', 'pct'],
    ['ferritine', 'Ferritine', 'Ferritine', 'ferritinemie'],
    ['fer', 'Fer', 'Fer sérique', 'fer|sideremie'],
    ['transferrine', 'Transf', 'Transferrine', 'siderophiline'],
    ['cst', 'CST', 'Coefficient de saturation', 'saturation de la transferrine|coefficient de saturation de la transferrine|cst'],
    ['haptoglobine', 'Hapto', 'Haptoglobine', ''],
  ]),
  ...T('Métabolisme', [
    ['glycemie', 'Gly', 'Glycémie', 'glucose|glycemie a jeun|glycemie veineuse'],
    ['hba1c', 'HbA1c', 'HbA1c', 'hemoglobine glyquee|hemoglobine glyquee hba1c|hemoglobine a1c|hb a1c|hemoglobine glycosylee'],
    ['cholesterol', 'CT', 'Cholestérol total', 'cholesterol|cholesterolemie'],
    ['hdl', 'HDL', 'HDL-cholestérol', 'cholesterol hdl|hdl|hdl c'],
    ['ldl', 'LDL', 'LDL-cholestérol', 'cholesterol ldl|ldl|cholesterol ldl calcule|ldl cholesterol calcule|ldl c'],
    ['non_hdl', 'non-HDL', 'Cholestérol non HDL', 'non hdl cholesterol'],
    ['triglycerides', 'TG', 'Triglycérides', 'triglyceridemie'],
    ['rapport_ct_hdl', 'CT/HDL', 'Rapport CT/HDL', 'rapport cholesterol total hdl|cholesterol total hdl|rapport chol total hdl'],
    ['rapport_hdl_ldl', 'HDL/LDL', 'Rapport HDL/LDL', ''],
    ['rapport_ldl_hdl', 'LDL/HDL', 'Rapport LDL/HDL', ''],
  ]),
  ...T('Marqueurs tumoraux', [
    ['psa', 'PSA', 'PSA total', 'psa|antigene prostatique specifique|antigene specifique de la prostate|antigene prostatique specifique psa|antigene prostatique specifique total|psa totale'],
    ['psa_libre', 'PSA libre', 'PSA libre', 'antigene prostatique specifique libre'],
    ['rapport_psa', 'PSA L/T', 'Rapport PSA libre/total', 'rapport psa libre psa total|rapport psa l t|psa libre psa total|psa libre total|rapport psa'],
    ['ace', 'ACE', 'ACE', 'antigene carcino embryonnaire|antigene carcinoembryonnaire|antigene carcino embryonnaire ace|cea'],
    ['ca153', 'CA 15-3', 'CA 15-3', 'ca15 3|antigene ca 15 3|ca 153'],
    ['ca199', 'CA 19-9', 'CA 19-9', 'ca19 9|antigene ca 19 9|ca 199'],
    ['ca125', 'CA 125', 'CA 125', 'ca125|antigene ca 125'],
    ['afp', 'AFP', 'Alpha-fœtoprotéine', 'afp|alphafoetoproteine|alpha foeto proteine|alpha 1 foetoproteine'],
    ['thyroglobuline', 'Tg', 'Thyroglobuline', 'tg|thyroglobuline tg'],
    ['ac_antitg', 'Ac anti-Tg', 'Ac anti-thyroglobuline', 'anticorps anti thyroglobuline|ac anti tg|anti thyroglobuline|antithyroglobuline'],
    ['calcitonine', 'Calcitonine', 'Calcitonine', 'thyrocalcitonine'],
    ['chromogranine', 'CgA', 'Chromogranine A', 'chromogranine'],
    ['nse', 'NSE', 'NSE', 'enolase neuronale specifique|enolase neurone specifique'],
    ['bhcg', 'βhCG', 'hCG', 'beta hcg|bhcg|b hcg|hcg totale|hcg beta'],
    ['cyfra', 'CYFRA', 'CYFRA 21-1', 'cyfra|cyfra 21 1'],
    ['scc', 'SCC', 'SCC', 'antigene scc'],
    ['b2m', 'β2M', 'Bêta-2 microglobuline', 'b2 microglobuline|beta 2 microglobuline|beta2 microglobuline'],
  ]),
  ...T('Hormones et vitamines', [
    ['tsh', 'TSH', 'TSH', 'tsh us|tsh ultra sensible|tsh ultrasensible|thyreostimuline|thyrotropine|tsh 3eme generation'],
    ['t4l', 'T4L', 'T4 libre', 't4l|thyroxine libre|thyroxine libre t4l|ft4|t4 libre t4l'],
    ['t3l', 'T3L', 'T3 libre', 't3l|triiodothyronine libre|tri iodothyronine libre|ft3'],
    ['ac_antitpo', 'Ac anti-TPO', 'Ac anti-TPO', 'anticorps anti tpo|anti tpo|anticorps anti peroxydase|anti thyroperoxydase|anticorps anti thyroperoxydase'],
    ['trak', 'TRAK', 'TRAK', 'anticorps anti recepteur de la tsh|anticorps anti recepteurs de la tsh|ac anti recepteurs tsh'],
    ['pth', 'PTH', 'PTH', 'parathormone|pth intacte|hormone parathyroidienne'],
    ['testosterone', 'Testo', 'Testostérone', 'testosterone totale|testosteronemie'],
    ['testosterone_bio', 'Testo bio', 'Testostérone biodisponible', 'testosterone libre'],
    ['cortisol', 'Cortisol', 'Cortisol', 'cortisolemie'],
    ['fsh', 'FSH', 'FSH', ''],
    ['lh', 'LH', 'LH', ''],
    ['prolactine', 'PRL', 'Prolactine', ''],
    ['estradiol', 'E2', 'Estradiol', 'oestradiol'],
    ['vitamine_d', 'Vit D', 'Vitamine D', '25 oh vitamine d|25 hydroxy vitamine d|vitamine d 25 oh|25 oh d|vitamine d 25 oh d2 d3|25 hydroxyvitamine d'],
    ['vitamine_b12', 'B12', 'Vitamine B12', 'cobalamine'],
    ['folates', 'B9', 'Folates', 'vitamine b9|acide folique|folates seriques'],
  ]),
  ...T('Cardiaque', [
    ['bnp', 'BNP', 'BNP', ''],
    ['ntprobnp', 'NT-proBNP', 'NT-proBNP', 'nt pro bnp|pro bnp'],
    ['troponine', 'Tropo', 'Troponine', 'troponine t|troponine i|troponine us|troponine t hypersensible'],
  ]),
];

export const BY_ID = new Map(CATALOG.map(a => [a.id, a]));

/** Analytes ticked on first launch: blood count, kidney and electrolytes, liver, CRP, tumour markers. */
export const DEFAULT_FAVOURITES = [
  'hemoglobine', 'leucocytes', 'neutrophiles', 'lymphocytes', 'plaquettes', 'creatinine', 'dfg', 'sodium', 'potassium', 'calcium',
  'asat', 'alat', 'ggt', 'pal', 'bilirubine_totale', 'crp', 'psa', 'psa_libre', 'ace', 'ca153', 'ca199', 'ca125', 'thyroglobuline',
];

/** Levenshtein distance, or max + 1 when the lengths alone rule a match out. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Match a printed label to the catalogue: the longest synonym wins; small OCR errors are tolerated. */
export function identify(label: string): Analyte | undefined {
  const l = fold(label), words = l.split(' ');
  if (!l) return undefined;
  let best: Analyte | undefined, top = 0;
  for (const a of CATALOG) for (const s of a.syn) {
    const n = s.split(' ').length;
    let score = 0;
    if (l === s) score = 1000;
    else if (s.length >= 3 && l.startsWith(s + ' ')) score = s.length + 0.5;
    else if (s.length >= 3 && ` ${l} `.includes(` ${s} `)) score = s.length - 1;
    else if (s.length >= 6) {
      const max = Math.max(1, Math.floor(s.length / 7));
      const d = Math.min(distance(words.slice(0, n).join(' '), s, max), distance(words.join(''), s.replace(/ /g, ''), max));
      if (d <= max) score = s.length - 2 * d - 1;
    }
    if (score > top) { top = score; best = a; }
  }
  return best;
}
