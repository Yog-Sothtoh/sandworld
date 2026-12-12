#!/usr/bin/env python3
"""Upgrade zetianji_2072 database for full frontend 3D Cesium & UX integration:
1. Fix 20 visual_bindings whose scale was stored as scalar float -> [s, s, s] (fixes /view/scene HTTP 500).
2. Add Agency capabilities for 15 key POV observers so scene.observers populates the POV selector.
3. Populate mf_earth_2072.backdrop_spec.params with declarative camera_presets, timeline_clock,
   tactical_zones, highlight_trajectories, tactical_hud, ui_skin, and hidden_default_layers.
"""

import json
import sqlite3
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

    # 1. Fix scalar float scale in visual_bindings -> [s, s, s]
    fixed_vb = 0
    for (k, rid), p in active.items():
        if k != "visual_bindings":
            continue
        sc = p.get("scale")
        if isinstance(sc, (int, float)):
            s = float(sc)
            sdk.add_visual_binding(
                SANDBOX_ID,
                rid,
                p["entity_id"],
                shape=p.get("shape", "sphere"),
                color=p.get("color", "#38bdf8"),
                scale=[s, s, s],
            )
            fixed_vb += 1
    print(f"[DATA-1] Fixed {fixed_vb} visual_bindings scale scalar -> [s, s, s]")

    # 2. Add Agency capabilities for key POV observers
    pov_observers = [
        ("char_wood", "Wood (Protagonist / Escapee POV)"),
        ("char_seers", "SEERS (Artificial Life POV)"),
        ("char_jiulong", "Jiulong (SRT ALPHA Commander POV)"),
        ("char_wesker", "Albert Wesker (Azoth Field Commander POV)"),
        ("char_leonard", "Leonard Testarossa (Azoth Strategist POV)"),
        ("char_vj", "VJ (Chimera / Bio-Weapons POV)"),
        ("char_mars", "MARS (Strategic AI POV)"),
        ("char_gaia_girl", "Gaia Girl (Redemption Branch POV)"),
        ("char_hoffman", "Hoffman (AHT Researcher POV)"),
        ("char_rip", "Rip Van Winkle (Special Operative POV)"),
        ("char_smith_cn", "Smith (Chines Security POV)"),
        ("char_diego", "Pedro Diego (FBI Deputy Director POV)"),
        ("char_oz", "Old Oz (US Intelligence Shadow POV)"),
        ("fac_chines_gov", "Chines Government / Golden Dragon Pavilion POV"),
        ("fac_us_gov", "US Federal Government / NSA / FBI POV"),
    ]
    added_caps = 0
    for ent_id, role_desc in pov_observers:
        if ("entities", ent_id) not in active:
            continue
        cap_id = f"cap_agency_{ent_id}"
        sdk.add_capability(
            SANDBOX_ID,
            cap_id,
            ent_id,
            "Agency",
            params={"observer_role": role_desc},
        )
        added_caps += 1
    print(f"[DATA-2] Added {added_caps} Agency capabilities for POV observers")

    # 3. Enrich mf_earth_2072 backdrop_spec.params with declarative config
    mf = active.get(("manifolds", "mf_earth_2072"))
    if not mf:
        raise RuntimeError("mf_earth_2072 not found")

    params = dict((mf.get("backdrop_spec") or {}).get("params") or {})
    params.update(
        {
            "radius": 8.5,
            "auto_rotate": False,
            "offline_fallback": True,
            "xray_supported": False,
            "enable_cesium_js": True,
            "default_imagery": "osm",
            "initial_camera": {"lat": 32.0603, "lon": 118.7969, "height_m": 2200000},
            "sites": "auto",
            "auto_sync_geo_sites": True,
            "ui_skin": "tactical_crisis",
            "hidden_default_layers": ["towers", "roads", "vegetation", "dynamics"],
            "dock_capabilities": {
                "w_phase": False,
                "sun_angle": False,
                "augur_lens": False,
                "augur_view": False,
                "wheel_tower": False,
                "tonal_audio": False,
            },
            "camera_presets": [
                {
                    "id": "preset_global_geopolitics",
                    "label": "全球地缘",
                    "label_en": "Global",
                    "scale_frame_id": "sf_global_earth",
                    "geo_camera": {
                        "lat": 36.0,
                        "lon": 165.0,
                        "height_m": 15500000,
                        "heading_deg": 0,
                        "pitch_deg": -89,
                        "duration_s": 1.4,
                    },
                },
                {
                    "id": "preset_east_china_delta",
                    "label": "华东长三角",
                    "label_en": "East China",
                    "scale_frame_id": "sf_east_china",
                    "geo_camera": {
                        "lat": 31.85,
                        "lon": 119.95,
                        "height_m": 480000,
                        "heading_deg": 0,
                        "pitch_deg": -72,
                        "duration_s": 1.3,
                    },
                },
                {
                    "id": "preset_jiankang_core",
                    "label": "建康核心战场",
                    "label_en": "Jiankang Core",
                    "scale_frame_id": "sf_jiankang_city",
                    "geo_camera": {
                        "lat": 32.045,
                        "lon": 118.815,
                        "height_m": 42000,
                        "heading_deg": 0,
                        "pitch_deg": -58,
                        "duration_s": 1.3,
                    },
                },
                {
                    "id": "preset_qilin_hotspot",
                    "label": "麒麟镇疫源点",
                    "label_en": "Qilin Hotspot",
                    "scale_frame_id": "sf_jiankang_city",
                    "geo_camera": {
                        "lat": 32.018,
                        "lon": 118.938,
                        "height_m": 6500,
                        "heading_deg": 0,
                        "pitch_deg": -50,
                        "duration_s": 1.2,
                    },
                },
                {
                    "id": "preset_na_east_ny_dc",
                    "label": "纽约 / 华盛顿",
                    "label_en": "NY / DC",
                    "scale_frame_id": "sf_global_earth",
                    "geo_camera": {
                        "lat": 39.85,
                        "lon": -75.5,
                        "height_m": 620000,
                        "heading_deg": 0,
                        "pitch_deg": -70,
                        "duration_s": 1.4,
                    },
                },
                {
                    "id": "preset_na_west_la",
                    "label": "洛杉矶",
                    "label_en": "Los Angeles",
                    "scale_frame_id": "sf_global_earth",
                    "geo_camera": {
                        "lat": 34.02,
                        "lon": -118.31,
                        "height_m": 65000,
                        "heading_deg": 0,
                        "pitch_deg": -60,
                        "duration_s": 1.4,
                    },
                },
                {
                    "id": "preset_montana_farm",
                    "label": "蒙大拿农场",
                    "label_en": "Montana",
                    "scale_frame_id": "sf_global_earth",
                    "geo_camera": {
                        "lat": 46.08,
                        "lon": -114.12,
                        "height_m": 48000,
                        "heading_deg": 0,
                        "pitch_deg": -55,
                        "duration_s": 1.4,
                    },
                },
            ],
            "timeline_clock": {
                "mode": "piecewise_datetime",
                "timezone_label": "UTC+8",
                "utc_offset_minutes": 480,
                "show_raw_t": True,
                "display_range": [0.0, 10.0],
                "anchors": [
                    {"t": 0.0, "iso": "2072-12-22T00:00:00+08:00"},
                    {"t": 10.0, "iso": "2073-01-01T00:00:00+08:00"},
                ],
                "phases": [
                    {"id": "day_open", "label": "DAY OPEN", "t_start": 0.0, "t_end": 2.0, "tone": "teal"},
                    {"id": "day_fall", "label": "DAY FALL", "t_start": 2.0, "t_end": 3.0, "tone": "amber"},
                    {"id": "day_rest", "label": "DAY REST", "t_start": 3.0, "t_end": 4.0, "tone": "slate"},
                    {"id": "day_set", "label": "DAY SET", "t_start": 4.0, "t_end": 5.0, "tone": "crimson"},
                    {"id": "redemption", "label": "救赎线", "label_en": "REDEMPTION", "t_start": 5.0, "t_end": 10.0, "tone": "pink"},
                ],
            },
            "landmark_lod": {
                "tiers": {
                    "1": {"max_height_m": 40000000, "min_height_m": 0, "pixel_size": 11},
                    "2": {"max_height_m": 2400000, "min_height_m": 0, "pixel_size": 9},
                    "3": {"max_height_m": 160000, "min_height_m": 0, "pixel_size": 7},
                },
                "cluster_disable_below_m": 38000,
                "cluster_pixel_range": 42,
                "label_declutter": True,
            },
            "tactical_layers": [
                {"id": "landmarks", "label": "地理据点 (57)", "label_en": "Sites (57)", "color": "#38bdf8", "default_on": True},
                {"id": "trajectories", "label": "行动轨迹", "label_en": "Trajectories", "color": "#f0c850", "default_on": True},
                {"id": "security", "label": "封锁 / 断网区", "label_en": "Blockade / NICS", "color": "#f59e0b", "default_on": True},
                {"id": "hazard", "label": "搜索 / 氯气圈", "label_en": "Search / Hazmat", "color": "#84cc16", "default_on": True},
                {"id": "ecology", "label": "救赎粉红生态波", "label_en": "Pink Earth Wave", "color": "#ff4d88", "default_on": True},
            ],
            "tactical_zones": [
                {
                    "id": "zone_hudson_12h_lockdown",
                    "label": "哈德逊河 12h 国民警卫队封锁圈",
                    "kind": "blockade",
                    "layer_group": "security",
                    "center": {"lat": 40.7, "lon": -74.02},
                    "radius_m": 18000,
                    "color": "#3b82f6",
                    "t_start": 1.0,
                    "t_end": 1.55,
                },
                {
                    "id": "zone_east_china_nics_blackout",
                    "label": "华东 NICS 36h 断网区",
                    "kind": "blackout",
                    "layer_group": "security",
                    "center": {"lat": 31.65, "lon": 120.15},
                    "radius_m": 260000,
                    "color": "#f59e0b",
                    "t_start": 1.55,
                    "t_end": 3.05,
                },
                {
                    "id": "zone_jiankang_zhenjiang_15000km2",
                    "label": "建康—镇江 15,000 km² 联合搜索圈",
                    "kind": "search_grid",
                    "layer_group": "hazard",
                    "center": {"lat": 32.125, "lon": 119.11},
                    "radius_m": 69100,
                    "color": "#e05a3f",
                    "t_start": 2.05,
                    "t_end": 5.0,
                },
                {
                    "id": "zone_qilin_chlorine_lockdown",
                    "label": "麒麟镇贫民窟高压氯气封锁区",
                    "kind": "chlorine_plume",
                    "layer_group": "hazard",
                    "center": {"lat": 32.0205, "lon": 118.9425},
                    "radius_start_m": 600,
                    "radius_end_m": 2200,
                    "color": "#84cc16",
                    "t_start": 4.75,
                    "t_end": 5.9,
                },
                {
                    "id": "zone_redemption_pink_earth_wave",
                    "label": "《救赎》线粉红色地球生态扩散波",
                    "kind": "ecological_wave",
                    "layer_group": "ecology",
                    "center": {"lat": 32.012, "lon": 118.942},
                    "radius_start_m": 2000,
                    "radius_end_m": 20015000,
                    "color": "#ff4d88",
                    "edge_color": "#ffd1ea",
                    "t_start": 2.8,
                    "t_end": 10.0,
                    "keyframes": [
                        {"t": 2.8, "radius_m": 2000},
                        {"t": 6.8, "radius_m": 25000},
                        {"t": 7.0, "radius_m": 180000},
                        {"t": 8.5, "radius_m": 2800000},
                        {"t": 9.9, "radius_m": 12000000},
                        {"t": 10.0, "radius_m": 20015000},
                    ],
                },
            ],
            "highlight_trajectories": [
                {"entity_id": "char_wood", "label": "伍德", "color": "#f0c850", "width": 3.0},
                {"entity_id": "char_seers", "label": "SEERS", "color": "#ff4d88", "width": 3.2},
                {"entity_id": "char_jiulong", "label": "九龙", "color": "#d94a38", "width": 3.0},
                {"entity_id": "char_wesker", "label": "威斯克", "color": "#5c7ee6", "width": 2.6},
                {"entity_id": "char_leonard", "label": "莱昂纳德", "color": "#c99449", "width": 2.4},
                {"entity_id": "char_rip", "label": "利普", "color": "#b34d7a", "width": 2.2},
                {"entity_id": "char_hoffman", "label": "霍夫曼", "color": "#78a68e", "width": 2.2},
                {"entity_id": "char_diego", "label": "迪亚哥", "color": "#38bdf8", "width": 2.0},
                {"entity_id": "srt_karenin", "label": "卡列宁", "color": "#4f86c6", "width": 1.8},
            ],
            "tactical_hud": {
                "enabled": True,
                "default_layers": {
                    "landmarks": True,
                    "trajectories": True,
                    "security": True,
                    "hazard": True,
                    "ecology": True,
                },
            },
        }
    )

    new_backdrop = dict(mf.get("backdrop_spec") or {})
    new_backdrop["params"] = params
    sdk.add_manifold(
        SANDBOX_ID,
        "mf_earth_2072",
        domain_id=mf.get("domain_id", "default"),
        label=mf.get("label", "2072 地球地表与近地空间"),
        topology_mode=mf.get("topology_mode", "physical"),
        dimensions=mf.get("dimensions", 3),
        bounded=mf.get("bounded", True),
        backdrop_spec=new_backdrop,
    )
    print("[DATA-3] Updated mf_earth_2072 backdrop_spec.params with full declarative frontend config")

    # 4. Verify view_scene works cleanly with 0 errors
    scene = sdk.view_scene(SANDBOX_ID, t=4.8)
    print(
        f"[VERIFY] view_scene(t=4.8) OK! nodes={len(scene.get('nodes', []))}, "
        f"observers={len(scene.get('observers', []))}, "
        f"events={len(scene.get('events', []))}"
    )
    print("  observers:", [o.get("entity_id") or o.get("id") for o in scene.get("observers", [])])


if __name__ == "__main__":
    main()
