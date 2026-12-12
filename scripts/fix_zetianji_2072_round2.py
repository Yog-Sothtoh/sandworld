#!/usr/bin/env python3
"""Round-2 cleanup for zetianji_2072:
1. Retire stale numbered duplicate spatial_anchors that overlap identically with named anc_traj_*_loc_* anchors.
2. Mark pre-2072 deceased characters (char_frank_wesker, char_antonio_cornilo) as vital_status=dead and retire their active 2072 anchors.
3. Add visual_bindings for all remaining unbound equipment (14) and bioweapon (6) entities.
4. Add fac_paramount -> char_king_richard ownership edge.
"""

import json
import re
import sqlite3
from collections import defaultdict
from world_sandbox.api.sdk import WorldSandboxSDK

DB_PATH = "world_sandbox.db"
SANDBOX_ID = "zetianji_2072"


def load_active():
    conn = sqlite3.connect(DB_PATH)
    latest = {}
    for tx, kind, rid, tomb, fj in conn.execute(
        "SELECT tx_seq, kind, record_id, tombstone, fact_json FROM facts "
        "WHERE sandbox_id=? ORDER BY tx_seq ASC",
        (SANDBOX_ID,),
    ):
        latest[(kind, rid)] = (tomb, json.loads(fj))
    conn.close()
    return {k: v[1] for k, v in latest.items() if v[0] == 0}


def main():
    sdk = WorldSandboxSDK(db_path=DB_PATH)
    active = load_active()

    # 1. Retire duplicate numbered anchors when a named anchor covers the exact same (entity_id, container_id, valid_from, valid_to)
    groups = defaultdict(list)
    for (k, rid), p in active.items():
        if k == "spatial_anchors":
            key = (p.get("entity_id"), p.get("container_id"), p.get("valid_from"), p.get("valid_to"))
            groups[key].append(rid)

    retired_dups = 0
    for key, rids in groups.items():
        if len(rids) <= 1:
            continue
        named = [r for r in rids if "_loc_" in r]
        numbered = [r for r in rids if re.search(r"_\d+$", r)]
        if named and numbered:
            for r in numbered:
                sdk.retire_record(
                    SANDBOX_ID,
                    "spatial_anchors",
                    r,
                    reason=f"Duplicate numbered anchor superseded by {named[0]}",
                )
                retired_dups += 1
    print(f"[ROUND2-1] Retired {retired_dups} duplicate numbered spatial_anchors")

    # 2. Historical deceased characters: retire active 2072 anchors & set vital_status=dead
    deceased_pre_2072 = [
        ("char_frank_wesker", "st_frank_wesker_dead", "anc_traj_char_frank_wesker_loc_los_angeles"),
        ("char_antonio_cornilo", "st_antonio_cornilo_dead", "anc_traj_char_antonio_cornilo_loc_los_angeles"),
    ]
    for ent_id, st_id, anc_id in deceased_pre_2072:
        if ("spatial_anchors", anc_id) in active:
            sdk.retire_record(
                SANDBOX_ID,
                "spatial_anchors",
                anc_id,
                reason=f"{ent_id} died prior to 2072; removed active 2072 spatial anchor",
            )
        sdk.set_state(
            SANDBOX_ID,
            st_id,
            ent_id,
            "vital_status",
            "dead",
            valid_from=0.0,
            valid_to=10.0,
        )
    print(f"[ROUND2-2] Marked {len(deceased_pre_2072)} pre-2072 deceased characters as vital_status=dead and retired their 2072 anchors")

    # 3. Visual bindings for all unbound equipment & bioweapons
    vb_ents = {p["entity_id"] for (k, rid), p in active.items() if k == "visual_bindings"}
    added_vb = 0
    for (k, rid), p in sorted(active.items()):
        if k != "entities" or rid in vb_ents:
            continue
        et = p.get("entity_type")
        if et == "equipment":
            sdk.add_visual_binding(
                SANDBOX_ID,
                f"vb_{rid}",
                rid,
                shape="octahedron",
                color="#38bdf8",
                scale=0.85,
            )
            added_vb += 1
        elif et == "bioweapon":
            sdk.add_visual_binding(
                SANDBOX_ID,
                f"vb_{rid}",
                rid,
                shape="icosahedron",
                color="#f43f5e",
                scale=0.95,
            )
            added_vb += 1
    print(f"[ROUND2-3] Added {added_vb} visual_bindings for unbound equipment & bioweapons")

    # 4. Link fac_paramount -> char_king_richard
    if ("entities", "fac_paramount") in active and ("entities", "char_king_richard") in active:
        sdk.add_edge(
            SANDBOX_ID,
            "edge_fix_paramount_king_richard",
            "owned_by",
            "fac_paramount",
            "char_king_richard",
            projection="economy",
            valid_from=0.0,
            valid_to=12.0,
            metadata={
                "summary": "被瑞典国王理查德·贝纳多特收购以复兴古典真人电影",
                "source_ref": "DAY OPEN L3183",
            },
        )
        print("[ROUND2-4] Added edge_fix_paramount_king_richard")


if __name__ == "__main__":
    main()
