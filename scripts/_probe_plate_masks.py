"""Probe the painted albedo plates: where is the baked haze / glow / water?

Prints luma/saturation statistics for the lake plate and each provincial plate so the
alpha repack thresholds can be chosen from data instead of eyeballed.
"""
from __future__ import annotations

import os
import sys

import numpy as np
from PIL import Image

BASE = r".world_sandbox_assets\nirn_unified"


def stats(name: str, arr: np.ndarray) -> None:
    rgb = arr[..., :3].astype(np.float32) / 255.0
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx = rgb.max(axis=2)
    mn = rgb.min(axis=2)
    sat = np.where(mx > 1e-4, (mx - mn) / np.maximum(mx, 1e-4), 0.0)
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    water = (b > r + 0.06) & (b > g + 0.02) & (luma < 0.62)
    haze = (sat < 0.12) & (luma > 0.72) & ~water
    print(f"\n== {name}  {arr.shape[1]}x{arr.shape[0]}")
    print(f"   luma  mean={luma.mean():.3f} p05={np.percentile(luma, 5):.3f} p95={np.percentile(luma, 95):.3f}")
    print(f"   sat   mean={sat.mean():.3f} p05={np.percentile(sat, 5):.3f} p95={np.percentile(sat, 95):.3f}")
    print(f"   water {water.mean() * 100:5.2f}%   haze {haze.mean() * 100:5.2f}%")
    if water.any():
        wm = rgb[water].mean(axis=0)
        print(f"   water mean rgb = {wm.round(3).tolist()}")
    if haze.any():
        hm = rgb[haze].mean(axis=0)
        print(f"   haze  mean rgb = {hm.round(3).tolist()}  luma={luma[haze].mean():.3f} sat={sat[haze].mean():.3f}")


def load(path: str) -> np.ndarray:
    img = Image.open(path)
    if img.mode != "RGBA":
        img = img.convert("RGBA")
    return np.asarray(img)


def main() -> int:
    lake = os.path.join(BASE, "lake_rumare_integrated", "rumare_integrated_albedo.webp")
    if os.path.exists(lake):
        stats("lake_rumare_integrated", load(lake))
    for prov in sorted(os.listdir(os.path.join(BASE, "provincial_4k"))):
        p = os.path.join(BASE, "provincial_4k", prov, "albedo_4k.webp")
        if os.path.exists(p):
            stats(prov, load(p))
    tam = os.path.join(BASE, "tamriel_textures", "tamriel_albedo_4k.png")
    if os.path.exists(tam):
        stats("tamriel_atlas", load(tam))
    return 0


if __name__ == "__main__":
    sys.exit(main())
