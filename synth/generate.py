"""Generate fictitious French lab reports: HTML pages plus exact ground truth.

Usage: uv run synth/generate.py   (then synth/render.mjs, then synth/degrade.py)
"""

import json
import random
import sys
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path

OUT = Path("data/synth")


@dataclass(frozen=True)
class Test:
    """One analyte as a lab would print it."""

    id: str
    labels: tuple[str, ...]
    unit: str
    dec: int
    lo: float | None
    hi: float | None
    typical: tuple[float, float]
    method: str = ""
    alt: tuple[str, float, int] | None = None  # second unit, factor, decimals


SECTIONS: dict[str, list[Test]] = {
    "HEMATOLOGIE": [
        Test("hematies", ("Hématies", "Globules rouges", "Erythrocytes"), "T/L", 2, 4.28, 5.79, (3.2, 5.9)),
        Test("hemoglobine", ("Hémoglobine", "HEMOGLOBINE"), "g/dL", 1, 13.4, 16.7, (8.5, 17.2)),
        Test("hematocrite", ("Hématocrite",), "%", 1, 39.2, 48.6, (27, 51)),
        Test("vgm", ("V.G.M.", "VGM", "Volume globulaire moyen"), "fL", 1, 80, 98, (74, 106)),
        Test("tcmh", ("T.C.M.H.", "TCMH"), "pg", 1, 27, 33.5, (24, 35)),
        Test("ccmh", ("C.C.M.H.", "CCMH"), "g/dL", 1, 32, 36.3, (30, 37)),
        Test("leucocytes", ("Leucocytes", "Globules blancs", "LEUCOCYTES"), "G/L", 2, 4, 10, (2.1, 18)),
        Test("plaquettes", ("Plaquettes", "PLAQUETTES", "Numération plaquettaire"), "G/L", 0, 150, 400, (70, 520)),
    ],
    "BIOCHIMIE": [
        Test("glycemie", ("Glycémie à jeun", "Glucose"), "g/L", 2, 0.74, 1.06, (0.65, 2.1), "Hexokinase", ("mmol/L", 5.551, 2)),
        Test("uree", ("Urée",), "g/L", 2, 0.17, 0.49, (0.15, 1.2), "Uréase/GLDH", ("mmol/L", 16.65, 1)),
        Test("creatinine", ("Créatinine", "Créatininémie", "Créatinine sérique"), "mg/L", 1, 7.2, 12.5, (5.5, 25), "Méthode enzymatique", ("µmol/L", 8.85, 0)),
        Test("dfg", ("DFG estimé (CKD-EPI)", "Débit de filtration glomérulaire", "DFG (CKD-EPI 2009)"), "mL/min/1,73m²", 0, 60, None, (25, 118)),
        Test("sodium", ("Sodium", "Sodium (Na)", "Natrémie"), "mmol/L", 0, 136, 145, (128, 148), "Potentiométrie indirecte"),
        Test("potassium", ("Potassium", "Potassium (K)", "Kaliémie"), "mmol/L", 2, 3.5, 5.1, (2.9, 5.8), "Potentiométrie indirecte"),
        Test("chlore", ("Chlore", "Chlorures"), "mmol/L", 0, 98, 107, (93, 111)),
        Test("calcium", ("Calcium", "Calcémie"), "mmol/L", 2, 2.2, 2.55, (1.95, 2.9), "Colorimétrie (NM-BAPTA)", ("mg/L", 40.08, 0)),
        Test("crp", ("Protéine C réactive (CRP)", "CRP", "C.R.P."), "mg/L", 1, None, 5, (0.6, 148), "Immunoturbidimétrie"),
        Test("ferritine", ("Ferritine",), "µg/L", 0, 30, 400, (8, 890)),
    ],
    "BILAN HEPATIQUE": [
        Test("asat", ("ASAT (TGO)", "Transaminases ASAT (SGOT)", "ASAT"), "U/L", 0, None, 40, (12, 160), "IFCC à 37°C"),
        Test("alat", ("ALAT (TGP)", "Transaminases ALAT (SGPT)", "ALAT"), "U/L", 0, None, 41, (9, 210), "IFCC à 37°C"),
        Test("ggt", ("Gamma GT", "Gamma-glutamyltransférase", "GGT"), "U/L", 0, 10, 71, (9, 340)),
        Test("pal", ("Phosphatases alcalines", "Phosphatases alcalines (PAL)"), "U/L", 0, 40, 129, (35, 410)),
        Test("bilirubine_totale", ("Bilirubine totale",), "µmol/L", 1, None, 21, (4, 62), "Diazo", ("mg/L", 0.585, 1)),
        Test("ldh", ("LDH", "Lactate déshydrogénase (LDH)"), "U/L", 0, 135, 225, (120, 620)),
        Test("albumine", ("Albumine",), "g/L", 1, 35, 52, (24, 50)),
    ],
    "BILAN LIPIDIQUE": [
        Test("cholesterol", ("Cholestérol total",), "g/L", 2, None, 2, (1.2, 3.1), "", ("mmol/L", 2.586, 2)),
        Test("hdl", ("Cholestérol HDL", "HDL-Cholestérol"), "g/L", 2, 0.4, None, (0.28, 0.95), "", ("mmol/L", 2.586, 2)),
        Test("triglycerides", ("Triglycérides",), "g/L", 2, None, 1.5, (0.4, 3.2), "", ("mmol/L", 1.143, 2)),
    ],
    "MARQUEURS TUMORAUX": [
        Test("psa", ("PSA total", "Antigène prostatique spécifique (PSA)", "PSA"), "ng/mL", 2, None, 4, (0.01, 38), "Electrochimiluminescence Roche"),
        Test("psa_libre", ("PSA libre",), "ng/mL", 2, None, None, (0.1, 3), "Electrochimiluminescence Roche"),
        Test("ace", ("ACE", "Antigène carcino-embryonnaire (ACE)"), "µg/L", 1, None, 5, (0.6, 78)),
        Test("ca199", ("CA 19-9", "Antigène CA 19-9"), "U/mL", 1, None, 34, (2, 310)),
        Test("ca153", ("CA 15-3", "Antigène CA 15-3"), "U/mL", 1, None, 26.4, (6, 190)),
        Test("ca125", ("CA 125", "Antigène CA 125"), "U/mL", 1, None, 35, (4, 420)),
        Test("thyroglobuline", ("Thyroglobuline",), "µg/L", 2, 3.5, 77, (0.04, 90)),
    ],
    "HORMONOLOGIE": [
        Test("tsh", ("TSH", "T.S.H. ultra-sensible", "TSH us"), "mUI/L", 2, 0.27, 4.2, (0.02, 9.8), "Electrochimiluminescence"),
        Test("t4l", ("T4 libre", "Thyroxine libre (T4L)"), "pmol/L", 1, 12, 22, (8, 34)),
        Test("testosterone", ("Testostérone", "Testostérone totale"), "ng/mL", 2, 2.49, 8.36, (0.05, 9.1)),
        Test("vitamine_d", ("Vitamine D (25-OH D2+D3)", "25-OH Vitamine D"), "ng/mL", 1, 30, 60, (8, 71)),
    ],
}

FORMULA: list[tuple[str, tuple[str, ...], float, float]] = [
    ("neutrophiles", ("Polynucléaires neutrophiles", "Neutrophiles", "P. Neutrophiles"), 1.5, 7.5),
    ("eosinophiles", ("Polynucléaires éosinophiles", "Eosinophiles", "P. Eosinophiles"), 0.02, 0.58),
    ("basophiles", ("Polynucléaires basophiles", "Basophiles", "P. Basophiles"), 0.0, 0.11),
    ("lymphocytes", ("Lymphocytes",) * 3, 1.0, 4.0),
    ("monocytes", ("Monocytes",) * 3, 0.18, 1.0),
]


@dataclass
class Row:
    """One printed value and its ground truth."""

    id: str
    label: str
    value: str
    unit: str
    lo: str = ""
    hi: str = ""
    priors: dict[str, str] = field(default_factory=dict)
    method: str = ""
    section: str = ""
    page: int = 1
    abnormal: str = ""
    second: bool = False  # alternative unit of the previous row
    pct_of: bool = False  # percentage printed on the same line as the absolute value


@dataclass
class Style:
    """Knobs that change what a layout looks like."""

    name: str
    font: str
    sep: str = ","
    double: bool = True
    n_priors: int = 1
    methods: bool = True


STYLES = {
    "ville": Style("ville", "Arial"),
    "points": Style("points", "Verdana"),
    "parentheses": Style("parentheses", "Calibri", n_priors=1, double=False),
    "grille": Style("grille", "Arial", double=False, n_priors=3, methods=False),
    "courier": Style("courier", "Courier New", sep=".", double=False, methods=False),
    "zebre": Style("zebre", "Segoe UI", n_priors=2),
    # Held out: not looked at while writing the parser.
    "normes_avant": Style("normes_avant", "Tahoma", double=False, n_priors=1),
    "minmax": Style("minmax", "Times New Roman", double=False, n_priors=2, methods=False),
}


def fmt(x: float, dec: int, sep: str) -> str:
    """Format a number the French way (or with a dot for old systems)."""
    return f"{x:.{dec}f}".replace(".", sep)


def build_rows(rng: random.Random, st: Style, sections: list[str], dates: list[str]) -> list[Row]:
    """Draw plausible values for a patient, with priors close to the current value."""
    rows: list[Row] = []

    def add(t: Test, section: str, v: float, k: int) -> float:
        hist = {d: max(v * rng.uniform(0.8, 1.2), 10**-t.dec) for d in dates if rng.random() < 0.85}
        units = [(t.unit, 1.0, t.dec)] + ([t.alt] if t.alt and st.double else [])
        for j, (unit, factor, dec) in enumerate(units):
            below = t.id in {"psa", "crp", "thyroglobuline"} and v < (t.hi or 1) * 0.05
            rows.append(
                Row(
                    t.id,
                    t.labels[k % len(t.labels)],
                    ("<" if below else "") + fmt(v * factor, dec, st.sep),
                    unit,
                    "" if t.lo is None else fmt(t.lo * factor, dec, st.sep),
                    "" if t.hi is None else fmt(t.hi * factor, dec, st.sep),
                    {d: fmt(p * factor, dec, st.sep) for d, p in hist.items()},
                    t.method if st.methods and j == 0 else "",
                    section,
                    abnormal="H" if t.hi and v > t.hi else "B" if t.lo and v < t.lo else "",
                    second=j > 0,
                )
            )
        return v

    k = rng.randrange(3)
    for section in sections:
        for t in SECTIONS[section]:
            if section != "HEMATOLOGIE" and rng.random() < 0.18:
                continue
            v = add(t, section, rng.uniform(*t.typical), k)
            if t.id != "leucocytes":
                continue
            w = [rng.uniform(35, 80), rng.uniform(0.2, 7), rng.uniform(0.1, 1.5), rng.uniform(10, 45), rng.uniform(3, 12)]
            for (fid, labels, lo, hi), x in zip(FORMULA, w, strict=True):
                pct, absolute = x / sum(w) * 100, x / sum(w) * v
                rows.append(Row(fid, labels[k], fmt(pct, 1, st.sep), "%", section=section, pct_of=True))
                hist = {d: fmt(max(absolute * rng.uniform(0.8, 1.2), 0.01), 2, st.sep) for d in dates if rng.random() < 0.85}
                rows.append(Row(fid, labels[k], fmt(absolute, 2, st.sep), "G/L", fmt(lo, 2, st.sep), fmt(hi, 2, st.sep), hist, section=section, abnormal="H" if absolute > hi else "B" if absolute < lo else ""))
    return rows


COMMENTS = {
    "MARQUEURS TUMORAUX": "Interprétation du PSA : entre 4 et 10 ng/mL, le rapport PSA libre / PSA total est utile. Un rapport inférieur à 15 % est en faveur d'un cancer, supérieur à 25 % en faveur d'une hypertrophie bénigne (HAS 2013).",
    "BIOCHIMIE": "Stades de la maladie rénale chronique : stade 2 : DFG entre 60 et 89 ; stade 3A : entre 45 et 59 ; stade 3B : entre 30 et 44 ; stade 4 : entre 15 et 29 mL/min/1,73m².",
    "BILAN LIPIDIQUE": "Objectif de LDL-cholestérol selon le risque cardiovasculaire (ESC 2019) : très élevé < 0,55 g/L ; élevé < 0,70 g/L ; modéré < 1,00 g/L.",
    "HORMONOLOGIE": "Vitamine D : carence < 12 ng/mL ; insuffisance de 12 à 30 ng/mL.",
}


def ref_text(r: Row, st: Style, rng: random.Random) -> str:
    """Print the reference range in one of the forms French labs use."""
    if r.lo and r.hi:
        return {"parentheses": f"({r.lo} - {r.hi})", "courier": f"{r.lo}-{r.hi}", "grille": f"{r.lo} - {r.hi}", "zebre": f"[{r.lo} ; {r.hi}]"}.get(st.name, f"{r.lo} à {r.hi}")
    if r.hi:
        return {"parentheses": f"(&lt; {r.hi})", "ville": f"Inf. à {r.hi}", "normes_avant": f"Inférieur à {r.hi}"}.get(st.name, f"&lt; {r.hi}")
    if r.lo:
        return {"parentheses": f"(&gt; {r.lo})", "ville": f"Sup. à {r.lo}", "normes_avant": f"Supérieur à {r.lo}"}.get(st.name, f"&gt; {r.lo}")
    return ""


def table(rows: list[Row], st: Style, dates: list[str], today: str, rng: random.Random) -> str:
    """Render the rows of one section in the layout of the lab."""
    out: list[str] = []
    n = st.name
    head = {
        "ville": ["", "Résultat", "Unité", "Valeurs de référence", "Antériorités<br>" + (dates[0] if dates else "")],
        "points": ["", "", "", "Valeurs de référence", "Antériorités<br>" + (dates[0] if dates else "")],
        "parentheses": ["", "", "", "", f"Antériorité du {dates[0]}" if dates else ""],
        "grille": ["Analyse", "Unité", "Normes", today, *dates],
        "courier": ["", "RESULTAT", "", "NORMALES", "ANTERIEUR " + (dates[0] if dates else "")],
        "zebre": ["Examen", "Résultat", "", "Intervalle de réf.", *dates],
        "normes_avant": ["Analyses", "Valeurs usuelles", "Résultats", "Unités", "Résultats antérieurs<br>" + (dates[0] if dates else "")],
        "minmax": ["Paramètre", "Résultat", "Unité", "Min", "Max", *dates],
    }[n]
    out.append("<tr class=h>" + "".join(f"<th>{h}</th>" for h in head) + "</tr>")
    i = 0
    while i < len(rows):
        r = rows[i]
        pct = None
        if r.pct_of:
            pct, r = r, rows[i + 1]
            i += 1
        i += 1
        dots = "<span class=dots></span>" if n in {"points", "courier"} else ""
        label = "" if r.second else f"<div class=l><span>{r.label}</span>{dots}</div>" + (f"<i>{r.method}</i>" if r.method else "")
        ref = ref_text(r, st, rng)
        pri = [r.priors.get(d, "") for d in dates]
        ab = " class=ab" if r.abnormal else ""
        mark = {"courier": " *" if r.abnormal else "", "grille": f" {r.abnormal}" if r.abnormal else "", "zebre": {"H": " ▲", "B": " ▼", "": ""}[r.abnormal]}.get(n, "")
        pc = f"<span class=pc>{pct.value} %</span>" if pct else ""
        cells = {
            "ville": [label, f"{pc}<b{ab}>{r.value}</b>", r.unit, ref, *pri],
            "points": [label, f"{pc}<b{ab}>{r.value}</b>", f"<small>{r.unit}</small>", f"<em>{ref}</em>", *pri],
            "parentheses": [label, f"{pc}<b{ab}>{r.value}</b>", r.unit, ref, *[f"{p} {r.unit}" if p else "" for p in pri]],
            "grille": [label, r.unit, ref, f"{r.value}{mark}", *pri],
            "courier": [label, f"{pc}{r.value}{mark}", r.unit, ref, *pri],
            "zebre": [label, f"{pc}<b{ab}>{r.value}</b>{mark}", r.unit, ref, *pri],
            "normes_avant": [label, ref, f"{pc}<b{ab}>{r.value}</b>", r.unit, *pri],
            "minmax": [label, f"{pc}<b{ab}>{r.value}</b>", r.unit, r.lo, r.hi, *pri],
        }[n]
        if pct and n == "grille":
            out.append("<tr>" + "".join(f"<td>{c}</td>" for c in [label, "%", "", pct.value, *[""] * len(dates)]) + "</tr>")
        out.append(f"<tr class={'s' if r.second else 'r'}>" + "".join(f"<td>{c}</td>" for c in cells) + "</tr>")
    return f"<table>{''.join(out)}</table>"


# Clearly invented, so that no header can be mistaken for a real laboratory or patient.
LABS = ["LABORATOIRE EXEMPLE", "BIOLOGIE FICTIVE DU PARC", "LABO MODELE", "LABORATOIRE IMAGINAIRE", "BIO-DEMONSTRATION", "LABO SPECIMEN"]
NAMES = ["EXEMPLE Paulette", "FICTIF Henri", "MODELE Jeanne", "SPECIMEN Michel", "IMAGINAIRE Simone", "DEMO-TESTE Alain"]
CSS = """
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;color:#111}
.p{width:210mm;height:296.5mm;padding:11mm 13mm;page-break-after:always;position:relative;overflow:hidden}
.hd{display:flex;justify-content:space-between;font-size:8.5pt;line-height:1.35;margin-bottom:4mm}.hd h1{font-size:14pt;margin:0;color:#1d4f7c}
.pt{border:1px solid #555;padding:2mm 3mm;font-size:9pt;margin-bottom:3mm;display:flex;justify-content:space-between}
h2{font-size:11pt;text-align:center;margin:3mm 0 1mm}table{width:100%;border-collapse:collapse;font-size:9.2pt}
td,th{padding:.75mm 1.2mm;text-align:left;vertical-align:top}th{font-size:7.8pt;font-weight:600}i{font-size:6.6pt;color:#555;display:block}
.l{display:flex}.dots{flex:1;border-bottom:1.5px dotted #444;margin:0 1mm 1mm}.pc{display:inline-block;width:15mm}
.c{font-size:7.6pt;margin:1mm 0 2mm;color:#333}.ft{position:absolute;bottom:7mm;left:13mm;right:13mm;font-size:7pt;border-top:1px solid #888;display:flex;justify-content:space-between}
.ville td:nth-child(1){width:37%}.ville h2{background:#dfe8f1}.points em{color:#2a8a83;font-size:7.6pt}.points .s{color:#3b8fc4}.points h2{text-align:left;text-decoration:underline}.points td:nth-child(1){width:40%}
.parentheses td:nth-child(1){width:38%}.parentheses .ab{text-decoration:underline}.grille td,.grille th{border:1px solid #666}.grille th{background:#ddd}
.courier table{font-size:9.6pt}.courier td:nth-child(1){width:38%}.zebre tr:nth-child(even){background:#e9eef5}.zebre .h{background:#2d5c88!important;color:#fff}.zebre .ab{color:#c11}
.normes_avant td:nth-child(1){width:34%}.minmax td{border-bottom:1px solid #bbb}
"""


def make_doc(idx: int, style: str, seed: int) -> None:
    """Write one document (HTML + JSON truth)."""
    rng = random.Random(seed)
    st = STYLES[style]
    day = date(2026, rng.randint(1, 11), rng.randint(1, 28))
    short = style in {"grille", "courier"}
    d2s = "%d/%m/%y" if short else "%d/%m/%Y"
    today = day.strftime(d2s)
    dates, cur = [], day
    for _ in range(st.n_priors):
        cur -= timedelta(days=rng.randint(20, 260))
        dates.append(cur.strftime(d2s))
    others = [s for s in SECTIONS if s not in {"HEMATOLOGIE", "BIOCHIMIE"}]
    sections = ["HEMATOLOGIE", "BIOCHIMIE", *rng.sample(others, rng.randint(1, 3))]
    rows = build_rows(rng, st, sections, dates)
    cap = 34 if st.methods else 40  # printed lines per page
    pages: list[list[tuple[str, list[Row]]]] = [[]]
    used = 0
    for s in sections:
        rs = [r for r in rows if r.section == s]
        cost = sum(0 if r.pct_of and style != "grille" else 1.5 if r.method else 1 for r in rs) + 4
        if used and used + cost > cap:
            pages.append([])
            used = 0
        pages[-1].append((s, rs))
        used += cost
        for r in rs:
            r.page = len(pages)
    lab, name = rng.choice(LABS), rng.choice(NAMES)
    html = [f"<!doctype html><meta charset=utf-8><style>{CSS}body{{font-family:'{st.font}'}}</style>"]
    for i, page in enumerate(pages, 1):
        html.append(
            f"<div class='p {style}'><div class=hd><div><h1>{lab}</h1>12 rue des Exemples - 99000 VILLE-FICTIVE<br>Tél. 01 99 00 12 34 - Fax 01 99 00 12 35<br>Biologistes : Dr A. MODELE, Dr B. FACTICE</div><div>Dossier n° {rng.randint(10**8, 10**9)}<br>Prélevé le {day:%d/%m/%Y} à 08h{rng.randint(10, 59)}<br>Edité le {day:%d/%m/%Y} à 16h{rng.randint(10, 59)}</div></div>"
        )
        html.append(f"<div class=pt><div><b>{name}</b><br>Né(e) le {rng.randint(10, 28)}/0{rng.randint(1, 9)}/19{rng.randint(35, 85)} - {rng.randint(40, 88)} ans</div><div>Prescripteur : Dr C. INVENTE<br>Document fictif</div></div>")
        for s, rs in page:
            html.append(f"<h2>{s}</h2>{table(rs, st, dates, today, rng)}")
            if s in COMMENTS and style not in {"grille"}:
                html.append(f"<div class=c>{COMMENTS[s]}</div>")
        html.append(f"<div class=ft><span>Accréditation n° 0-0000 (fictive) - Résultats validés par Dr A. MODELE</span><span>Page {i}/{len(pages)}</span></div></div>")
    stem = OUT / f"{idx:02d}_{style}"
    stem.with_suffix(".html").write_text("".join(html), encoding="utf-8")
    truth = {"style": style, "date": f"{day:%d/%m/%Y}", "pages": len(pages), "rows": [{k: getattr(r, k) for k in ("id", "label", "value", "unit", "lo", "hi", "priors", "page", "section")} for r in rows]}
    stem.with_suffix(".json").write_text(json.dumps(truth, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    # A second argument set ("data/synth_final 24 5000") builds an independent series.
    if len(sys.argv) > 1:
        OUT = Path(sys.argv[1])
    count, seed = (int(a) for a in (*sys.argv[2:4], "24", "1000")[:2]) if len(sys.argv) > 2 else (24, 1000)
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.*"):
        old.unlink()
    for n in range(count):
        make_doc(n, list(STYLES)[n % len(STYLES)], seed + n)
