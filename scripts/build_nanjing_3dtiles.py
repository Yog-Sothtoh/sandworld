#!/usr/bin/env python3
"""Round 2 Automated Nanjing 3D City Data & Cesium 3D Tiles 1.1 Pipeline.

Upgrades:
  1. Full Overture Maps `2026-11-18.0` building footprints (ML + OSM) via PyArrow S3
     merged with cached OSM Overpass heights/names + 12+ Nanjing landmark overrides.
  2. Real 3D Terrain DEM (`nanjing_dem.png`, 512x512 WGS-84 equirectangular Terrarium
     PNG, edge-feathered to 0m) + exact bilinear `dem_height(lon, lat)` foundation
     anchoring (`base = h_dem - 3.5m`, `roof = h_dem + building_height`).
  3. 8x8 Cesium 3D Tiles 1.1 `.glb` grid with `COLOR_0` architectural encoding
     (R=typology, G=centroid tone variation, B=clamp(height/180, 0, 1), A=1.0) and
     `TEXCOORD_0` wall/roof meter UVs (`uv.x < 0` for roof, `uv.x >= 0` wall perim/height).
  4. High-resolution local Esri World Imagery XYZ tile pyramid (`z=13..15` full Nanjing,
     `z=16` core urban + Purple Mountain + Hexi + Qilin Town) + `nanjing_sat.jpg` fallback.

Outputs:
  - .world_sandbox_assets/zetianji_2072/nanjing_3dtiles/{tileset.json, tile_r_c.glb, nanjing_dem.png, nanjing_sat.jpg}
  - .world_sandbox_assets/zetianji_2072/nanjing_sat_tiles/{z}/{x}/{y}.jpg
"""

from __future__ import annotations

import hashlib
import io
import json
import math
import re
import struct
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import numpy as np
import pyarrow.dataset as ds
import pyarrow.fs as pafs
import pyarrow.parquet as pq
import requests
from PIL import Image
from requests.adapters import HTTPAdapter
from shapely import from_wkb, simplify as shapely_simplify

# ---------------------------------------------------------------------------
# Constants & Configuration
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / ".world_sandbox_assets" / "zetianji_2072" / "nanjing_3dtiles"
SAT_PYRAMID_DIR = REPO_ROOT / ".world_sandbox_assets" / "zetianji_2072" / "nanjing_sat_tiles"
CACHE_DIR = Path("/tmp/nanjing_3dtiles_cache")

# Core Nanjing + Zetianji 2072 key zones (~32 km x 24 km)
WEST = 118.66
EAST = 119.00
SOUTH = 31.92
NORTH = 32.14

# Core z=16 street-level satellite bbox (Xinjiekou + Xuanwu + Hexi + Purple Mtn + Qilin)
Z16_WEST = 118.72
Z16_EAST = 118.96
Z16_SOUTH = 31.98
Z16_NORTH = 32.09

GRID_ROWS = 8
GRID_COLS = 8

OVERTURE_RELEASE = "2026-11-18.0"
OVERTURE_S3_PATH = f"overturemaps-us-west-2/release/{OVERTURE_RELEASE}/theme=buildings/type=building"

USER_AGENT = (
    "Mozilla/5.0 (compatible; Google-Agent; "
    "+https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)"
)
HTTP_HEADERS = {"User-Agent": USER_AGENT}

# WGS-84 ellipsoid constants
WGS84_A = 6378137.0
WGS84_F = 1.0 / 298.257223563
WGS84_E2 = 2.0 * WGS84_F - WGS84_F * WGS84_F

FOUNDATION_SKIRT_M = 3.5

# Iconic Nanjing landmarks: (name_hints, lat, lon, radius_m, target_height_m)
LANDMARK_OVERRIDES = [
    (["紫峰", "zifeng", "greenland"], 32.0628, 118.7798, 170.0, 450.0),
    (["国金中心", "nanjing ifc", "ifc"], 31.9915, 118.7235, 160.0, 381.0),
    (["金鹰世界", "golden eagle world"], 32.0255, 118.7365, 180.0, 368.0),
    (["德基", "deji"], 32.0448, 118.7842, 145.0, 338.0),
    (["青奥", "youth olympic"], 31.9958, 118.7160, 210.0, 315.0),
    (["金融城", "financial city"], 31.9985, 118.7275, 180.0, 260.0),
    (["青奥", "youth olympic"], 31.9968, 118.7172, 130.0, 255.0),
    (["新百", "金陵饭店", "jinling"], 32.0428, 118.7812, 125.0, 242.0),
    (["苏宁", "suning"], 32.0432, 118.7872, 135.0, 225.0),
    (["新街口", "中央商场"], 32.0412, 118.7832, 110.0, 210.0),
    (["奥体", "olympic"], 32.0085, 118.7245, 160.0, 195.0),
    (["河西", "hexi"], 31.9942, 118.7205, 120.0, 240.0),
]

# Urban CBD & Residential Hubs: (lat, lon, radius_km, min_h, max_h, kind)
URBAN_HUBS = [
    (32.0430, 118.7840, 2.0, 55.0, 260.0, "cbd"),      # Xinjiekou 新街口
    (32.0625, 118.7800, 1.6, 48.0, 210.0, "cbd"),      # Gulou / Zifeng 鼓楼
    (32.0000, 118.7250, 3.0, 52.0, 235.0, "cbd"),      # Hexi CBD 河西新城
    (32.0250, 118.7360, 1.8, 42.0, 165.0, "cbd"),      # Hexi North / Golden Eagle
    (31.9560, 118.8210, 2.5, 32.0, 115.0, "subcbd"),   # Baijiahu / Jiangning
    (32.0950, 118.9200, 3.5, 22.0, 72.0, "res_hub"),   # Xianlin 仙林
    (32.0150, 118.9280, 3.2, 18.0, 58.0, "qilin"),     # Qilin Town 麒麟镇
    (32.0880, 118.7450, 2.2, 26.0, 90.0, "res_hub"),   # Xiaguan / Gulou North
    (32.0350, 118.8150, 2.0, 24.0, 82.0, "res_hub"),   # Qinhuai / Ruijin
]

LOWRISE_INDUSTRIAL_ZONES = [
    (31.9760, 118.6900, 2.6),  # Dashengguan 大胜关
    (32.0020, 118.9480, 2.2),  # Qilin East industrial / landfill edge
]


# ---------------------------------------------------------------------------
# Web Mercator & Geodetic Math
# ---------------------------------------------------------------------------

def lon_to_tile_x(lon: float, z: int) -> float:
    return (lon + 180.0) / 360.0 * (1 << z)


def lat_to_tile_y(lat: float, z: int) -> float:
    lat_rad = math.radians(lat)
    return (1.0 - math.log(math.tan(lat_rad) + 1.0 / math.cos(lat_rad)) / math.pi) / 2.0 * (1 << z)


def geodetic_to_ecef(lat_deg: float, lon_deg: float, h: float = 0.0) -> tuple[float, float, float]:
    phi = math.radians(lat_deg)
    lam = math.radians(lon_deg)
    sin_p = math.sin(phi)
    cos_p = math.cos(phi)
    sin_l = math.sin(lam)
    cos_l = math.cos(lam)
    n = WGS84_A / math.sqrt(1.0 - WGS84_E2 * sin_p * sin_p)
    x = (n + h) * cos_p * cos_l
    y = (n + h) * cos_p * sin_l
    z = (n * (1.0 - WGS84_E2) + h) * sin_p
    return x, y, z


def enu_to_ecef_matrix(lat_deg: float, lon_deg: float, h: float = 0.0) -> tuple[list[float], np.ndarray, np.ndarray]:
    phi = math.radians(lat_deg)
    lam = math.radians(lon_deg)
    sin_p, cos_p = math.sin(phi), math.cos(phi)
    sin_l, cos_l = math.sin(lam), math.cos(lam)

    e = np.array([-sin_l, cos_l, 0.0], dtype=np.float64)
    n = np.array([-sin_p * cos_l, -sin_p * sin_l, cos_p], dtype=np.float64)
    u = np.array([cos_p * cos_l, cos_p * sin_l, sin_p], dtype=np.float64)

    ox, oy, oz = geodetic_to_ecef(lat_deg, lon_deg, h)
    origin = np.array([ox, oy, oz], dtype=np.float64)

    col_major = [
        float(e[0]), float(e[1]), float(e[2]), 0.0,
        float(n[0]), float(n[1]), float(n[2]), 0.0,
        float(u[0]), float(u[1]), float(u[2]), 0.0,
        float(ox),   float(oy),   float(oz),   1.0,
    ]
    rot_ecef_to_enu = np.vstack([e, n, u])
    return col_major, origin, rot_ecef_to_enu


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat * 0.5) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon * 0.5) ** 2
    )
    return 2.0 * 6371000.0 * math.asin(min(1.0, math.sqrt(a)))


def _make_pooled_session(pool_size: int = 32) -> requests.Session:
    s = requests.Session()
    s.headers.update(HTTP_HEADERS)
    adapter = HTTPAdapter(pool_connections=pool_size, pool_maxsize=pool_size, max_retries=2)
    s.mount("https://", adapter)
    s.mount("http://", adapter)
    return s


# ---------------------------------------------------------------------------
# Step 1: Real 3D Terrain DEM (`nanjing_dem.png`, 512x512 Terrarium)
# ---------------------------------------------------------------------------

class NanjingDEM:
    """512x512 WGS-84 equirectangular DEM with 4% smoothstep border feathering."""

    def __init__(self, grid_m: np.ndarray):
        self.grid = grid_m.astype(np.float32)  # shape (H, W) = (512, 512), row 0 = NORTH
        self.h, self.w = self.grid.shape

    def sample(self, lon: float, lat: float) -> float:
        u = (lon - WEST) / (EAST - WEST) * (self.w - 1)
        v = (NORTH - lat) / (NORTH - SOUTH) * (self.h - 1)
        if u <= 0.0:
            x0 = x1 = 0
            wx = 0.0
        elif u >= self.w - 1:
            x0 = x1 = self.w - 1
            wx = 0.0
        else:
            x0 = int(u)
            x1 = x0 + 1
            wx = u - x0

        if v <= 0.0:
            y0 = y1 = 0
            wy = 0.0
        elif v >= self.h - 1:
            y0 = y1 = self.h - 1
            wy = 0.0
        else:
            y0 = int(v)
            y1 = y0 + 1
            wy = v - y0

        g = self.grid
        h00 = float(g[y0, x0])
        h01 = float(g[y0, x1])
        h10 = float(g[y1, x0])
        h11 = float(g[y1, x1])
        return (
            h00 * (1.0 - wx) * (1.0 - wy)
            + h01 * wx * (1.0 - wy)
            + h10 * (1.0 - wx) * wy
            + h11 * wx * wy
        )


def build_terrarium_dem(out_png: Path, zoom: int = 11, size: int = 512) -> tuple[NanjingDEM, dict[str, Any]]:
    x_min = int(math.floor(lon_to_tile_x(WEST, zoom)))
    x_max = int(math.floor(lon_to_tile_x(EAST, zoom)))
    y_min = int(math.floor(lat_to_tile_y(NORTH, zoom)))
    y_max = int(math.floor(lat_to_tile_y(SOUTH, zoom)))

    dem_cache = CACHE_DIR / f"terrarium_z{zoom}"
    dem_cache.mkdir(parents=True, exist_ok=True)
    session = _make_pooled_session(8)

    n_cols = x_max - x_min + 1
    n_rows = y_max - y_min + 1
    mosaic = np.zeros((n_rows * 256, n_cols * 256), dtype=np.float32)

    print(f"[DEM] Loading {n_cols * n_rows} AWS Terrarium tiles at z={zoom}...")
    for ty in range(y_min, y_max + 1):
        for tx in range(x_min, x_max + 1):
            cf = dem_cache / f"{tx}_{ty}.png"
            if cf.exists() and cf.stat().st_size > 100:
                img = Image.open(cf).convert("RGB")
            else:
                url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{tx}/{ty}.png"
                resp = session.get(url, timeout=20)
                resp.raise_for_status()
                cf.write_bytes(resp.content)
                img = Image.open(io.BytesIO(resp.content)).convert("RGB")
            arr = np.asarray(img, dtype=np.float32)
            h = (arr[:, :, 0] * 256.0 + arr[:, :, 1] + arr[:, :, 2] / 256.0) - 32768.0
            r0 = (ty - y_min) * 256
            c0 = (tx - x_min) * 256
            mosaic[r0:r0 + 256, c0:c0 + 256] = h

    # Clamp negative SRTM/river void spikes to 0.0m before resampling
    mosaic = np.maximum(0.0, mosaic)

    # Exact WGS-84 equirectangular 512x512 bilinear resampling
    lons = np.linspace(WEST, EAST, size, dtype=np.float64)
    lats = np.linspace(NORTH, SOUTH, size, dtype=np.float64)

    src_x = (lons + 180.0) / 360.0 * (1 << zoom) * 256.0 - x_min * 256.0 - 0.5
    lat_rad = np.radians(lats)
    src_y = (
        (1.0 - np.log(np.tan(lat_rad) + 1.0 / np.cos(lat_rad)) / math.pi) * 0.5 * (1 << zoom) * 256.0
        - y_min * 256.0
        - 0.5
    )

    mh, mw = mosaic.shape
    src_x = np.clip(src_x, 0.0, mw - 1.0001)
    src_y = np.clip(src_y, 0.0, mh - 1.0001)

    x0 = np.floor(src_x).astype(np.int32)
    y0 = np.floor(src_y).astype(np.int32)
    x1 = np.minimum(x0 + 1, mw - 1)
    y1 = np.minimum(y0 + 1, mh - 1)
    wx = (src_x - x0).astype(np.float32)[None, :]
    wy = (src_y - y0).astype(np.float32)[:, None]

    dem_grid = (
        mosaic[y0[:, None], x0[None, :]] * (1.0 - wx) * (1.0 - wy)
        + mosaic[y0[:, None], x1[None, :]] * wx * (1.0 - wy)
        + mosaic[y1[:, None], x0[None, :]] * (1.0 - wx) * wy
        + mosaic[y1[:, None], x1[None, :]] * wx * wy
    )

    # Smoothly feather outer 4% border to 0m so it blends seamlessly with WGS-84 ellipsoid
    u_norm = np.linspace(0.0, 1.0, size, dtype=np.float32)
    v_norm = np.linspace(0.0, 1.0, size, dtype=np.float32)
    border = 0.04

    def _smooth_edge(t: np.ndarray) -> np.ndarray:
        d = np.minimum(t, 1.0 - t)
        s = np.clip(d / border, 0.0, 1.0)
        return s * s * (3.0 - 2.0 * s)

    feather = _smooth_edge(v_norm)[:, None] * _smooth_edge(u_norm)[None, :]
    dem_feathered = (dem_grid * feather).astype(np.float32)

    # Encode to Terrarium RGB PNG: h = (R*256 + G + B/256) - 32768
    val = np.clip(dem_feathered + 32768.0, 0.0, 65535.996)
    r_ch = np.floor(val / 256.0).astype(np.uint8)
    g_ch = np.floor(val % 256.0).astype(np.uint8)
    b_ch = np.floor((val - np.floor(val)) * 256.0).astype(np.uint8)
    rgb = np.stack([r_ch, g_ch, b_ch], axis=-1)
    Image.fromarray(rgb, mode="RGB").save(out_png, format="PNG", optimize=True)

    # Decode back so NanjingDEM matches the exact quantized PNG values byte-for-byte
    dem_exact = (r_ch.astype(np.float32) * 256.0 + g_ch.astype(np.float32) + b_ch.astype(np.float32) / 256.0) - 32768.0
    dem = NanjingDEM(dem_exact)

    # Spot-check Purple Mountain (32.071, 118.848) & Xinjiekou (32.043, 118.784)
    purple_h = dem.sample(118.848, 32.071)
    xjk_h = dem.sample(118.784, 32.043)
    stats = {
        "png_size_px": f"{size}x{size}",
        "png_size_kb": round(out_png.stat().st_size / 1024.0, 1),
        "min_m": round(float(np.min(dem_exact)), 2),
        "p50_m": round(float(np.median(dem_exact)), 2),
        "max_m": round(float(np.max(dem_exact)), 2),
        "purple_mountain_m": round(purple_h, 1),
        "xinjiekou_m": round(xjk_h, 1),
    }
    print(f"[DEM] Saved {out_png.name}: {json.dumps(stats)}")
    return dem, stats


# ---------------------------------------------------------------------------
# Step 2: High-Res Satellite Tile Pyramid (z=13..16) + nanjing_sat.jpg fallback
# ---------------------------------------------------------------------------

def fetch_satellite_pyramid() -> dict[str, Any]:
    """Download Esri World Imagery XYZ tiles for z=13..15 (full) and z=16 (core urban)."""
    specs = [
        (13, (WEST, SOUTH, EAST, NORTH)),
        (14, (WEST, SOUTH, EAST, NORTH)),
        (15, (WEST, SOUTH, EAST, NORTH)),
        (16, (Z16_WEST, Z16_SOUTH, Z16_EAST, Z16_NORTH)),
    ]
    tasks: list[tuple[int, int, int]] = []
    counts_per_zoom: dict[str, int] = {}

    for z, (w, s, e, n) in specs:
        x_min = int(math.floor(lon_to_tile_x(w, z)))
        x_max = int(math.floor(lon_to_tile_x(e, z)))
        y_min = int(math.floor(lat_to_tile_y(n, z)))
        y_max = int(math.floor(lat_to_tile_y(s, z)))
        z_cnt = 0
        for tx in range(x_min, x_max + 1):
            (SAT_PYRAMID_DIR / str(z) / str(tx)).mkdir(parents=True, exist_ok=True)
            for ty in range(y_min, y_max + 1):
                tasks.append((z, tx, ty))
                z_cnt += 1
        counts_per_zoom[f"z{z}"] = z_cnt

    total = len(tasks)
    print(f"[SAT-PYRAMID] Ensuring {total} Esri World Imagery tiles ({counts_per_zoom})...")
    session = _make_pooled_session(32)

    def _download_one(item: tuple[int, int, int]) -> tuple[int, int]:
        z, tx, ty = item
        out_f = SAT_PYRAMID_DIR / str(z) / str(tx) / f"{ty}.jpg"
        if out_f.exists() and out_f.stat().st_size > 200:
            return 0, out_f.stat().st_size
        # Also reuse z=13 cache if present
        if z == 13:
            cached = CACHE_DIR / "esri_z13" / f"{tx}_{ty}.jpg"
            if cached.exists() and cached.stat().st_size > 200:
                data = cached.read_bytes()
                out_f.write_bytes(data)
                return 0, len(data)
        url = (
            f"https://services.arcgisonline.com/ArcGIS/rest/services/"
            f"World_Imagery/MapServer/tile/{z}/{ty}/{tx}"
        )
        for attempt in range(4):
            try:
                resp = session.get(url, timeout=20)
                if resp.status_code == 200 and len(resp.content) > 200:
                    out_f.write_bytes(resp.content)
                    return 1, len(resp.content)
            except Exception:
                pass
            time.sleep(0.4 * (attempt + 1))
        raise RuntimeError(f"Failed Esri tile z={z} x={tx} y={ty}")

    downloaded = 0
    total_bytes = 0
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=24) as ex:
        futs = [ex.submit(_download_one, t) for t in tasks]
        done = 0
        for fut in as_completed(futs):
            dl, nb = fut.result()
            downloaded += dl
            total_bytes += nb
            done += 1
            if done % 500 == 0 or done == total:
                print(f"  [SAT-PYRAMID] {done}/{total} tiles ready ({downloaded} newly fetched, {time.time()-t0:.1f}s)")

    return {
        "counts_per_zoom": counts_per_zoom,
        "total_tiles": total,
        "newly_downloaded": downloaded,
        "total_mb": round(total_bytes / (1024.0 * 1024.0), 2),
    }


def ensure_fallback_sat_jpg(out_path: Path, zoom: int = 14) -> tuple[int, int]:
    """Build a crisp z=14 (capped at 4096px) WGS-84 equirectangular fallback nanjing_sat.jpg from local pyramid."""
    x0_f = lon_to_tile_x(WEST, zoom)
    x1_f = lon_to_tile_x(EAST, zoom)
    y0_f = lat_to_tile_y(NORTH, zoom)
    y1_f = lat_to_tile_y(SOUTH, zoom)

    x_min, x_max = int(math.floor(x0_f)), int(math.floor(x1_f))
    y_min, y_max = int(math.floor(y0_f)), int(math.floor(y1_f))
    n_cols = x_max - x_min + 1
    n_rows = y_max - y_min + 1

    mosaic = np.zeros((n_rows * 256, n_cols * 256, 3), dtype=np.uint8)
    for ty in range(y_min, y_max + 1):
        for tx in range(x_min, x_max + 1):
            p = SAT_PYRAMID_DIR / str(zoom) / str(tx) / f"{ty}.jpg"
            img = Image.open(p).convert("RGB")
            r0 = (ty - y_min) * 256
            c0 = (tx - x_min) * 256
            mosaic[r0:r0 + 256, c0:c0 + 256, :] = np.asarray(img, dtype=np.uint8)

    w_out = min(4096, int(round((x1_f - x0_f) * 256)))
    h_out = int(round((y1_f - y0_f) * 256 * (w_out / ((x1_f - x0_f) * 256))))

    lons = WEST + (np.arange(w_out, dtype=np.float64) + 0.5) / w_out * (EAST - WEST)
    lats = NORTH - (np.arange(h_out, dtype=np.float64) + 0.5) / h_out * (NORTH - SOUTH)

    src_x = (lons + 180.0) / 360.0 * (1 << zoom) * 256.0 - x_min * 256.0 - 0.5
    lat_rad = np.radians(lats)
    src_y = (
        (1.0 - np.log(np.tan(lat_rad) + 1.0 / np.cos(lat_rad)) / math.pi) * 0.5 * (1 << zoom) * 256.0
        - y_min * 256.0
        - 0.5
    )

    mh, mw, _ = mosaic.shape
    src_x = np.clip(src_x, 0.0, mw - 1.0001)
    src_y = np.clip(src_y, 0.0, mh - 1.0001)
    x0 = np.floor(src_x).astype(np.int32)
    y0 = np.floor(src_y).astype(np.int32)
    x1 = np.minimum(x0 + 1, mw - 1)
    y1 = np.minimum(y0 + 1, mh - 1)
    wx = (src_x - x0).astype(np.float32)[None, :, None]
    wy = (src_y - y0).astype(np.float32)[:, None, None]

    out_rgb = (
        mosaic[y0[:, None], x0[None, :], :].astype(np.float32) * (1.0 - wx) * (1.0 - wy)
        + mosaic[y0[:, None], x1[None, :], :].astype(np.float32) * wx * (1.0 - wy)
        + mosaic[y1[:, None], x0[None, :], :].astype(np.float32) * (1.0 - wx) * wy
        + mosaic[y1[:, None], x1[None, :], :].astype(np.float32) * wx * wy
    )
    Image.fromarray(np.clip(np.round(out_rgb), 0, 255).astype(np.uint8), mode="RGB").save(
        out_path, format="JPEG", quality=90, optimize=True
    )
    print(f"[SAT-FALLBACK] Saved {out_path.name}: {w_out}x{h_out}px ({out_path.stat().st_size/1024:.1f} KB)")
    return w_out, h_out


# ---------------------------------------------------------------------------
# Step 3: Pull Full Overture Maps 2026-11-18.0 Buildings + Merge Cached OSM
# ---------------------------------------------------------------------------

def _parse_float_meters(raw: Any) -> float | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        return val if 3.0 <= val <= 550.0 else None
    m = re.search(r"([0-9]+(?:\.[0-9]+)?)", str(raw).replace(",", "."))
    if not m:
        return None
    val = float(m.group(1))
    if "ft" in str(raw).lower() or "'" in str(raw):
        val *= 0.3048
    return val if 3.0 <= val <= 550.0 else None


def load_cached_osm_lookup() -> dict[tuple[int, int], list[tuple[float, float, float | None, str]]]:
    """Load cached Round 1 OSM Overpass subboxes into a fast ~25m spatial grid for height/name enrichment."""
    osm_dir = CACHE_DIR / "osm_subboxes_4x3"
    grid: dict[tuple[int, int], list[tuple[float, float, float | None, str]]] = {}
    if not osm_dir.exists():
        return grid

    all_nodes: dict[int, tuple[float, float]] = {}
    ways_with_info: dict[int, tuple[list[int], float | None, str]] = {}

    for jf in sorted(osm_dir.glob("*.json")):
        try:
            data = json.loads(jf.read_text(encoding="utf-8"))
        except Exception:
            continue
        for el in data.get("elements", []):
            et = el.get("type")
            if et == "node":
                all_nodes[el["id"]] = (float(el["lat"]), float(el["lon"]))
            elif et == "way" and el.get("nodes"):
                tags = el.get("tags") or {}
                h = _parse_float_meters(tags.get("height")) or _parse_float_meters(tags.get("building:height"))
                if h is None and tags.get("building:levels"):
                    m = re.search(r"([0-9]+(?:\.[0-9]+)?)", str(tags["building:levels"]))
                    if m:
                        lv = float(m.group(1))
                        if 1.0 <= lv <= 130.0:
                            h = max(4.0, min(420.0, lv * 3.2))
                name = ((tags.get("name") or "") + " " + (tags.get("name:en") or "")).strip()
                if h is not None or name:
                    ways_with_info[el["id"]] = (el["nodes"], h, name)

    cell = 0.00025  # ~25m
    for nids, h, name in ways_with_info.values():
        lats, lons = [], []
        for nid in nids:
            ll = all_nodes.get(nid)
            if ll:
                lats.append(ll[0])
                lons.append(ll[1])
        if len(lats) < 3:
            continue
        lc = sum(lats) / len(lats)
        loc = sum(lons) / len(lons)
        key = (int(lc / cell), int(loc / cell))
        grid.setdefault(key, []).append((lc, loc, h, name))

    print(f"[OSM-MERGE] Indexed {len(ways_with_info)} cached OSM height/name records into {len(grid)} cells.")
    return grid


def _lookup_osm_meta(
    osm_grid: dict[tuple[int, int], list[tuple[float, float, float | None, str]]],
    lat: float,
    lon: float,
) -> tuple[float | None, str]:
    if not osm_grid:
        return None, ""
    cell = 0.00025
    r0 = int(lat / cell)
    c0 = int(lon / cell)
    best_d2 = 0.00025 * 0.00025  # ~25m radius
    best_h: float | None = None
    best_name = ""
    for dr in (-1, 0, 1):
        for dc in (-1, 0, 1):
            lst = osm_grid.get((r0 + dr, c0 + dc))
            if not lst:
                continue
            for olat, olon, oh, oname in lst:
                d2 = (olat - lat) ** 2 + (olon - lon) ** 2
                if d2 < best_d2:
                    best_d2 = d2
                    best_h = oh
                    best_name = oname
    return best_h, best_name


def _centroid_hash01(lat: float, lon: float, salt: int = 0) -> float:
    key = f"{lat:.6f},{lon:.6f}:{salt}".encode("ascii")
    h = hashlib.blake2b(key, digest_size=8).digest()
    return int.from_bytes(h, "little") / float(1 << 64)


def estimate_height_and_typology(
    lat_c: float,
    lon_c: float,
    area_m2: float,
    perim_m: float,
    ov_height: float | None,
    ov_floors: int | None,
    b_class: str,
    b_subtype: str,
    osm_h: float | None,
    name_hint: str,
) -> tuple[float, str, float]:
    """Return (height_m, source_tag, typology_r_float)."""
    name_low = name_hint.lower()

    # 1. Explicit iconic Nanjing landmarks
    for hints, lm_lat, lm_lon, rad_m, target_h in LANDMARK_OVERRIDES:
        d = haversine_m(lat_c, lon_c, lm_lat, lm_lon)
        if d <= rad_m and (
            (name_low and any(h in name_low for h in hints))
            or (d <= 60.0 and area_m2 >= 700.0)
        ):
            return target_h, "landmark", 0.90

    # 2. Direct Overture height
    h_val: float | None = None
    h_src = ""
    if ov_height is not None and 3.0 <= ov_height <= 550.0:
        h_val = float(ov_height)
        h_src = "overture_height"
    elif ov_floors is not None and 1 <= ov_floors <= 130:
        h_val = max(4.0, min(450.0, float(ov_floors) * 3.2))
        h_src = "overture_floors"
    elif osm_h is not None and 3.0 <= osm_h <= 550.0:
        h_val = float(osm_h)
        h_src = "osm_merged_height"

    # 3. Smart urban morphology estimation when height/floors are null
    if h_val is None:
        r1 = _centroid_hash01(lat_c, lon_c, 1)
        r2 = _centroid_hash01(lat_c, lon_c, 2)
        compactness = (4.0 * math.pi * area_m2 / (perim_m * perim_m)) if perim_m > 1.0 else 0.5
        cls = (b_class or "").lower()
        sub = (b_subtype or "").lower()

        in_industrial_zone = any(
            haversine_m(lat_c, lon_c, zl, zlo) <= zrad * 1000.0
            for zl, zlo, zrad in LOWRISE_INDUSTRIAL_ZONES
        )

        # Find strongest urban hub influence
        hub_f = 0.0
        hub_min, hub_max, hub_kind = 14.0, 48.0, "urban"
        for hlat, hlon, hrad_km, mn_h, mx_h, hkind in URBAN_HUBS:
            d_km = haversine_m(lat_c, lon_c, hlat, hlon) / 1000.0
            if d_km < hrad_km:
                f = 1.0 - (d_km / hrad_km)
                if f > hub_f:
                    hub_f = f
                    hub_min, hub_max, hub_kind = mn_h, mx_h, hkind

        if cls in ("industrial", "warehouse", "factory", "manufacture", "storage_tank", "barn", "farm_auxiliary") or sub == "industrial":
            h_val = 7.0 + r1 * 9.0
            h_src = "est_industrial"
        elif cls in ("shed", "garage", "garages", "hut", "kiosk", "greenhouse", "carport", "roof"):
            h_val = 4.0 + r1 * 3.5
            h_src = "est_small"
        elif cls in ("house", "detached", "semidetached_house", "terrace", "bungalow", "villa"):
            h_val = 6.5 + r1 * 6.5
            h_src = "est_house"
        elif cls in ("school", "university", "college", "hospital", "civic", "public", "kindergarten") or sub in ("education", "medical", "civic"):
            h_val = 15.0 + r1 * 20.0
            h_src = "est_civic"
        elif in_industrial_zone and area_m2 > 900.0:
            h_val = 8.0 + r1 * 9.0
            h_src = "est_industrial_zone"
        elif hub_kind == "cbd" and hub_f > 0.15:
            # CBD core: mix of glass curtain-wall towers (90-350m) & mid-high commercial/residential
            if area_m2 >= 500.0 and r2 > 0.45:
                h_val = 90.0 + (hub_max - 90.0) * (r1 ** 1.45) * (0.45 + 0.55 * hub_f)
                h_src = "est_cbd_tower"
            elif area_m2 >= 220.0:
                h_val = 30.0 + r1 * 68.0
                h_src = "est_cbd_mid"
            else:
                h_val = 12.0 + r1 * 22.0
                h_src = "est_cbd_low"
        elif cls in ("commercial", "office", "hotel", "retail") or sub == "commercial":
            h_val = 22.0 + (r1 ** 1.2) * 68.0
            h_src = "est_commercial"
        elif hub_kind == "qilin":
            # Qilin Town: mix of residential slabs (18-58m) + industrial/village low-rise (6-16m)
            if area_m2 >= 350.0 and area_m2 <= 1800.0 and compactness < 0.72 and r2 > 0.35:
                h_val = 18.0 + (r1 ** 0.9) * 40.0
                h_src = "est_qilin_slab"
            elif area_m2 > 1800.0:
                h_val = 9.0 + r1 * 9.0
                h_src = "est_qilin_factory"
            else:
                h_val = 6.5 + r1 * 9.5
                h_src = "est_qilin_low"
        else:
            # General Nanjing urban / suburban morphology:
            # Chinese urban residential high-rise slabs (elongated rectangles 280-1600 m2 -> 18-88m)
            if area_m2 < 110.0:
                h_val = 6.5 + r1 * 8.5
                h_src = "est_low_small"
            elif area_m2 < 280.0:
                h_val = 11.0 + r1 * 18.0
                h_src = "est_low_mid"
            elif area_m2 <= 1700.0:
                # Residential slabs & mid-high blocks
                boost = 1.0 + 0.45 * hub_f
                if compactness < 0.68 and r2 > 0.28:
                    h_val = min(92.0, (24.0 + (r1 ** 1.05) * 52.0) * boost)
                    h_src = "est_res_slab"
                else:
                    h_val = min(78.0, (18.0 + (r1 ** 1.1) * 38.0) * boost)
                    h_src = "est_mid_block"
            else:
                # Large podiums, malls, factories
                if hub_f > 0.25:
                    h_val = 20.0 + r1 * 48.0
                    h_src = "est_urban_podium"
                else:
                    h_val = 9.0 + r1 * 14.0
                    h_src = "est_large_low"

    h_val = max(4.0, min(520.0, float(h_val)))

    # Architectural typology R channel:
    # 0.90 = high-rise/supertall glass curtain-wall tower (height >= 75m)
    # 0.50 = mid-rise residential/commercial slab (18m <= height < 75m)
    # 0.15 = low-rise/industrial/historic (< 18m or industrial/house)
    cls_l = (b_class or "").lower()
    sub_l = (b_subtype or "").lower()
    if h_val >= 75.0:
        typology_r = 0.90
    elif h_val < 18.0 or cls_l in ("industrial", "warehouse", "factory", "house", "detached", "shed", "garage") or sub_l == "industrial":
        typology_r = 0.15
    else:
        typology_r = 0.50

    return h_val, h_src, typology_r


def fetch_overture_buildings(osm_grid: dict[tuple[int, int], list[tuple[float, float, float | None, str]]]) -> list[dict[str, Any]]:
    """Query Overture Maps 2026-11-18.0 buildings for Nanjing via PyArrow S3 (with local Parquet cache)."""
    cache_pq = CACHE_DIR / f"overture_nanjing_{OVERTURE_RELEASE}.parquet"
    cols = ["id", "geometry", "height", "num_floors", "class", "subtype", "roof_shape", "facade_color", "bbox"]

    if cache_pq.exists() and cache_pq.stat().st_size > 10000:
        print(f"[OVERTURE] Loading cached Parquet {cache_pq.name}...")
        table = pq.read_table(cache_pq)
    else:
        t0 = time.time()
        print(f"[OVERTURE] Querying S3 {OVERTURE_S3_PATH} for [{WEST}, {SOUTH}, {EAST}, {NORTH}]...")
        s3 = pafs.S3FileSystem(anonymous=True, region="us-west-2")
        dataset = ds.dataset(OVERTURE_S3_PATH, filesystem=s3, format="parquet")
        filt = (
            (ds.field("bbox", "xmin") <= EAST)
            & (ds.field("bbox", "xmax") >= WEST)
            & (ds.field("bbox", "ymin") <= NORTH)
            & (ds.field("bbox", "ymax") >= SOUTH)
        )
        table = dataset.to_table(columns=cols, filter=filt)
        pq.write_table(table, cache_pq, compression="snappy")
        print(f"[OVERTURE] Downloaded {table.num_rows} raw rows in {time.time()-t0:.1f}s -> cached {cache_pq.stat().st_size/(1024*1024):.1f} MB")

    t1 = time.time()
    n_rows = table.num_rows
    print(f"[OVERTURE] Parsing & simplifying {n_rows} WKB building geometries...")

    wkb_list = table["geometry"].to_pylist()
    heights_col = table["height"].to_pylist()
    floors_col = table["num_floors"].to_pylist()
    class_col = table["class"].to_pylist()
    subtype_col = table["subtype"].to_pylist()

    # Vectorized WKB parse + light simplification (0.000012 deg ~ 1.2m)
    geoms = from_wkb(wkb_list)
    geoms = shapely_simplify(geoms, tolerance=0.000012, preserve_topology=True)

    cos_lat0 = math.cos(math.radians(0.5 * (SOUTH + NORTH)))
    m_per_deg_lat = 111132.0
    m_per_deg_lon = 111320.0 * cos_lat0

    buildings: list[dict[str, Any]] = []
    source_counts: dict[str, int] = {}

    def _extract_poly_rings(g: Any) -> list[Any]:
        if g is None or g.is_empty:
            return []
        gt = g.geom_type
        if gt == "Polygon":
            return [g.exterior]
        if gt == "MultiPolygon":
            return [p.exterior for p in g.geoms if not p.is_empty]
        return []

    for idx in range(n_rows):
        rings = _extract_poly_rings(geoms[idx])
        if not rings:
            continue
        ov_h = heights_col[idx]
        ov_fl = floors_col[idx]
        b_cls = class_col[idx] or ""
        b_sub = subtype_col[idx] or ""

        for ring in rings:
            coords = list(ring.coords)
            if len(coords) < 4:
                continue
            if coords[0] == coords[-1]:
                coords = coords[:-1]
            if len(coords) < 3:
                continue

            # Deduplicate consecutive near-identical vertices
            pts: list[tuple[float, float]] = [(coords[0][1], coords[0][0])]
            for lon_p, lat_p in coords[1:]:
                if abs(lat_p - pts[-1][0]) > 1e-7 or abs(lon_p - pts[-1][1]) > 1e-7:
                    pts.append((lat_p, lon_p))
            if len(pts) >= 2 and abs(pts[0][0] - pts[-1][0]) < 1e-7 and abs(pts[0][1] - pts[-1][1]) < 1e-7:
                pts.pop()
            if len(pts) < 3:
                continue

            n_pts = len(pts)
            lat_c = sum(p[0] for p in pts) / n_pts
            lon_c = sum(p[1] for p in pts) / n_pts
            if not (SOUTH <= lat_c <= NORTH and WEST <= lon_c <= EAST):
                continue

            # Signed area & perimeter in local meters (x=east, y=north)
            area2 = 0.0
            perim_m = 0.0
            for i in range(n_pts):
                la, loa = pts[i]
                lb, lob = pts[(i + 1) % n_pts]
                xa = (loa - lon_c) * m_per_deg_lon
                ya = (la - lat_c) * m_per_deg_lat
                xb = (lob - lon_c) * m_per_deg_lon
                yb = (lb - lat_c) * m_per_deg_lat
                area2 += xa * yb - xb * ya
                perim_m += math.hypot(xb - xa, yb - ya)

            area_m2 = abs(area2) * 0.5
            if area_m2 < 14.0 or area_m2 > 450000.0:
                continue
            if area2 < 0.0:
                pts.reverse()

            osm_h, osm_name = _lookup_osm_meta(osm_grid, lat_c, lon_c)
            h_m, h_src, typo_r = estimate_height_and_typology(
                lat_c, lon_c, area_m2, perim_m, ov_h, ov_fl, b_cls, b_sub, osm_h, osm_name
            )
            source_counts[h_src] = source_counts.get(h_src, 0) + 1

            buildings.append(
                {
                    "pts": pts,
                    "lat": lat_c,
                    "lon": lon_c,
                    "height": h_m,
                    "typo_r": typo_r,
                    "tone_g": 0.20 + 0.70 * _centroid_hash01(lat_c, lon_c, 9),
                }
            )

    # Guarantee iconic Zifeng Tower (紫峰大厦, 32.0628, 118.7798, 450m) 3-tier spire
    has_zifeng = any(
        b["height"] >= 380.0 and haversine_m(b["lat"], b["lon"], 32.0628, 118.7798) <= 200.0
        for b in buildings
    )
    if not has_zifeng:
        z_lat, z_lon = 32.0628, 118.7798
        dlat_m = 1.0 / m_per_deg_lat
        dlon_m = 1.0 / m_per_deg_lon
        for radius_m, tier_h in [(34.0, 260.0), (23.0, 381.0), (12.0, 450.0)]:
            tri_pts = [
                (
                    z_lat + math.sin(math.radians(30.0 + k * 120.0)) * radius_m * dlat_m,
                    z_lon + math.cos(math.radians(30.0 + k * 120.0)) * radius_m * dlon_m,
                )
                for k in range(3)
            ]
            buildings.append(
                {
                    "pts": tri_pts,
                    "lat": z_lat,
                    "lon": z_lon,
                    "height": tier_h,
                    "typo_r": 0.90,
                    "tone_g": 0.65,
                }
            )
        source_counts["landmark_zifeng"] = 3

    print(f"[OVERTURE] Extracted {len(buildings)} valid Nanjing buildings in {time.time()-t1:.1f}s")
    print(f"[OVERTURE] Height sources: {json.dumps(source_counts, ensure_ascii=False)}")
    return buildings


# ---------------------------------------------------------------------------
# Step 4: Fast 2D Polygon Triangulation (Convex Fast-Path + Ear-Clipping)
# ---------------------------------------------------------------------------

def _cross2d(ax: float, ay: float, bx: float, by: float, cx: float, cy: float) -> float:
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)


def _point_in_tri(
    px: float, py: float,
    ax: float, ay: float,
    bx: float, by: float,
    cx: float, cy: float,
) -> bool:
    return (
        _cross2d(ax, ay, bx, by, px, py) >= -1e-9
        and _cross2d(bx, by, cx, cy, px, py) >= -1e-9
        and _cross2d(cx, cy, ax, ay, px, py) >= -1e-9
    )


def triangulate_ccw_2d(xs: list[float], ys: list[float]) -> list[tuple[int, int, int]]:
    n = len(xs)
    if n < 3:
        return []
    if n == 3:
        return [(0, 1, 2)]
    if n == 4:
        if (
            _cross2d(xs[0], ys[0], xs[1], ys[1], xs[2], ys[2]) >= 0
            and _cross2d(xs[1], ys[1], xs[2], ys[2], xs[3], ys[3]) >= 0
            and _cross2d(xs[2], ys[2], xs[3], ys[3], xs[0], ys[0]) >= 0
            and _cross2d(xs[3], ys[3], xs[0], ys[0], xs[1], ys[1]) >= 0
        ):
            return [(0, 1, 2), (0, 2, 3)]

    is_convex = True
    for i in range(n):
        j = (i + 1) % n
        k = (i + 2) % n
        if _cross2d(xs[i], ys[i], xs[j], ys[j], xs[k], ys[k]) < -1e-9:
            is_convex = False
            break
    if is_convex:
        return [(0, i, i + 1) for i in range(1, n - 1)]

    idx = list(range(n))
    tris: list[tuple[int, int, int]] = []
    guard = n * n + 10
    while len(idx) > 3 and guard > 0:
        guard -= 1
        ear_found = False
        m = len(idx)
        for i in range(m):
            ip = idx[(i - 1) % m]
            ic = idx[i]
            inxt = idx[(i + 1) % m]
            ax, ay = xs[ip], ys[ip]
            bx, by = xs[ic], ys[ic]
            cx, cy = xs[inxt], ys[inxt]
            if _cross2d(ax, ay, bx, by, cx, cy) <= 1e-9:
                continue
            inside = False
            for j in idx:
                if j == ip or j == ic or j == inxt:
                    continue
                if _point_in_tri(xs[j], ys[j], ax, ay, bx, by, cx, cy):
                    inside = True
                    break
            if not inside:
                tris.append((ip, ic, inxt))
                idx.pop(i)
                ear_found = True
                break
        if not ear_found:
            for i in range(1, len(idx) - 1):
                tris.append((idx[0], idx[i], idx[i + 1]))
            return tris
    if len(idx) == 3:
        tris.append((idx[0], idx[1], idx[2]))
    return tris


# ---------------------------------------------------------------------------
# Step 5: Binary glTF 2.0 (.glb) Writer & 8x8 Tile Baker
# ---------------------------------------------------------------------------

def write_glb(
    out_path: Path,
    positions: np.ndarray,
    normals: np.ndarray,
    uvs: np.ndarray,
    colors: np.ndarray,
    indices: np.ndarray,
) -> int:
    n_verts = positions.shape[0]
    n_idx = indices.shape[0]
    use_u16 = n_verts < 65536
    idx_arr = indices.astype(np.uint16 if use_u16 else np.uint32)
    idx_comp_type = 5123 if use_u16 else 5125

    pos_bytes = np.ascontiguousarray(positions, dtype="<f4").tobytes()
    nrm_bytes = np.ascontiguousarray(normals, dtype="<f4").tobytes()
    uv_bytes = np.ascontiguousarray(uvs, dtype="<f4").tobytes()
    col_bytes = np.ascontiguousarray(colors, dtype="u1").tobytes()
    idx_bytes = np.ascontiguousarray(idx_arr, dtype="<u2" if use_u16 else "<u4").tobytes()

    def _pad4(b: bytes) -> bytes:
        rem = len(b) % 4
        return b if rem == 0 else b + b"\x00" * (4 - rem)

    chunks = [pos_bytes, nrm_bytes, uv_bytes, col_bytes, idx_bytes]
    offsets, lengths = [], []
    buf = bytearray()
    for ch in chunks:
        offsets.append(len(buf))
        lengths.append(len(ch))
        buf.extend(_pad4(ch))
    bin_bytes = bytes(buf)

    p_min = [float(x) for x in positions.min(axis=0)]
    p_max = [float(x) for x in positions.max(axis=0)]

    gltf = {
        "asset": {"version": "2.0", "generator": "sandworld-nanjing-3dtiles-r2"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": out_path.stem}],
        "materials": [
            {
                "name": "NanjingArchMat",
                "pbrMetallicRoughness": {
                    "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                    "metallicFactor": 0.14,
                    "roughnessFactor": 0.74,
                },
                "doubleSided": False,
            }
        ],
        "meshes": [
            {
                "primitives": [
                    {
                        "attributes": {
                            "POSITION": 0,
                            "NORMAL": 1,
                            "TEXCOORD_0": 2,
                            "COLOR_0": 3,
                        },
                        "indices": 4,
                        "material": 0,
                        "mode": 4,
                    }
                ]
            }
        ],
        "buffers": [{"byteLength": len(bin_bytes)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": offsets[0], "byteLength": lengths[0], "target": 34962},
            {"buffer": 0, "byteOffset": offsets[1], "byteLength": lengths[1], "target": 34962},
            {"buffer": 0, "byteOffset": offsets[2], "byteLength": lengths[2], "target": 34962},
            {"buffer": 0, "byteOffset": offsets[3], "byteLength": lengths[3], "target": 34962},
            {"buffer": 0, "byteOffset": offsets[4], "byteLength": lengths[4], "target": 34963},
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": n_verts, "type": "VEC3", "min": p_min, "max": p_max},
            {"bufferView": 1, "componentType": 5126, "count": n_verts, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": n_verts, "type": "VEC2"},
            {"bufferView": 3, "componentType": 5121, "normalized": True, "count": n_verts, "type": "VEC4"},
            {"bufferView": 4, "componentType": idx_comp_type, "count": n_idx, "type": "SCALAR"},
        ],
    }

    json_bytes = json.dumps(gltf, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    j_rem = len(json_bytes) % 4
    if j_rem:
        json_bytes += b" " * (4 - j_rem)

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    header = struct.pack("<III", 0x46546C67, 2, total_len)
    json_chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    bin_chunk = struct.pack("<II", len(bin_bytes), 0x004E4942) + bin_bytes

    glb_data = header + json_chunk + bin_chunk
    out_path.write_bytes(glb_data)
    return len(glb_data)


def bake_tile_glb(
    tile_path: Path,
    buildings: list[dict[str, Any]],
    lat0: float,
    lon0: float,
    dem: NanjingDEM,
) -> tuple[list[float], float, float, int]:
    """Bake buildings in a tile to ENU -> glTF Y-up .glb anchored to DEM relief."""
    transform_16, origin_ecef, rot_ecef_to_enu = enu_to_ecef_matrix(lat0, lon0, 0.0)
    r00, r01, r02 = float(rot_ecef_to_enu[0, 0]), float(rot_ecef_to_enu[0, 1]), float(rot_ecef_to_enu[0, 2])
    r10, r11, r12 = float(rot_ecef_to_enu[1, 0]), float(rot_ecef_to_enu[1, 1]), float(rot_ecef_to_enu[1, 2])
    r20, r21, r22 = float(rot_ecef_to_enu[2, 0]), float(rot_ecef_to_enu[2, 1]), float(rot_ecef_to_enu[2, 2])
    ox, oy, oz = float(origin_ecef[0]), float(origin_ecef[1]), float(origin_ecef[2])

    pos_list: list[tuple[float, float, float]] = []
    nrm_list: list[tuple[float, float, float]] = []
    uv_list: list[tuple[float, float]] = []
    col_list: list[tuple[int, int, int, int]] = []
    idx_list: list[int] = []

    min_z_m = 1e9
    max_z_m = -1e9
    v_cursor = 0

    for b in buildings:
        pts = b["pts"]
        h = b["height"]
        h_dem = dem.sample(b["lon"], b["lat"])
        base_h = h_dem - FOUNDATION_SKIRT_M
        roof_h = h_dem + h
        if base_h < min_z_m:
            min_z_m = base_h
        if roof_h > max_z_m:
            max_z_m = roof_h

        # Encode COLOR_0 (R=typology, G=tone variation 0.2..0.9, B=clamp(height/180, 0, 1), A=1.0)
        col_r = int(round(max(0.0, min(1.0, b["typo_r"])) * 255.0))
        col_g = int(round(max(0.0, min(1.0, b["tone_g"])) * 255.0))
        col_b = int(round(max(0.0, min(1.0, h / 180.0)) * 255.0))
        vcol = (col_r, col_g, col_b, 255)

        n_pts = len(pts)
        east_arr: list[float] = []
        north_arr: list[float] = []
        up_ellip_arr: list[float] = []
        for lat_p, lon_p in pts:
            ex, ey, ez = geodetic_to_ecef(lat_p, lon_p, 0.0)
            dx, dy, dz = ex - ox, ey - oy, ez - oz
            east_arr.append(r00 * dx + r01 * dy + r02 * dz)
            north_arr.append(r10 * dx + r11 * dy + r12 * dz)
            up_ellip_arr.append(r20 * dx + r21 * dy + r22 * dz)

        # 1. Wall quads (uv.x = perimeter meters >= 0, uv.y = 0..building_height)
        perim = 0.0
        for i in range(n_pts):
            j = (i + 1) % n_pts
            e0, n0, ue0 = east_arr[i], north_arr[i], up_ellip_arr[i]
            e1, n1, ue1 = east_arr[j], north_arr[j], up_ellip_arr[j]
            de = e1 - e0
            dn = n1 - n0
            seg_len = math.hypot(de, dn)
            if seg_len < 1e-4:
                continue

            ne = dn / seg_len
            nn = -de / seg_len
            nx_g, ny_g, nz_g = ne, 0.0, -nn

            u0 = perim
            u1 = perim + seg_len
            perim = u1

            pos_list.append((e0, ue0 + base_h, -n0))
            pos_list.append((e1, ue1 + base_h, -n1))
            pos_list.append((e1, ue1 + roof_h, -n1))
            pos_list.append((e0, ue0 + roof_h, -n0))

            nrm_list.append((nx_g, ny_g, nz_g))
            nrm_list.append((nx_g, ny_g, nz_g))
            nrm_list.append((nx_g, ny_g, nz_g))
            nrm_list.append((nx_g, ny_g, nz_g))

            uv_list.append((u0, 0.0))
            uv_list.append((u1, 0.0))
            uv_list.append((u1, h))
            uv_list.append((u0, h))

            col_list.append(vcol)
            col_list.append(vcol)
            col_list.append(vcol)
            col_list.append(vcol)

            idx_list.extend([v_cursor, v_cursor + 1, v_cursor + 2, v_cursor, v_cursor + 2, v_cursor + 3])
            v_cursor += 4

        # 2. Roof cap (uv.x = -1.0 < 0 roof marker)
        tris = triangulate_ccw_2d(east_arr, north_arr)
        if tris:
            roof_base = v_cursor
            for i in range(n_pts):
                pos_list.append((east_arr[i], up_ellip_arr[i] + roof_h, -north_arr[i]))
                nrm_list.append((0.0, 1.0, 0.0))
                uv_list.append((-1.0, -1.0))
                col_list.append(vcol)
            v_cursor += n_pts
            for a, bi, c in tris:
                idx_list.extend([roof_base + a, roof_base + bi, roof_base + c])

    positions = np.asarray(pos_list, dtype=np.float32)
    normals = np.asarray(nrm_list, dtype=np.float32)
    uvs = np.asarray(uv_list, dtype=np.float32)
    colors = np.asarray(col_list, dtype=np.uint8)
    indices = np.asarray(idx_list, dtype=np.uint32)

    n_bytes = write_glb(tile_path, positions, normals, uvs, colors, indices)
    return transform_16, min_z_m, max_z_m, n_bytes


def build_tileset(buildings: list[dict[str, Any]], out_dir: Path, dem: NanjingDEM) -> dict[str, Any]:
    dlat = (NORTH - SOUTH) / GRID_ROWS
    dlon = (EAST - WEST) / GRID_COLS

    grid: dict[tuple[int, int], list[dict[str, Any]]] = {}
    for b in buildings:
        r = min(GRID_ROWS - 1, max(0, int((b["lat"] - SOUTH) / dlat)))
        c = min(GRID_COLS - 1, max(0, int((b["lon"] - WEST) / dlon)))
        grid.setdefault((r, c), []).append(b)

    for old_glb in out_dir.glob("tile_*.glb"):
        old_glb.unlink()

    t0 = time.time()
    print(f"[TILES] Baking {len(buildings)} buildings into {len(grid)}/{GRID_ROWS*GRID_COLS} tiles...")

    children = []
    total_glb_bytes = 0
    max_city_z = 0.0

    for r in range(GRID_ROWS):
        for c in range(GRID_COLS):
            tb = grid.get((r, c))
            if not tb:
                continue
            t_south = SOUTH + r * dlat
            t_north = SOUTH + (r + 1) * dlat
            t_west = WEST + c * dlon
            t_east = WEST + (c + 1) * dlon
            lat0 = 0.5 * (t_south + t_north)
            lon0 = 0.5 * (t_west + t_east)

            fname = f"tile_{r}_{c}.glb"
            fpath = out_dir / fname
            transform_16, min_z, max_z, n_bytes = bake_tile_glb(fpath, tb, lat0, lon0, dem)
            total_glb_bytes += n_bytes
            if max_z > max_city_z:
                max_city_z = max_z

            b_south = min(t_south, min(x["lat"] for x in tb)) - 0.0008
            b_north = max(t_north, max(x["lat"] for x in tb)) + 0.0008
            b_west = min(t_west, min(x["lon"] for x in tb)) - 0.0008
            b_east = max(t_east, max(x["lon"] for x in tb)) + 0.0008

            children.append(
                {
                    "boundingVolume": {
                        "region": [
                            math.radians(b_west),
                            math.radians(b_south),
                            math.radians(b_east),
                            math.radians(b_north),
                            round(min(min_z, -5.0) - 2.0, 2),
                            round(max_z + 10.0, 2),
                        ]
                    },
                    "geometricError": 0.0,
                    "transform": transform_16,
                    "content": {"uri": fname},
                }
            )

    tileset = {
        "asset": {
            "version": "1.1",
            "tilesetVersion": f"nanjing-2072-overture-{OVERTURE_RELEASE}",
        },
        "geometricError": 4096.0,
        "root": {
            "boundingVolume": {
                "region": [
                    math.radians(WEST),
                    math.radians(SOUTH),
                    math.radians(EAST),
                    math.radians(NORTH),
                    -10.0,
                    round(max(600.0, max_city_z + 20.0), 2),
                ]
            },
            "geometricError": 1024.0,
            "refine": "ADD",
            "children": children,
        },
    }

    tileset_path = out_dir / "tileset.json"
    tileset_path.write_text(json.dumps(tileset, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[TILES] Baked {len(children)} GLB tiles ({total_glb_bytes/(1024*1024):.2f} MB) in {time.time()-t0:.1f}s")

    return {
        "building_count": len(buildings),
        "tile_count": len(children),
        "total_glb_bytes": total_glb_bytes,
        "tileset_bytes": tileset_path.stat().st_size,
        "max_elevation_z_m": round(max_city_z, 1),
    }


def main() -> None:
    t0 = time.time()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    SAT_PYRAMID_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Real 3D Terrain DEM (512x512 Terrarium PNG + bilinear sampler)
    dem, dem_stats = build_terrarium_dem(OUT_DIR / "nanjing_dem.png", zoom=11, size=512)

    # 2. High-Res Satellite Tile Pyramid (z=13..16) + crisp z=14 fallback nanjing_sat.jpg
    sat_pyramid_stats = fetch_satellite_pyramid()
    sat_w, sat_h = ensure_fallback_sat_jpg(OUT_DIR / "nanjing_sat.jpg", zoom=14)

    # 3. Full Overture Maps 2026-11-18.0 Buildings + cached OSM enrichment
    osm_grid = load_cached_osm_lookup()
    buildings = fetch_overture_buildings(osm_grid)

    if len(buildings) < 50000:
        raise RuntimeError(f"Expected >=50,000 Overture buildings, got {len(buildings)}")

    # 4. Bake 8x8 Cesium 3D Tiles 1.1 GLBs anchored to real DEM relief
    tiles_summary = build_tileset(buildings, OUT_DIR, dem)

    report = {
        "status": "ok",
        "elapsed_s": round(time.time() - t0, 2),
        "bounds_wgs84": [WEST, SOUTH, EAST, NORTH],
        "dem_terrarium": dem_stats,
        "satellite_pyramid": sat_pyramid_stats,
        "satellite_fallback_jpg": {
            "width_px": sat_w,
            "height_px": sat_h,
            "size_kb": round((OUT_DIR / "nanjing_sat.jpg").stat().st_size / 1024.0, 1),
        },
        "tileset_3d": {
            "overture_release": OVERTURE_RELEASE,
            "building_count": tiles_summary["building_count"],
            "tile_count": tiles_summary["tile_count"],
            "max_elevation_z_m": tiles_summary["max_elevation_z_m"],
            "glb_total_mb": round(tiles_summary["total_glb_bytes"] / (1024.0 * 1024.0), 2),
        },
    }
    print("\n=== ROUND 2 NANJING 3D CITY BUILD SUMMARY ===")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
