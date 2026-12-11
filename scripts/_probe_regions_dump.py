"""Dump detail_regions bounds from the fact store (backdrop manifold spec)."""
from __future__ import annotations

import json
import sqlite3

con = sqlite3.connect(r"world_sandbox.db")
rows = con.execute(
    "select record_id, fact_json from facts where kind like '%manifold%' and fact_json like '%detail_regions%'"
).fetchall()
print("rows:", len(rows))

regions = None
for record_id, raw in rows:
    try:
        data = json.loads(raw)
    except Exception:
        continue
    blob = json.dumps(data)
    if "detail_regions" not in blob:
        continue
    params = (data.get("attrs") or {}).get("params") or data.get("params") or {}
    if isinstance(params, dict) and params.get("detail_regions"):
        regions = params["detail_regions"]
        print("record:", record_id)
        break
    # Sometimes the spec nests params one level deeper.
    for key in ("spec", "backdrop_spec", "attrs"):
        sub = data.get(key)
        if isinstance(sub, dict):
            p = sub.get("params") or {}
            if isinstance(p, dict) and p.get("detail_regions"):
                regions = p["detail_regions"]
                print("record:", record_id, "via", key)
                break
    if regions:
        break

if not regions:
    print("detail_regions not found")
    raise SystemExit(1)

for reg in regions:
    lat = reg.get("lat_range") or (reg.get("lat_min"), reg.get("lat_max"))
    lon = reg.get("lon_range") or (reg.get("lon_min"), reg.get("lon_max"))
    print(
        f"{str(reg.get('key')):24s} prio={reg.get('priority')} lat={lat} lon={lon} "
        f"alb={str(reg.get('albedo_url')).split('/')[-1]} bm={str(reg.get('biome_url')).split('/')[-1]}"
    )
