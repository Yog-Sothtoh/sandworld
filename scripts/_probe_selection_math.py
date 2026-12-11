import json
import math
import sqlite3


def norm_lon(lon):
    while lon > 180.0:
        lon -= 360.0
    while lon < -180.0:
        lon += 360.0
    return lon


def bounds(reg):
    lat_min = float(reg["lat_min"])
    lat_max = float(reg["lat_max"])
    lon_min = norm_lon(float(reg["lon_min"]))
    lon_max = norm_lon(float(reg["lon_max"]))
    span_lat = max(lat_max - lat_min, 1e-4)
    span_lon = max(lon_max - lon_min, 1e-4) if lon_max > lon_min else max((180.0 - lon_min) + (lon_max + 180.0), 1e-4)
    center_lon = (lon_min + lon_max) * 0.5 if lon_max > lon_min else norm_lon(lon_min + span_lon * 0.5)
    return {
        "lat_min": lat_min,
        "lat_max": lat_max,
        "lon_min": lon_min,
        "lon_max": lon_max,
        "span_lat": span_lat,
        "span_lon": span_lon,
        "area": span_lat * span_lon,
        "center_lat": (lat_min + lat_max) * 0.5,
        "center_lon": center_lon,
    }


def inside(lat, lon, b):
    if lat < b["lat_min"] or lat > b["lat_max"]:
        return False
    if b["lon_max"] > b["lon_min"]:
        return b["lon_min"] <= lon <= b["lon_max"]
    return lon >= b["lon_min"] or lon <= b["lon_max"]


conn = sqlite3.connect("world_sandbox.db")
spec = json.loads(
    conn.execute("select fact_json from facts where sandbox_id='nirn_unified' and kind='manifolds'").fetchone()[0]
)["backdrop_spec"]["params"]
regions = spec["detail_regions"]

for focus_lat, focus_lon, tag in ((35.0, -45.0, "skyrim camera"), (11.48043, -48.15, "imperial city camera")):
    lon = norm_lon(focus_lon)
    rows = []
    for reg in regions:
        b = bounds(reg)
        is_in = inside(focus_lat, lon, b)
        cos_lat = math.cos(math.radians(focus_lat))
        d_lat = focus_lat - b["center_lat"]
        d_lon = lon - b["center_lon"]
        if d_lon > 180:
            d_lon -= 360
        if d_lon < -180:
            d_lon += 360
        d_lon *= cos_lat
        diag = max(1e-3, math.hypot(b["span_lat"], b["span_lon"] * cos_lat))
        cd = math.hypot(d_lat, d_lon) / diag
        rows.append(
            {
                "key": reg.get("key") or reg.get("id") or reg.get("label"),
                "inside": is_in,
                "center_dist": cd,
                "area": b["area"],
                "priority": reg.get("priority", 0),
                "has_biome": bool(reg.get("biome_url")),
            }
        )
    inside_rows = [r for r in rows if r["inside"]]
    print(f"\n=== {tag} (lat {focus_lat}, lon {focus_lon}) containing regions: {len(inside_rows)}")
    print("  --- OLD rule (smallest area among containing) ---")
    for r in sorted(inside_rows, key=lambda r: (r["area"], -r["priority"]))[:4]:
        print(f"    {r['key']:26s} area={r['area']:8.1f} prio={r['priority']:2d} centerDist={r['center_dist']:.3f} biome={r['has_biome']}")
    print("  --- NEW rule (nearest normalised centre among containing) ---")
    for r in sorted(inside_rows, key=lambda r: (r["center_dist"], -r["priority"], r["area"]))[:4]:
        print(f"    {r['key']:26s} area={r['area']:8.1f} prio={r['priority']:2d} centerDist={r['center_dist']:.3f} biome={r['has_biome']}")
