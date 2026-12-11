"""Repack painted albedo plates so they stop painting water onto land.

The provincial / lake albedo plates are painted maps. Their water bodies carry a wide
lighter-teal rim (the painted shallows), and the plate's coastline does not coincide with
the real terrain mesh. Once such a plate is blended into the terrain albedo, that rim lands
on actual land and reads as a pale fog band along every shore.

This tool is the data-side fix agreed for that: each plate keeps its land colour and gets an
alpha channel that is 0 wherever the plate paints water (body + rim, slightly dilated and
feathered). The renderer treats alpha as "this plate is not authoritative here" and falls
back to the coarser plate / global map, whose water handling is correct.

Originals are zipped to the project root once before anything is overwritten.

Usage:
    python scripts/forge_plate_alpha.py --dry-run
    python scripts/forge_plate_alpha.py
"""

from __future__ import annotations

import argparse
import io
import os
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ROOT = PROJECT_ROOT / ".world_sandbox_assets" / "nirn_unified"
BACKUP_ZIP = PROJECT_ROOT / "_archive_plate_albedo_pre_alpha_20261211.zip"

# Rim dilation as a fraction of the plate's short side: the painted shallow band is roughly
# 1% of the plate width, and the mask needs to cover it plus a little slack.
RIM_FRACTION = 0.009
# Feather ramp: below LOW the plate is fully authoritative, above HIGH fully suppressed.
FEATHER_LOW = 0.15
FEATHER_HIGH = 0.50


def plate_paths(root: Path, only: str | None) -> list[Path]:
    paths: list[Path] = []
    prov_dir = root / "provincial_4k"
    if prov_dir.is_dir():
        for prov in sorted(os.listdir(prov_dir)):
            p = prov_dir / prov / "albedo_4k.webp"
            if p.exists():
                paths.append(p)
    lake = root / "lake_rumare_integrated" / "rumare_integrated_albedo.webp"
    if lake.exists():
        paths.append(lake)
    atlas = root / "tamriel_textures" / "tamriel_albedo_4k.png"
    if atlas.exists():
        paths.append(atlas)
    if only:
        paths = [p for p in paths if only in str(p)]
    return paths


def water_mask(rgb: np.ndarray) -> np.ndarray:
    """Painted water: bluer than red, green not below red, not blown out."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return ((b - r) > 0.05) & (g >= r - 0.01) & (luma < 0.82)


def build_alpha(water: np.ndarray, rim_px: int) -> np.ndarray:
    """Dilate the water mask to swallow the painted rim, then turn it into a soft alpha."""
    mask_img = Image.fromarray((water * 255).astype(np.uint8))
    grown = mask_img.filter(ImageFilter.GaussianBlur(max(1.0, rim_px * 0.6)))
    m = np.asarray(grown, dtype=np.float32) / 255.0
    alpha = 1.0 - np.clip((m - FEATHER_LOW) / (FEATHER_HIGH - FEATHER_LOW), 0.0, 1.0)
    return alpha


def pack(path: Path, dry_run: bool, preview_dir: Path | None) -> dict:
    img = Image.open(path)
    rgb_img = img.convert("RGB")
    rgb = np.asarray(rgb_img, dtype=np.float32) / 255.0
    h, w = rgb.shape[:2]
    water = water_mask(rgb)
    rim_px = max(4, int(round(min(w, h) * RIM_FRACTION)))
    alpha = build_alpha(water, rim_px)

    rgba = np.dstack([(rgb * 255).astype(np.uint8), (alpha * 255).astype(np.uint8)])
    out = Image.fromarray(rgba, mode="RGBA")

    if preview_dir:
        preview_dir.mkdir(parents=True, exist_ok=True)
        thumb = max(320, w // 6)
        out.convert("RGB").resize((thumb, int(thumb * h / w)), Image.LANCZOS).save(
            preview_dir / f"{path.parent.name or 'atlas'}_rgb.png"
        )
        Image.fromarray((alpha * 255).astype(np.uint8)).resize(
            (thumb, int(thumb * h / w)), Image.LANCZOS
        ).save(preview_dir / f"{path.parent.name or 'atlas'}_alpha.png")

    info = {
        "path": str(path),
        "size": f"{w}x{h}",
        "water_pct": round(float(water.mean()) * 100, 1),
        "suppressed_pct": round(float((alpha < 0.5).mean()) * 100, 1),
        "rim_px": rim_px,
    }

    if dry_run:
        info["bytes_before"] = path.stat().st_size
        info["bytes_after"] = "dry-run"
        return info

    buf = io.BytesIO()
    out.save(buf, format="WEBP", quality=94, method=6)
    data = buf.getvalue()
    with open(path, "wb") as fh:
        fh.write(data)
    info["bytes_before"] = None
    info["bytes_after"] = len(data)
    return info


def ensure_backup(paths: list[Path]) -> None:
    if BACKUP_ZIP.exists():
        print(f"[backup] already exists: {BACKUP_ZIP.name}")
        return
    with zipfile.ZipFile(BACKUP_ZIP, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in paths:
            zf.write(p, arcname=str(p.relative_to(PROJECT_ROOT)))
    print(f"[backup] {BACKUP_ZIP.name} ({BACKUP_ZIP.stat().st_size / 1024 / 1024:.1f} MB, {len(paths)} files)")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=str(DEFAULT_ROOT))
    ap.add_argument("--only", default=None, help="substring filter on plate path")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--preview-dir", default=None)
    args = ap.parse_args()

    root = Path(args.root)
    paths = plate_paths(root, args.only)
    if not paths:
        print("no plates found")
        return 1

    if not args.dry_run:
        ensure_backup(paths)

    preview_dir = Path(args.preview_dir) if args.preview_dir else None
    t0 = time.time()
    for p in paths:
        info = pack(p, args.dry_run, preview_dir)
        rel = p.relative_to(root)
        print(
            f"[{'dry' if args.dry_run else 'pack'}] {str(rel):48s} {info['size']:>9s} "
            f"water={info['water_pct']:5.1f}% suppressed={info['suppressed_pct']:5.1f}% "
            f"rim={info['rim_px']}px"
        )
    print(f"done in {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
