"""Hand-transcribed ground truth of the genuine excerpts, composed as A4 scans.

Only the numbers are transcribed, from the public Actions Traitements brochure "Vos bilans biologiques" (pp. 45-55);
no image or text of the brochure is in the repository (the crops stay in data/real/, local).

Compact row syntax: id | label | value | unit | lo | hi | prior
"""

import io
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import pymupdf
from PIL import Image

sys.path.insert(0, "synth")
from degrade import degrade  # noqa: E402

OUT = Path("data/real")
TRUTH: dict[str, tuple[str, str]] = {
    "nfs_normale": (
        "antérieur",
        """
hematies|Hématies|5 000 000|/mm3|4 500 000|6 000 000|4 500 000
hemoglobine|Hémoglobine|14,0|g/100ml|13,0|17,0|14,0
hematocrite|Hématocrite|45,0|%|40,0|54,0|42,0
vgm|V.G.M.|90|µ3|80|95|90
tcmh|T.C.M.H.|30,0|pg|27,0|33,0|32,0
ccmh|C.C.M.H.|31,0|%|30,0|35,0|31,0
leucocytes|Leucocytes|6 000|/mm3|4 000|10 000|4 100
neutrophiles|Polynucléaires neutrophiles|60,0|%|||
neutrophiles|Polynucléaires neutrophiles|3 600|/mm3|2 000|7 500|2 870
eosinophiles|Polynucléaires éosinophiles|2,0|%|||
eosinophiles|Polynucléaires éosinophiles|120|/mm3|40|500|123
basophiles|Polynucléaires basophiles|1,0|%|||
basophiles|Polynucléaires basophiles|60|/mm3||200|82
lymphocytes|Lymphocytes|30,0|%|||
lymphocytes|Lymphocytes|1 800|/mm3|1 000|4 000|697
monocytes|Monocytes|7,0|%|||
monocytes|Monocytes|420|/mm3|200|1000|328""",
    ),
    "nfs_anemie": (
        "29/10/2014",
        """
hematies|Hématies|3 000 000|/mm3|4 500 000|6 000 000|5 000 000
hemoglobine|Hémoglobine|8,5|g/100ml|13,0|17,0|14,0
hematocrite|Hématocrite|45,0|%|40,0|54,0|45,0
vgm|V.G.M.|82|µ3|80|95|90
tcmh|T.C.M.H.|28,0|pg|27,0|33,0|30,0
ccmh|C.C.M.H.|31,0|%|30,0|35,0|31,0""",
    ),
    "renal_normal": (
        "",
        """
uree|Urée|0,32|g/l|||
uree|Urée|5,3|mmol/l|||
creatinine|Créatinine|8,0|mg/l|||
creatinine|Créatinine|71|µmol/l|||
creatinine|Créatinine|8,0|mg/l|||
creatinine|Créatinine|71|µmol/l|||
clairance|clairance Cockroft H|139|ml/mn|||
proteinurie|Protéinurie|<40|mg/l|||
glycosurie|Glycosurie|0,02|g/l|||
glycosurie|Glycosurie|0,11|mmol/L|||""",
    ),
    "lipides": (
        "",
        """
cholesterol|Cholestérol|1,85|g/l||2,00|
cholesterol|Cholestérol|4,8|mmol/l||5,2|
hdl|Cholesterol HDL|0,53|g/l|0,35|0,55|
hdl|Cholesterol HDL|1,37|mmol/l|0,90|1,45|
rapport_ct_hdl|Rapport CT/HDL|3,49|||5,00|
ldl|Cholestérol LDL calculé|1,02|g/l||1,60|
ldl|Cholestérol LDL calculé|2,63|mmol/l||4,13|
rapport_hdl_ldl|Rapport HDL/LDL|0,52||||""",
    ),
    "hepatique_perturbe": (
        "",
        """
bilirubine_totale|Bilirubine totale|60,0|mg/L||12,0|
bilirubine_totale|Bilirubine totale|102,6|µmol/l||21,0|
bilirubine_conjuguee|Bilirubine conjuguée|35,0|mg/L||3,0|
bilirubine_conjuguee|Bilirubine conjuguée|59,9|µmol/l||5,0|
bilirubine_libre|Bilirubine libre|25,0|mg/l||8,0|
bilirubine_libre|Bilirubine libre|42,8|µmol/l||13,7|
ggt|Gamma-GT|201|U/L|8|61|
pal|Phosphatases alcalines (PAL)|120|U/L|40|129|
asat|SGOT (ASAT)|632|U/L|10|50|
alat|SGPT (ALAT)|565|U/L|10|50|""",
    ),
}


def main() -> None:
    """Compose each excerpt on an A4 page and scan it with two profiles."""
    for i, (name, (prior, text)) in enumerate(TRUTH.items()):
        crop = np.asarray(Image.open(OUT / f"{name}.png").convert("L"))
        rows = []
        for line in text.strip().splitlines():
            rid, label, value, unit, lo, hi, pri = line.split("|")
            rows.append({"id": rid, "label": label, "value": value, "unit": unit, "lo": lo, "hi": hi, "priors": {prior: pri} if pri else {}, "page": 1})
        for k, profile in enumerate(("bureau", ("grain", "pale", "compresse", "fax", "grain")[i])):
            width = 1500 if profile != "compresse" else 1125
            page = np.full((2339, 1654) if width == 1500 else (1754, 1240), 255, np.uint8)
            small = cv2.resize(crop, (width, crop.shape[0] * width // crop.shape[1]), interpolation=cv2.INTER_AREA)
            page[200 : 200 + small.shape[0], 60 : 60 + width] = small
            doc = pymupdf.open()
            p = doc.new_page(width=595, height=842)
            p.insert_image(p.rect, stream=io.BytesIO(degrade(page, profile, np.random.default_rng(100 + i * 2 + k))))
            doc.save(OUT / f"{name}_{profile}.scan.pdf")
            truth = {"style": "reel", "profile": profile, "date": "", "pages": 1, "rows": rows}
            (OUT / f"{name}_{profile}.json").write_text(json.dumps(truth, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
