"""Build awkward input files from one synthetic report: rotations, fax and JPEG 2000 PDFs, loose images."""

from pathlib import Path

import pymupdf
from PIL import Image

OUT = Path("data/synth_cases")


def page(stem: str, n: int = 0) -> Image.Image:
    """Render one scanned page at 200 dpi."""
    pix = pymupdf.open(f"data/synth/{stem}.scan.pdf")[n].get_pixmap(dpi=200)
    return Image.frombytes("RGB", (pix.width, pix.height), pix.samples)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    first, second = page("00_ville"), page("00_ville", 1)
    first.rotate(180).save(OUT / "envers.pdf", resolution=200)
    first.rotate(90, expand=True).save(OUT / "couche_gauche.pdf", resolution=200)
    first.rotate(-90, expand=True).save(OUT / "couche_droite.pdf", resolution=200)
    page("05_zebre").convert("1").save(OUT / "fax_ccitt.pdf", resolution=200)
    first.convert("RGBA").save(OUT / "jpeg2000.pdf", resolution=200)
    first.save(OUT / "page1.jpg", quality=80)
    second.save(OUT / "page2.png")
    doc = pymupdf.open("data/synth/00_ville.scan.pdf")
    doc.save(OUT / "protege.pdf", encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="x", owner_pw="y")
    for f in OUT.glob("*.pdf"):
        d = pymupdf.open(f)
        print(f.name, "chiffré" if d.needs_pass else [d.xref_get_key(i[0], "Filter")[1] for i in d[0].get_images()])
