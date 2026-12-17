"""Turn digital PDFs into realistic flatbed scans (skew, grain, weak contrast, JPEG, 1-bit)."""

import io
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import pymupdf

SRC = Path(sys.argv[1]) if len(sys.argv) > 1 and __name__ == "__main__" else Path("data/synth")
# name: dpi, blur sigma, grain, black level, white level, max skew (deg), jpeg quality, one-bit
PROFILES: dict[str, tuple[int, float, float, int, int, float, int, bool]] = {
    "propre": (300, 0.6, 3, 25, 250, 0.4, 85, False),
    "bureau": (200, 0.7, 7, 45, 240, 1.2, 70, False),
    "pale": (200, 0.9, 9, 120, 232, 1.8, 60, False),
    "grain": (200, 0.9, 20, 60, 215, 2.5, 50, False),
    "compresse": (150, 0.6, 6, 50, 238, 1.5, 38, False),
    "fax": (200, 0.6, 14, 30, 235, 1.0, 0, True),
}


def degrade(img: np.ndarray, profile: str, rng: np.random.Generator) -> bytes:
    """Apply one scan profile to a grey page and encode it."""
    _, blur, grain, black, white, skew, quality, one_bit = PROFILES[profile]
    h, w = img.shape
    angle = float(rng.uniform(-skew, skew))
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1)
    m[:, 2] = m[:, 2] + rng.uniform(-6, 6, 2)
    x = cv2.warpAffine(img, m, (w, h), flags=cv2.INTER_CUBIC, borderValue=(255,)).astype(np.float32)
    x = cv2.GaussianBlur(x, (0, 0), blur)
    x = black + x / 255 * (white - black)
    x *= np.linspace(1, rng.uniform(0.93, 1), w, dtype=np.float32)[None, :]  # uneven lamp
    noise = rng.normal(0, grain, (h, w)).astype(np.float32)
    x = x + cv2.GaussianBlur(noise, (0, 0), 0.6) * 1.6
    for _ in range(int(rng.integers(5, 40))):  # dust
        cv2.circle(x, (int(rng.integers(w)), int(rng.integers(h))), int(rng.integers(1, 3)), float(rng.uniform(60, 200)), -1)
    out = np.clip(x, 0, 255).astype(np.uint8)
    if one_bit:
        out = np.where(out > 150, 255, 0).astype(np.uint8)
        return cv2.imencode(".png", out)[1].tobytes()
    return cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, quality])[1].tobytes()


def main() -> None:
    """Write a scanned PDF next to every digital one."""
    names = list(PROFILES)
    for i, path in enumerate(sorted(SRC.glob("*.digital.pdf"))):
        stem = path.name.removesuffix(".digital.pdf")
        # Shift by one profile per block of 8 styles so styles and profiles are crossed.
        profile = names[(i + i // 8) % len(names)]
        rng = np.random.default_rng(i + (0 if SRC.name == "synth" else 500))
        src, out = pymupdf.open(path), pymupdf.open()
        for page in src:
            dpi = PROFILES[profile][0]
            pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY)
            img = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)
            new = out.new_page(width=page.rect.width, height=page.rect.height)
            new.insert_image(new.rect, stream=io.BytesIO(degrade(img, profile, rng)))
        out.save(SRC / f"{stem}.scan.pdf")
        truth_path = SRC / f"{stem}.json"
        truth = json.loads(truth_path.read_text(encoding="utf-8"))
        if truth["pages"] != len(src):
            raise SystemExit(f"{stem}: {truth['pages']} pages expected, {len(src)} printed")
        truth["profile"] = profile
        truth_path.write_text(json.dumps(truth, ensure_ascii=False, indent=1), encoding="utf-8")
        print(stem, profile, len(src), len(truth["rows"]))


if __name__ == "__main__":
    main()
