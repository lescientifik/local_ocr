"""More scans of the genuine excerpts, to detect small quality changes: 5 excerpts x 6 scan qualities x COPIES, in data/real_plus.

usage: uv run tools/real_more.py [copies] [first seed] [folder]. The text is genuine, the scan defects are simulated. Stays on this machine.
"""

import io
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import pymupdf
from PIL import Image
from real_truth import TRUTH

sys.path.insert(0, "synth")
from degrade import PROFILES, degrade  # noqa: E402

SRC, OUT = Path("data/real"), Path(sys.argv[3] if len(sys.argv) > 3 else "data/real_plus")


def main() -> None:
    """Write the scans and their truth."""
    copies, seed = (int(a) for a in (sys.argv[1:] + ["4", "7000"][len(sys.argv) - 1 :])[:2])
    OUT.mkdir(exist_ok=True)
    for name in TRUTH:
        crop = np.asarray(Image.open(SRC / f"{name}.png").convert("L"))
        truth = json.loads((SRC / f"{name}_bureau.json").read_text(encoding="utf-8"))
        for profile, (dpi, *_rest) in PROFILES.items():
            for copy in range(copies):
                seed += 1
                rng = np.random.default_rng(seed)
                width = round(1500 * min(dpi, 200) / 200)
                page = np.full((round(width * 2339 / 1500), round(width * 1654 / 1500)), 255, np.uint8)
                small = cv2.resize(crop, (width, crop.shape[0] * width // crop.shape[1]), interpolation=cv2.INTER_AREA)
                top, left = int(rng.integers(width // 10, width // 2)), int(rng.integers(width // 50, width // 15))
                page[top : top + small.shape[0], left : left + width] = small
                doc = pymupdf.open()
                p = doc.new_page(width=595, height=842)
                p.insert_image(p.rect, stream=io.BytesIO(degrade(page, profile, rng)))
                doc.save(OUT / f"{name}_{profile}_{copy}.scan.pdf")
                (OUT / f"{name}_{profile}_{copy}.json").write_text(json.dumps(truth | {"profile": profile}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(len(list(OUT.glob("*.scan.pdf"))), "scans")


if __name__ == "__main__":
    main()
