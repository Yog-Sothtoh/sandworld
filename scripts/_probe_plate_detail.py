"""Probe: does local detail (std over a window) separate painted wash from real plate content?"""
from __future__ import annotations

import os

import numpy as np
from PIL import Image, ImageFilter

BASE = r".world_sandbox_assets\nirn_unified"


def local_std(luma: Image.Image, radius: int = 16) -> np.ndarray:
    arr = np.asarray(luma, dtype=np.float32) / 255.0
    img = Image.fromarray((arr * 255).astype(np.uint8))
    k = radius * 2 + 1
    mean = np.asarray(img.filter(ImageFilter.BoxBlur(radius)), dtype=np.float32) / 255.0
    sq = np.asarray(
        Image.fromarray((arr * arr * 255).astype(np.uint8)).filter(ImageFilter.BoxBlur(radius)),
        dtype=np.float32,
    ) / 255.0
    var = np.maximum(sq - mean * mean, 0.0)
    return np.sqrt(var)


def report(name: str, path: str) -> None:
    img = Image.open(path).convert("RGB")
    if img.width > 2048:
        img = img.resize((2048, int(2048 * img.height / img.width)), Image.LANCZOS)
    luma = img.convert("L")
    std = local_std(luma)
    rgb = np.asarray(img, dtype=np.float32) / 255.0
    b, r = rgb[..., 2], rgb[..., 0]
    water = (b > r + 0.06) & (b > rgb[..., 1] + 0.02)
    flat = std < 0.012
    print(f"{name:22s} std mean={std.mean():.4f} p10={np.percentile(std, 10):.4f} "
          f"p90={np.percentile(std, 90):.4f} | flat(std<0.012)={flat.mean() * 100:5.1f}% "
          f"water={water.mean() * 100:5.1f}%")


def main() -> None:
    report("lake_rumare", os.path.join(BASE, "lake_rumare_integrated", "rumare_integrated_albedo.webp"))
    for prov in sorted(os.listdir(os.path.join(BASE, "provincial_4k"))):
        p = os.path.join(BASE, "provincial_4k", prov, "albedo_4k.webp")
        if os.path.exists(p):
            report(prov, p)
    report("tamriel_atlas", os.path.join(BASE, "tamriel_textures", "tamriel_albedo_4k.png"))


if __name__ == "__main__":
    main()
