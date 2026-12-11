"""Prototype the water+rim mask on the lake plate and preview what survives.

Writes a side-by-side: original / water mask / plate with water removed (what the shader
would paint once alpha hides the painted water).
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

TMP = Path(r"C:\Users\Administrator\AppData\Local\Temp\ws_perf")
PLATE = Path(
    r"C:\download\sandworld-clean-v3\.world_sandbox_assets\nirn_unified"
    r"\lake_rumare_integrated\rumare_integrated_albedo.webp"
)


def water_mask(rgb: np.ndarray) -> np.ndarray:
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return ((b - r) > 0.05) & (g >= r - 0.01) & (luma < 0.82)


def main() -> None:
    img = Image.open(PLATE).convert("RGB")
    small = img.resize((1024, 1024), Image.LANCZOS)
    rgb = np.asarray(small, dtype=np.float32) / 255.0
    mask = water_mask(rgb)
    print(f"water fraction at 1024px: {mask.mean() * 100:.1f}%")

    # Scan a horizontal line through the lake to measure the painted rim width.
    for y in (380, 500, 620):
        row = mask[y]
        runs = []
        start = None
        for x, v in enumerate(row):
            if v and start is None:
                start = x
            elif not v and start is not None:
                runs.append((start, x - 1))
                start = None
        if start is not None:
            runs.append((start, len(row) - 1))
        print(f"y={y}: {len(runs)} water runs, first 3 = {runs[:3]}")

    mimg = Image.fromarray((mask * 255).astype(np.uint8))
    dilated = mimg.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(6))
    d = np.asarray(dilated, dtype=np.float32) / 255.0[0] if False else np.asarray(dilated, dtype=np.float32) / 255.0
    print(f"dilated water fraction: {(d > 0.5).mean() * 100:.1f}%")

    # Preview: keep land colour, paint hidden areas with a neutral grey so the surviving
    # land content is easy to judge.
    land = rgb.copy()
    hidden = d[..., None]
    land = land * (1 - hidden) + np.array([0.55, 0.55, 0.55]) * hidden
    land8 = (np.clip(land, 0, 1) * 255).astype(np.uint8)

    canvas = Image.new("RGB", (1024 * 3 + 20, 1024), (30, 26, 20))
    canvas.paste(small, (0, 0))
    canvas.paste(Image.fromarray((d * 255).astype(np.uint8)).convert("RGB"), (1034, 0))
    canvas.paste(Image.fromarray(land8), (2068, 0))
    canvas.resize((1500, 500), Image.LANCZOS).save(TMP / "lake_plate_mask_preview.png")
    print("preview ->", TMP / "lake_plate_mask_preview.png")


if __name__ == "__main__":
    main()
