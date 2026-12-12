"""Apply all 4 post-audit fixes cleanly to `zetianji_2072`:

1. Deduplicate legacy 3x trajectory anchors and apply all 17 canon trajectory refinements
   (Wood/Suigintou/SEERS, Jiulong, Rip solo without WH24, Wesker, Jobe, Leonard/Gates/Gilvie,
   Alberstein brothers, Smith/Diego/Hoffman, Karenin & all 19 SRT members, Wilde).
2. Register `vital_status` state machine, mark `char_wilde` deceased at t=1.86 (Dec 23 20:40),
   and truncate Wilde's spatial anchor at t=1.86.
3. Sync all 57 geographic sites into `mf_earth_2072`'s `backdrop_spec.params.sites`.
4. Re-mount the upgraded `zetianji_2072_asp` Clingo plugin with `dead_actor_active_anchor`.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from world_sandbox.api.sdk import WorldSandboxSDK

REPO_ROOT = Path(__file__).resolve().parent.parent
DB_PATH = REPO_ROOT / "world_sandbox.db"
PLUGIN_DIR = REPO_ROOT / "scripts" / "plugins" / "zetianji_2072_asp"
SANDBOX_ID = "zetianji_2072"
EARTH_RADIUS = 8.5


def geo_to_xyz(lat_deg: float, lon_deg: float, alt_km: float = 0.0, radius: float = EARTH_RADIUS) -> list[float]:
    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg)
    r = radius + (alt_km / 6371.0) * radius * 2.5
    x = r * math.cos(lat) * math.cos(lon)
    y = r * math.sin(lat)
    z = -r * math.cos(lat) * math.sin(lon)
    return [round(x, 4), round(y, 4), round(z, 4)]


# Canonical refined trajectories (strictly non-overlapping half-open intervals [t0, t1))
REFINED_TRAJECTORIES: dict[str, list[tuple[str, float, float]]] = {
    "char_wood": [
        ("loc_ny_alberstein", 0.0, 1.08),
        ("loc_hudson_bay", 1.08, 1.11),
        ("loc_ny_jfk", 1.11, 1.15),
        ("loc_puhu", 1.15, 1.65),
        ("loc_qilin_industrial", 1.65, 2.29),
        ("loc_jiangning", 2.29, 2.58),
        ("loc_jiankang", 2.58, 2.70),
        ("loc_lamb_shelter", 2.70, 3.40),
        ("loc_qilin_slum", 3.40, 10.0),
    ],
    "char_suigintou": [
        ("loc_ny_alberstein", 0.0, 1.08),
        ("loc_hudson_bay", 1.08, 1.11),
        ("loc_ny_jfk", 1.11, 1.15),
        ("loc_puhu", 1.15, 1.65),
        ("loc_qilin_industrial", 1.65, 2.29),
        ("loc_jiangning", 2.29, 2.58),
        ("loc_jiankang", 2.58, 2.70),
        ("loc_lamb_shelter", 2.70, 3.40),
        ("loc_qilin_slum", 3.40, 10.0),
    ],
    "char_seers": [
        ("loc_ny_alberstein", 0.0, 1.11),
        ("loc_ny_jfk", 1.11, 1.15),
        ("loc_puhu", 1.15, 1.65),
        ("loc_qilin_industrial", 1.65, 2.29),
        ("loc_jiangning", 2.29, 2.52),
        ("loc_qilin_landfill", 2.52, 10.0),
    ],
    "char_jiulong": [
        ("loc_toybox3", 0.0, 1.50),
        ("loc_puhu_us_consulate", 1.50, 1.84),
        ("loc_puhu_binjiang_park", 1.84, 2.05),
        ("loc_jiangning", 2.05, 2.80),
        ("loc_jiankang", 2.80, 3.45),
        ("loc_baohuashan", 3.45, 3.75),
        ("loc_jiankang_hilton", 3.75, 3.95),
        ("loc_xiayan_hq", 3.95, 4.50),
        ("loc_baotaqiao", 4.50, 4.68),
        ("loc_qilin_landfill", 4.68, 4.74),
        ("loc_zhuque_lake", 4.74, 4.77),
        ("loc_dashengguan_wh24", 4.77, 10.0),
    ],
    # Rip explicitly does NOT attend Warehouse 24 assembly (DAY SET L1880, L1932, L2016)
    "char_rip": [
        ("loc_los_angeles", 0.0, 1.82),
        ("loc_puhu_us_consulate", 1.82, 1.84),
        ("loc_puhu_binjiang_park", 1.84, 2.05),
        ("loc_xiayan_red30", 2.05, 10.0),
    ],
    "char_wesker": [
        ("loc_los_angeles", 0.0, 1.80),
        ("loc_puhu_pudong_airport", 1.80, 2.25),
        ("loc_jiankang", 2.25, 4.20),
        ("loc_jiangning", 4.20, 4.50),
        ("loc_dashengguan_wh24", 4.50, 10.0),
    ],
    "char_jobe": [
        ("loc_los_angeles", 0.0, 1.82),
        ("loc_puhu_us_consulate", 1.82, 1.86),
        ("loc_puhu", 1.86, 4.75),
        ("loc_dashengguan_wh24", 4.75, 10.0),
    ],
    "char_leonard": [
        ("loc_toybox3", 0.0, 1.50),
        ("loc_lmg_maryland", 1.50, 2.30),
        ("loc_los_angeles", 2.30, 4.90),
        ("loc_montana_farm", 4.90, 10.0),
    ],
    "char_gates_jr": [
        ("loc_lmg_maryland", 0.0, 2.10),
        ("loc_los_angeles", 2.10, 10.0),
    ],
    "char_gilvie": [
        ("loc_lmg_maryland", 0.0, 2.10),
        ("loc_los_angeles", 2.10, 10.0),
    ],
    "char_baker_alberstein": [
        ("loc_ny_alberstein", 0.0, 2.80),
        ("loc_los_angeles", 2.80, 3.20),
        ("loc_ny_alberstein", 3.20, 10.0),
    ],
    "char_martin_alberstein": [
        ("loc_ny_alberstein", 0.0, 2.80),
        ("loc_los_angeles", 2.80, 3.20),
        ("loc_ny_alberstein", 3.20, 10.0),
    ],
    "char_smith_cn": [
        ("loc_yanjing", 0.0, 3.75),
        ("loc_jiankang_hilton", 3.75, 3.88),
        ("loc_xiayan_hq", 3.88, 4.70),
        ("loc_qilin_landfill", 4.70, 4.74),
        ("loc_zhuque_lake", 4.74, 10.0),
    ],
    "char_diego": [
        ("loc_washington_dc", 0.0, 3.75),
        ("loc_jiankang_hilton", 3.75, 3.88),
        ("loc_xiayan_hq", 3.88, 4.70),
        ("loc_qilin_landfill", 4.70, 4.74),
        ("loc_zhuque_lake", 4.74, 10.0),
    ],
    "char_hoffman": [
        ("loc_ny_alberstein", 0.0, 3.50),
        ("loc_xiayan_hq", 3.50, 4.70),
        ("loc_qilin_landfill", 4.70, 4.74),
        ("loc_zhuque_lake", 4.74, 4.77),
        ("loc_dashengguan_wh24", 4.77, 10.0),
    ],
    # Wilde killed by Jiulong at Puhu Binjiang Park at Dec 23 20:40 (t=1.86)
    "char_wilde": [
        ("loc_puhu", 0.0, 1.84),
        ("loc_puhu_binjiang_park", 1.84, 1.86),
    ],
    "srt_karenin": [
        ("loc_los_angeles", 0.0, 1.82),
        ("loc_puhu_us_consulate", 1.82, 1.84),
        ("loc_puhu_binjiang_park", 1.84, 2.05),
        ("loc_zijinshan", 2.05, 2.55),
        ("loc_zhenjiang", 2.55, 3.25),
        ("loc_jiankang", 3.25, 4.76),
        ("loc_dashengguan_wh24", 4.76, 10.0),
    ],
}

SRT_INIT_DEPLOY = {
    "srt_xia_yulan": ("loc_toybox3", "loc_yangzhou"),
    "srt_xia_yufang": ("loc_toybox3", "loc_yangzhou"),
    "srt_danigan": ("loc_toybox3", "loc_changzhou"),
    "srt_guan_bianbao": ("loc_toybox3", "loc_zhenjiang"),
    "srt_sena": ("loc_los_angeles", "loc_jiankang"),
    "srt_kugayama_takuma": ("loc_los_angeles", "loc_jiankang"),
    "srt_zaid": ("loc_los_angeles", "loc_jiankang"),
    "srt_qasim": ("loc_los_angeles", "loc_jiankang"),
    "srt_kramadi": ("loc_los_angeles", "loc_jiankang"),
    "srt_wilhelm": ("loc_los_angeles", "loc_jiankang"),
    "srt_harris": ("loc_los_angeles", "loc_jiankang"),
    "srt_fowler": ("loc_los_angeles", "loc_jiankang"),
    "srt_sabina": ("loc_los_angeles", "loc_jiankang"),
    "srt_brian": ("loc_los_angeles", "loc_jiankang"),
    "srt_andy": ("loc_los_angeles", "loc_jiankang"),
    "srt_jackson": ("loc_los_angeles", "loc_jiankang"),
    "srt_baptiste": ("loc_los_angeles", "loc_jiankang"),
    "srt_gray": ("loc_los_angeles", "loc_jiankang"),
}
for sid, (us_loc, cn_loc) in SRT_INIT_DEPLOY.items():
    if cn_loc != "loc_jiankang":
        REFINED_TRAJECTORIES[sid] = [
            (us_loc, 0.0, 1.82),
            ("loc_puhu_us_consulate", 1.82, 2.05),
            (cn_loc, 2.05, 2.33),
            ("loc_jiankang", 2.33, 4.76),
            ("loc_dashengguan_wh24", 4.76, 10.0),
        ]
    else:
        REFINED_TRAJECTORIES[sid] = [
            (us_loc, 0.0, 1.82),
            ("loc_puhu_us_consulate", 1.82, 2.05),
            ("loc_jiankang", 2.05, 4.76),
            ("loc_dashengguan_wh24", 4.76, 10.0),
        ]


def load_asp_plugin_manifest() -> dict[str, Any]:
    manifest = json.loads((PLUGIN_DIR / "plugin.json").read_text(encoding="utf-8"))
    rules_lp = (PLUGIN_DIR / "rules.lp").read_text(encoding="utf-8")
    manifest["asp_rules"] = [rules_lp]
    manifest.pop("asp_files", None)
    return manifest


def finalize_zetianji(db_path: Path = DB_PATH) -> dict[str, Any]:
    sdk = WorldSandboxSDK(db_path=str(db_path))
    try:
        snap = sdk.get_snapshot(SANDBOX_ID)

        # Build geo lookup across all 57 geographic sites
        geo_sites: list[dict[str, Any]] = []
        loc_geo: dict[str, dict[str, float]] = {}
        for e in snap.get("entities") or []:
            if e.get("entity_type") in ("city", "facility", "military_base"):
                g = (e.get("attrs") or {}).get("geo")
                if isinstance(g, dict) and "lat" in g and "lon" in g:
                    lat, lon, alt_m = float(g["lat"]), float(g["lon"]), float(g.get("alt_m", 20))
                    loc_geo[e["entity_id"]] = {"lat": lat, "lon": lon, "alt_m": alt_m}
                    geo_sites.append(
                        {
                            "entity_id": e["entity_id"],
                            "name": e.get("name", e["entity_id"]),
                            "lat": lat,
                            "lon": lon,
                            "alt_m": alt_m,
                        }
                    )

        commands: list[dict[str, Any]] = [
            {
                "command_type": "register_state_machine",
                "payload": {"key": "vital_status", "spec": {"states": ["alive", "dead"]}},
            },
            # Wilde alive [0.0, 1.86), dead [1.86, 10.0]
            {
                "command_type": "set_state",
                "payload": {
                    "state_id": "st_wilde_alive",
                    "entity_id": "char_wilde",
                    "machine_id": "vital_status",
                    "value": "alive",
                    "valid_from": 0.0,
                    "valid_to": 1.86,
                },
            },
            {
                "command_type": "set_state",
                "payload": {
                    "state_id": "st_wilde_dead",
                    "entity_id": "char_wilde",
                    "machine_id": "vital_status",
                    "value": "dead",
                    "valid_from": 1.86,
                    "valid_to": 10.0,
                },
            },
        ]

        # 1. Retire ALL legacy anchors for refined entities (zero-length interval [-999, -999))
        retired_count = 0
        for anc in snap.get("spatial_anchors") or []:
            eid = anc.get("entity_id")
            aid = anc.get("anchor_id")
            if eid in REFINED_TRAJECTORIES and aid:
                retired_count += 1
                commands.append(
                    {
                        "command_type": "set_anchor",
                        "payload": {
                            "anchor_id": aid,
                            "entity_id": eid,
                            "container_id": anc.get("container_id"),
                            "manifold_id": "mf_earth_2072",
                            "coords": anc.get("coords") or [0.0, 0.0, 0.0],
                            "valid_from": -999.0,
                            "valid_to": -999.0,
                        },
                    }
                )

        # 2. Write clean canonical non-overlapping trajectories with deterministic IDs
        written_anchors = 0
        for eid, spans in REFINED_TRAJECTORIES.items():
            for step_idx, (loc_id, t0, t1) in enumerate(spans):
                eff_loc = loc_id if loc_id in loc_geo else "loc_jiankang"
                g = loc_geo[eff_loc]
                written_anchors += 1
                commands.append(
                    {
                        "command_type": "set_anchor",
                        "payload": {
                            "anchor_id": f"anc_v2_{eid}_{step_idx:02d}_{eff_loc}",
                            "entity_id": eid,
                            "container_id": eff_loc,
                            "manifold_id": "mf_earth_2072",
                            "coords": geo_to_xyz(g["lat"], g["lon"], g["alt_m"] / 1000.0 + 0.2),
                            "valid_from": t0,
                            "valid_to": t1,
                        },
                    }
                )

        # 3. Sync ALL 57 geographic sites into mf_earth_2072 backdrop_spec.params.sites
        commands.append(
            {
                "command_type": "add_manifold",
                "payload": {
                    "manifold_id": "mf_earth_2072",
                    "domain_id": "default",
                    "label": "2072 地球地表与近地空间",
                    "topology_mode": "physical",
                    "dimensions": 3,
                    "bounded": True,
                    "backdrop_spec": {
                        "provider_id": "cesium_earth",
                        "renderer_url": "/optional_backdrops/cesium_earth/backdrop.js",
                        "params": {
                            "radius": EARTH_RADIUS,
                            "auto_rotate": False,
                            "offline_fallback": True,
                            "xray_supported": False,
                            "enable_cesium_js": True,
                            "default_imagery": "osm",
                            "initial_camera": {
                                "lat": 32.06,
                                "lon": 118.80,
                                "height_m": 2200000,
                            },
                            "sites": geo_sites,
                        },
                    },
                },
            }
        )

        res = sdk.commit(SANDBOX_ID, commands)
        if not res.get("committed"):
            raise RuntimeError(f"Failed to commit finalize fixes: {res.get('diagnostics')}")

        # 4. Re-mount upgraded Clingo ASP plugin with dead_actor_active_anchor rule
        mres = sdk.mount_plugin(SANDBOX_ID, load_asp_plugin_manifest())
        if not mres.get("committed"):
            raise RuntimeError(f"Failed to re-mount ASP plugin: {mres.get('diagnostics')}")

        return {
            "retired_legacy_anchors": retired_count,
            "written_refined_anchors": written_anchors,
            "refined_entities_count": len(REFINED_TRAJECTORIES),
            "synced_backdrop_sites": len(geo_sites),
            "asp_plugin_remounted": True,
        }
    finally:
        sdk.close()


if __name__ == "__main__":
    print(json.dumps(finalize_zetianji(), ensure_ascii=False, indent=2))
