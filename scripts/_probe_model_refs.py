import json
import sqlite3

TARGETS = [
    "models_l1/adamantine_tower.glb",
    "models_l1/crystal_like_law.glb",
    "models_l1/green_sap_graht.glb",
    "models_l1/red_mountain_caldera.glb",
    "models_l1/snow_throat_monastery.glb",
    "models_l1/white_gold_tower.glb",
    "models_l3/ic_outer_ring_wall.glb",
    "models_l4/council_chamber_cutaway.glb",
    "models_l5/amulet_of_kings.glb",
    "models_l5/elder_scroll.glb",
    "models_l5/heart_of_lorkhan.glb",
    "models_l5/kagrenac_tools.glb",
]

conn = sqlite3.connect("world_sandbox.db")


def walk(node, path, hits):
    if isinstance(node, dict):
        for key, val in node.items():
            if isinstance(val, str) and any(t in val for t in TARGETS):
                hits.append(f"{path}.{key} = {val}")
            else:
                walk(val, f"{path}.{key}", hits)
    elif isinstance(node, list):
        for idx, val in enumerate(node):
            if isinstance(val, str) and any(t in val for t in TARGETS):
                hits.append(f"{path}[{idx}] = {val}")
            else:
                walk(val, f"{path}[{idx}]", hits)


rows = conn.execute(
    "select kind, record_id, fact_json from facts where sandbox_id='nirn_unified'"
).fetchall()

by_kind = {}
for kind, rid, fj in rows:
    hits = []
    walk(json.loads(fj), rid, hits)
    if hits:
        by_kind.setdefault(kind, []).append((rid, hits))

for kind, items in sorted(by_kind.items()):
    ids = sorted({rid for rid, _ in items})
    print(f"{kind}: {len(ids)} records")
    for rid in ids:
        print(f"   {rid}")
    if kind != "entities":
        for rid, hits in items[:8]:
            for h in hits:
                print(f"      {h}")
