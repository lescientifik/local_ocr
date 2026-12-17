"""Remove internal channels that are useless for French lab reports, and refit the layer after them by least squares.

usage: uv run --no-project --with onnx --with onnxruntime --with opencv-python-headless --with pillow tools/prune.py stats <light|careful> <out.npz>
       uv run ... tools/prune.py choose <stats.npz> <tolerance> <out.npz>     (then tools/convert.py --prune=<out.npz>)

`stats` runs the original model on calibration lines: boxes of the synthetic series `synth` and `synth_final`, and random French
lines in all the fonts of this computer. The genuine excerpts are never used here, so that they stay an honest test.
For each "expand, GELU, reduce" block, channels are then removed one by one, the cheapest first (optimal brain surgeon rule):
the reduce layer is refitted after each removal, and `tolerance` is the accepted error relative to the variance of the block output.
"""

import json
import random
import sys
from collections import defaultdict
from collections.abc import Iterator
from pathlib import Path

import cv2
import numpy as np
import onnx
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont

sys.path.extend(["synth", "tools"])
from convert import Graph  # noqa: E402
from degrade import PROFILES, degrade  # noqa: E402

MODELS = {"light": "tiny", "careful": "small"}
READ = Path("bench/out/read/q5")
WORDS = (
    "Hématologie Biochimie Numération globulaire Hémoglobine Hématocrite Leucocytes Plaquettes Polynucléaires neutrophiles éosinophiles basophiles Lymphocytes Monocytes "
    "Réticulocytes Vitesse de sédimentation Protéine réactive Créatinine Urée Sodium Potassium Chlorures Bicarbonates Calcium Phosphore Magnésium Glycémie à jeun Cholestérol "
    "Triglycérides Bilirubine totale conjuguée libre Transaminases Phosphatases alcalines Gamma GT Ferritine Fer sérique Transferrine Coefficient de saturation Vitamine B12 D "
    "Folates TSH T4 T3 PSA Troponine BNP Procalcitonine Albumine Protides Électrophorèse Immunoglobulines INR TCA Fibrinogène D-dimères Prothrombine Estradiol Testostérone "
    "Résultats Valeurs de référence Antérieur Unités Examen Analyse Technique Méthode Interprétation Patient Né(e) le Docteur Laboratoire Prélèvement du Édité Page sur Validé par "
    "Madame Monsieur rue de la avenue du boulevard 75012 PARIS Téléphone Dossier N° Demande Prescripteur Sang Urines Sérum Plasma inférieur supérieur entre normal positif négatif "
    "absence présence traces limpide jaune cellules épithéliales hématies cristaux germes culture œdème cœur naïf où août façon reçu très près même être Noël Saint-Étienne"
).split()
UNITS = "g/L g/dL mg/L mg/dL µg/L ng/mL pg/mL mmol/L µmol/L nmol/L pmol/L U/L UI/L mUI/L kUI/L G/L T/L Giga/L Téra/L /mm3 /mm³ % fL µ3 pg mm mm/h ml/mn mL/min mL/min/1,73m² sec mEq/L g/24h mg/g g/100ml 10^9/L 10*12/L".split()


def phrase(r: random.Random) -> str:
    """Return a random line that could be printed on a report."""

    def number() -> str:
        x = r.random()
        if x < 0.25:
            return str(r.randint(0, 999))
        if x < 0.35:
            return f"{r.randint(1, 999)} {r.randint(0, 999):03d}"
        return f"{r.uniform(0, 10 ** r.randint(0, 3)):.{r.randint(1, 3)}f}".replace(".", r.choice(",,,."))

    def words(a: int, b: int) -> str:
        s = " ".join(r.choice(WORDS) for _ in range(r.randint(a, b)))
        return r.choice([s, s, s.upper(), s.capitalize()])

    a, b, date = number(), number(), f"{r.randint(1, 28):02d}/{r.randint(1, 12):02d}/{r.choice(['', '20'])}{r.randint(10, 30)}"
    bounds = r.choice([f"({a} - {b})", f"{a} à {b}", f"[{a}-{b}]", f"{a} – {b}", f"< {a}", f"> {a}", f"(<{a})", f"Inf. à {a}", f"{a} - {b} {r.choice(UNITS)}", f"N : {a} à {b}"])
    return r.choice(
        [
            a,
            a,
            a,
            f"{a} {r.choice(UNITS)}",
            f"{a} {r.choice(UNITS)}",
            r.choice(UNITS),
            bounds,
            bounds,
            date,
            words(1, 1),
            words(1, 3),
            words(2, 6),
            f"{words(1, 3)} {'.' * r.randint(5, 40)} {a}",
            f"{words(1, 2)} : {a} {r.choice(UNITS)}",
            f"{date} {r.randint(0, 23):02d}:{r.randint(0, 59):02d}",
            f"{a} {r.choice('*+HB')}",
        ]
    )


def font_lines(count: int, seed: int) -> Iterator[np.ndarray]:
    """Print random lines in many fonts, scan them like the synthetic pages, and cut them out."""
    r, rng = random.Random(seed), np.random.default_rng(seed)
    fonts = []
    for f in sorted(Path("C:/Windows/Fonts").glob("*.ttf")):
        try:
            font = ImageFont.truetype(str(f), 40)
            marks = [font.getmask(c).getbbox() for c in "é8Wµ"]
            if None not in marks and bytes(font.getmask("é")) != bytes(font.getmask("ÿ")) and bytes(font.getmask("8")) != bytes(font.getmask("3")):
                fonts.append(str(f))
        except OSError:
            continue
    fonts = [f for f in fonts if not any(x in f.lower() for x in ("symbol", "wingding", "webding", "segmdl", "segoeic", "holomdl", "marlett", "emoji", "script", "ink"))]
    done = 0
    while done < count:
        page, boxes, y = Image.new("L", (1654, 2339), 255), [], 60
        draw = ImageDraw.Draw(page)
        while y < 2200:
            font = ImageFont.truetype(r.choice(fonts), r.randint(20, 40))
            x = r.randint(60, 200)
            tallest = 0
            while x < 1300:
                left, top, right, bottom = draw.textbbox((x, y), s := phrase(r), font=font)
                if right > 1620:
                    break
                draw.text((x, y), s, font=font, fill=r.choice([0, 0, 0, 40, 80]))
                pad = (bottom - top) * r.uniform(0.15, 0.4)
                boxes.append((left - pad * r.uniform(0.3, 1.2), top - pad, right + pad * r.uniform(0.3, 1.2), bottom + pad))
                tallest, x = max(tallest, bottom - y), int(right + r.randint(40, 200))
            y += int(tallest + r.randint(14, 40))
        code = degrade(np.asarray(page), r.choice(list(PROFILES)), rng)
        scan = levels(cv2.imdecode(np.frombuffer(code, np.uint8), cv2.IMREAD_GRAYSCALE))
        for b in boxes:
            yield crop(scan, b)
            done += 1


def levels(g: np.ndarray) -> np.ndarray:
    """Stretch levels like the engine."""
    lo, hi = np.quantile(g[::2, ::2], [0.004, 0.5])
    return g if hi - lo < 25 else np.clip((g.astype(np.float32) - lo) / (hi - lo) * 255, 0, 255).astype(np.uint8)


def crop(g: np.ndarray, b: tuple[float, float, float, float]) -> np.ndarray:
    """Cut a box and scale it to 48 rows."""
    x0, y0, x1, y1 = (max(0, round(v)) for v in b)
    part = g[y0 : max(y1, y0 + 4), x0 : max(x1, x0 + 4)]
    w = max(24, round(part.shape[1] * 48 / part.shape[0]))
    return cv2.resize(part, (w, 48), interpolation=cv2.INTER_AREA if part.shape[0] > 48 else cv2.INTER_LINEAR)


def page_lines(careful: bool, count: int) -> Iterator[np.ndarray]:
    """Cut the boxes found by the engine on the synthetic calibration series."""
    found = []
    for series in ("synth", "synth_final"):
        for d in json.loads(Path(f"bench/out/pages/{series}/index.json").read_text(encoding="utf-8")):
            pages = json.loads((READ / f"{series}-{d['doc']}.json").read_text(encoding="utf-8"))["pages"]
            for p, read in zip(d["pages"], pages, strict=True):
                found.extend((p, line["box"]) for line in read["lines"] if "second" in line or not careful)
    random.Random(1).shuffle(found)
    cache: dict[str, np.ndarray] = {}
    for p, b in sorted(found[:count], key=lambda f: f[0]["file"]):
        if p["file"] not in cache:
            # The boxes refer to the straightened page; a small skew hardly matters for statistics.
            cache = {p["file"]: levels(np.fromfile(f"bench/out/pages/{p['file']}", np.uint8).reshape(p["h"], p["w"]))}
        yield crop(cache[p["file"]], (b["x0"], b["y0"], b["x1"], b["y1"]))


def blocks(g: Graph) -> list[tuple[str, str, np.ndarray, np.ndarray]]:
    """List the fused blocks: name of the GELU output, name of the block output, weights and bias of the reduce layer."""
    out = []
    for n in g.nodes:
        nxt = g.only(n.out, "Conv")
        if n.op == "Conv" and n.act == "gelu" and nxt is not None and nxt.w is not None and nxt.b is not None and nxt.w.shape[2:] == (1, 1) and n.w is not None and n.w.shape[2:] == (1, 1) and nxt.act == "":
            res = g.only(nxt.out, "Add")
            out.append((n.out, res.out if res is not None and n.ins[0] in res.ins else nxt.out, nxt.w[:, :, 0, 0], nxt.b))
    return out


def stats(which: str, dst: Path, pages: int = 3500, fonts: int = 6000) -> None:
    """Accumulate second-order statistics of every block on the calibration lines."""
    path = Path(f"models/PP-OCRv6_{MODELS[which]}_rec_onnx/inference.onnx")
    found = blocks(Graph(path))
    model = onnx.load(str(path))
    del model.graph.output[:]
    model.graph.output.extend(onnx.helper.make_empty_tensor_value_info(n) for b in found for n in b[:2])
    print("running", flush=True)
    session = ort.InferenceSession(model.SerializeToString(), providers=["CPUExecutionProvider"])
    total: dict[str, np.ndarray] = {}
    count: dict[str, int] = defaultdict(int)
    lines = [*page_lines(which == "careful", pages), *font_lines(fonts, 4242)]
    lines.sort(key=lambda x: x.shape[1])
    print(len(lines), "lines", flush=True)
    for i in range(0, len(lines), 16):
        if i % 1600 == 0:
            print(i, flush=True)
        group = lines[i : i + 16]
        width = -(-max(x.shape[1] for x in group) // 8) * 8
        if width > 1600:
            continue
        x = np.zeros((len(group), 1, 48, width), np.float32)
        for k, g in enumerate(group):
            x[k, 0, :, : g.shape[1]] = g / 127.5 - 1
        got = session.run(None, {"x": np.repeat(x, 3, axis=1)})
        for (mid, *_rest), h, y in zip(found, got[::2], got[1::2], strict=True):
            h, y = (v.transpose(0, 2, 3, 1).reshape(-1, v.shape[1])[i % 5 :: 5].astype(np.float32) for v in (h, y))
            for key, v in ((f"{mid}|c", h.T @ h), (f"{mid}|m", h.sum(0)), (f"{mid}|y", y.sum(0)), (f"{mid}|yy", (y * y).sum(0))):
                total[key] = total[key] + v if key in total else v
            count[mid] += len(h)
    data: dict[str, np.ndarray] = {}
    for mid, _block, w, b in found:
        n = count[mid]
        mean, ymean = total[f"{mid}|m"] / n, total[f"{mid}|y"] / n
        data |= {f"{mid}|cov": total[f"{mid}|c"] / n - np.outer(mean, mean), f"{mid}|mean": mean, f"{mid}|var": total[f"{mid}|yy"] / n - ymean**2, f"{mid}|w": w, f"{mid}|b": b}
    np.savez(dst, **data)  # ty: ignore[invalid-argument-type]


def choose(src: Path, tolerance: float, dst: Path) -> None:
    """Remove channels of every block until the tolerance is reached."""
    data, out = np.load(src), {}
    cost = kept_cost = 0
    for mid in dict.fromkeys(k.split("|")[0] for k in data.files):
        cov, mean, w, b = data[f"{mid}|cov"], data[f"{mid}|mean"], data[f"{mid}|w"].astype(np.float64), data[f"{mid}|b"]
        importance = 1 / np.maximum(data[f"{mid}|var"], 1e-9) / len(w)
        m = len(cov)
        # A little noise on every channel keeps the refitted weights small and quantisation harmless.
        p = np.linalg.inv(cov + np.eye(m) * 1e-3 * np.trace(cov) / m)
        v, alive, spent, removed = w.copy(), np.ones(m, bool), 0.0, []
        path = []
        for _ in range(m - 8):
            price = np.where(alive, (importance[:, None] * v**2).sum(0) / np.where(alive, np.diag(p), 1), np.inf)
            j = int(price.argmin())
            if spent + price[j] > tolerance:
                break
            spent += price[j]
            v -= np.outer(v[:, j], p[j] / p[j, j])
            p = p - np.outer(p[:, j], p[j]) / p[j, j]
            alive[j] = False
            removed.append(j)
            path.append((v.copy(), alive.copy()) if alive.sum() % 8 == 0 else None)
        best = next((s for s in reversed(path) if s is not None), None)
        if best is not None:
            v, alive = best
            keep = np.flatnonzero(alive)
            out |= {f"{mid}|keep": keep, f"{mid}|w": v[:, keep].astype(np.float32), f"{mid}|b": (b + w @ mean - v[:, keep] @ mean[keep]).astype(np.float32)}
        k = m if best is None else int(best[1].sum())
        rows = {768: 3, 384: 6}.get(m, 12 if m <= 192 else 3)
        cost, kept_cost = cost + m * rows * len(w), kept_cost + k * rows * len(w)
        print(f"{mid[-22:]:>24} {m:4d} -> {k:4d}")
    np.savez(dst, **out)  # ty: ignore[invalid-argument-type]
    print(f"cost of the blocks: {100 * kept_cost / cost:.0f} %")


if __name__ == "__main__":
    if sys.argv[1] == "stats":
        stats(sys.argv[2], Path(sys.argv[3]))
    else:
        choose(Path(sys.argv[2]), float(sys.argv[3]), Path(sys.argv[4]))
