"""Measure how much of each albedo plate the terrain shader would mistake for water.

The shader (planetary_shaders/surface.js, inlandLakeMask) classifies a pixel as water when
    blueDominance = smoothstep(0.010, 0.040, b - r)
    waterCore     = smoothstep(0.030-aa, 0.036+aa, (b-r)*0.72 + (g-r)*0.28) * blueDominance
with aa = max(0.014, fwidth*1.35) ~ 0.014 in the plate's own resolution. Any land pixel that
trips it is painted as shallow water -> a pale cyan sheet over the shore.

This prints, per plate: real painted water (b-r > 0.05, what forge_plate_alpha.py suppresses)
vs. shader-detected water (what the engine actually acts on). The gap is the bug.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from forge_plate_alpha import DEFAULT_ROOT, plate_paths  # noqa: E402


def shader_water(rgb: np.ndarray) -> np.ndarray:
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    aa = 0.014
    hue = (b - r) * 0.72 + (g - r) * 0.28
    blue_dom = np.clip((b - r - 0.010) / (0.040 - 0.010), 0.0, 1.0)
    blue_dom = blue_dom * blue_dom * (3 - 2 * blue_dom)
    lo, hi = 0.030 - aa, 0.036 + aa
    core = np.clip((hue - lo) / (hi - lo), 0.0, 1.0)
    core = core * core * (3 - 2 * core)
    return (core * blue_dom) > 0.5


def painted_water(rgb: np.ndarray) -> np.ndarray:
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return ((b - r) > 0.05) & (g >= r - 0.01) & (luma < 0.82)


def main() -> int:
    only = sys.argv[1] if len(sys.argv) > 1 else None
    paths = plate_paths(DEFAULT_ROOT, only)
    print(f"{'plate':44s} {'size':>9s} {'painted':>8s} {'shader':>8s} {'false':>8s} {'alpha0':>8s}")
    for p in paths:
        img = Image.open(p)
        rgb = np.asarray(img.convert("RGB"), dtype=np.float32) / 255.0
        if img.mode == "RGBA":
            a = np.asarray(img, dtype=np.float32)[..., 3] / 255.0
        else:
            a = np.ones(rgb.shape[:2], dtype=np.float32)
        paint = painted_water(rgb)
        shad = shader_water(rgb)
        false = shad & (~paint) & (a > 0.5)
        name = p.parent.name
        print(
            f"{name:44s} {rgb.shape[1]:>4d}x{rgb.shape[0]:<4d} "
            f"{paint.mean() * 100:7.1f}% {shad.mean() * 100:7.1f}% "
            f"{false.mean() * 100:7.1f}% {(a < 0.5).mean() * 100:7.1f}%"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
