"""Compare Granite Docling and PP-OCRv6 on the same first pages, strictly one after the other.

Usage: uv run --group granite bench/compare.py
Nothing else should run meanwhile: each engine gets the whole CPU in turn.
"""

import json
import os
import re
import subprocess
from collections import Counter
from pathlib import Path
from statistics import mean

SYNTHETIC = [f"data/synth_final3/{n}" for n in ("00_ville", "01_points", "02_parentheses", "03_grille", "04_courier", "05_zebre", "06_normes_avant", "07_minmax")]
REAL = [str(p).replace("\\", "/").removesuffix(".json") for p in sorted(Path("data/real").glob("*.json"))]
CONFIGS = {"PP-OCRv6 standard": ("small", "cmp_standard"), "PP-OCRv6 rapide": ("tiny", "cmp_rapide")}


def numbers(text: str) -> Counter[str]:
    """Bag of the numbers present in a text, with dots as decimal separators."""
    return Counter(re.findall(r"\d+(?:\.\d+)?", text.replace(",", ".")))


def wanted(stem: str) -> Counter[str]:
    """Numbers printed in the result table of the first page."""
    rows = json.loads(Path(f"{stem}.json").read_text(encoding="utf-8"))["rows"]
    return numbers(" ".join(" ".join([r["value"], r["lo"], r["hi"], *r["priors"].values()]) for r in rows if r["page"] == 1))


def group(stem: str) -> str:
    """Synthetic, genuine at ordinary scan quality, or genuine but degraded on purpose."""
    if "synth" in stem:
        return "synthétique"
    return "réel, scan normal" if stem.endswith("_bureau") else "réel, très dégradé"


def main() -> None:
    """Run each engine on every page and print time and accuracy per group."""
    stems = SYNTHETIC + REAL
    found: dict[str, dict[str, tuple[float, int, int]]] = {}
    pattern = "|".join(f"{s}\\.scan" for s in stems)
    for name, (reader, folder) in CONFIGS.items():
        cmd = ["node", "bench/run.mjs", "tiny", reader, "8", "1280", pattern, "--save", f"bench/out/{folder}"]
        subprocess.run(cmd, check=True, capture_output=True, env={**os.environ, "DIRS": "data/synth_final3 data/real"})
        found[name] = {}
        for s in stems:
            page = json.loads(Path(f"bench/out/{folder}/{Path(s).name}.json").read_text(encoding="utf-8"))["pages"][0]
            want = wanted(s)
            hit = (want & numbers(" ".join(w["text"] for w in page["words"]))).total()
            found[name][s] = (page["ocr"] / 1000, hit, want.total())
    out = subprocess.run(["uv", "run", "-q", "--group", "granite", "bench/granite.py", *stems], check=True, capture_output=True, text=True, encoding="utf-8", env={**os.environ, "PYTHONIOENCODING": "utf-8"}).stdout
    Path("bench/out/granite_log.txt").write_text(out, encoding="utf-8")
    times = [float(m) for m in re.findall(r": (\d+) s,", out)]
    found["Granite Docling 500M"] = {}
    for s, seconds in zip(stems, times, strict=True):
        text = re.sub(r"<[^>]+>", " ", Path(f"bench/out/granite_{Path(s).name}.txt").read_text(encoding="utf-8"))
        want = wanted(s)
        found["Granite Docling 500M"][s] = (seconds, (want & numbers(text)).total(), want.total())
    for g in ("synthétique", "réel, scan normal", "réel, très dégradé"):
        print(f"\n{g} ({sum(group(s) == g for s in stems)} pages)")
        for name, res in found.items():
            mine = [v for s, v in res.items() if group(s) == g]
            hit, total = sum(v[1] for v in mine), sum(v[2] for v in mine)
            print(f"  {name:22} {mean(v[0] for v in mine):6.1f} s/page (min {min(v[0] for v in mine):.1f}, max {max(v[0] for v in mine):.1f})  {hit}/{total} = {100 * hit / total:.1f} %")
    for s in stems:
        print(Path(s).name, {n: (round(r[s][0], 1), f"{r[s][1]}/{r[s][2]}") for n, r in found.items()})


if __name__ == "__main__":
    main()
