"""Time Granite Docling V2 500M on CPU and count the numbers it reads correctly.

Usage: uv run --group granite bench/granite.py data/synth/00_ville [...]
"""

import json
import re
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

import pymupdf
import torch
from PIL import Image
from transformers import AutoModelForImageTextToText, AutoProcessor

MODEL = "ibm-granite/granite-docling-v2-500m"


def numbers(text: str) -> Counter[str]:
    """Bag of the numbers present in a text, with dots as decimal separators."""
    return Counter(re.findall(r"\d+(?:\.\d+)?", text.replace(",", ".")))


def prepare(processor: Any, chat: list[dict[str, Any]], fine: bool) -> Any:
    """Turn the page and the prompt into model inputs, at one of the two vision resolutions."""
    return processor.apply_chat_template(chat, add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt", processor_kwargs={"fine_route": fine})


def main() -> None:
    """Read the first page of each document given on the command line."""
    processor = AutoProcessor.from_pretrained(MODEL)
    model = AutoModelForImageTextToText.from_pretrained(MODEL, dtype=torch.float32).eval()
    for stem in sys.argv[1:]:
        truth = json.loads(Path(f"{stem}.json").read_text(encoding="utf-8"))
        pix = pymupdf.open(f"{stem}.scan.pdf")[0].get_pixmap(dpi=200)
        image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        chat = [{"role": "user", "content": [{"type": "image", "image": image}, {"type": "text", "text": "<doclang>"}]}]
        start = time.perf_counter()
        with torch.inference_mode():
            # As the model card prescribes: a router picks 64 or 256 vision tokens per tile.
            inputs = prepare(processor, chat, fine=False)
            fine = bool(model.model.predict_fine_route(inputs["pixel_values"], inputs["pixel_attention_mask"])[0])
            if fine:
                inputs = prepare(processor, chat, fine=True)
            out = model.generate(**inputs, max_new_tokens=6000, do_sample=False)
        seconds = time.perf_counter() - start
        tokens = out.shape[1] - inputs["input_ids"].shape[1]
        text = processor.decode(out[0, inputs["input_ids"].shape[1] :], skip_special_tokens=False)
        Path("bench/out").mkdir(exist_ok=True)
        Path(f"bench/out/granite_{Path(stem).name}.txt").write_text(text, encoding="utf-8")
        want: Counter[str] = Counter()
        for row in truth["rows"]:
            if row["page"] == 1:
                want += numbers(" ".join([row["value"], row["lo"], row["hi"], *row["priors"].values()]))
        hit = sum((want & numbers(re.sub(r"<[^>]+>", " ", text))).values())
        print(f"{Path(stem).name} {truth['profile']}: {seconds:.0f} s, {tokens} tokens, lecture {'fine' if fine else 'normale'}, {hit}/{want.total()} nombres", flush=True)


if __name__ == "__main__":
    main()
