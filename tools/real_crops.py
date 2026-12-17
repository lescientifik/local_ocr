"""Crop the genuine report excerpts out of the public brochure, at scan resolution.

The crops stay in data/real/ (local, never published); only the numbers transcribed in real_truth.py are tracked.
"""

from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image

SRC = Path("data/real/raw/actions_traitements.pdf")
OUT = Path("data/real")
# page, (x0, y0, x1, y1) as fractions of the page
CROPS: dict[str, tuple[int, tuple[float, float, float, float]]] = {
    "nfs_normale": (45, (0.05, 0.325, 0.93, 0.535)),
    "nfs_anemie": (45, (0.05, 0.565, 0.96, 0.705)),
    "renal_normal": (47, (0.05, 0.27, 0.98, 0.50)),
    "lipides": (52, (0.03, 0.37, 0.93, 0.565)),
    "hepatique_perturbe": (55, (0.05, 0.51, 0.93, 0.765)),
}

if __name__ == "__main__":
    for name, (n, (a, b, c, d)) in CROPS.items():
        doc = pymupdf.open(SRC)
        page = doc[n - 1]
        w, h = page.rect.width, page.rect.height
        pix = page.get_pixmap(dpi=350, clip=pymupdf.Rect(a * w, b * h, c * w, d * h))
        img = np.array(Image.frombytes("RGB", (pix.width, pix.height), pix.samples))
        Image.fromarray(img).save(OUT / f"{name}.png")
        print(name, img.shape, page.rect)
