import json
import sqlite3

conn = sqlite3.connect("world_sandbox.db")
row = conn.execute(
    "select fact_json from facts where sandbox_id='nirn_unified' and kind='manifolds'"
).fetchone()
spec = json.loads(row[0])["backdrop_spec"]["params"]

print("params touching regions / splat / biome / border:")
for key, val in spec.items():
    low = key.lower()
    if any(tok in low for tok in ("region", "splat", "biome", "border", "heightmap", "road")):
        size = len(val) if isinstance(val, (list, dict)) else val
        print(f"  {key}: {type(val).__name__} n={size}")

regions = spec.get("detail_regions") or []
print(f"\ndetail_regions n={len(regions)}")
for reg in regions:
    rid = reg.get("id") or reg.get("key") or reg.get("label")
    print(f"  {rid} | lat {reg.get('lat_min')}..{reg.get('lat_max')} | lon {reg.get('lon_min')}..{reg.get('lon_max')}")
    for key, val in reg.items():
        if key.endswith("_url") or key in ("rank", "priority", "radius_deg", "order"):
            print(f"      {key} = {val}")

splats = spec.get("biome_splat_regions") or []
print(f"\nbiome_splat_regions n={len(splats)}")
for reg in splats[:6]:
    print("  ---")
    for key, val in reg.items():
        if isinstance(val, (str, int, float)) or key.endswith("_url"):
            print(f"      {key} = {val}")
