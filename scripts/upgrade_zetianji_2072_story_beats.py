#!/usr/bin/env python3
"""Idempotent upgrade script for zetianji_2072:
Appends curated `story_beats` (6 narrative choreography chapters with crisp orbital
NaturalEarthII-friendly camera heights), orbital `initial_camera` / `initial_lat` /
`initial_lon` / `initial_height_m`, concise `tactical_zones` labels, `minimal_hud: true`,
and `dock_capabilities.optical_memory = false` to `mf_earth_2072.backdrop_spec.params`
via append-only SQLite `INSERT INTO facts`.

Never modifies `nirn_unified` or mutates existing rows.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path("world_sandbox.db")
SANDBOX_ID = "zetianji_2072"
RECORD_ID = "mf_earth_2072"
EXPECTED_NIRN_COUNT = 7970

INITIAL_LAT = 32.0
INITIAL_LON = 136.0
INITIAL_HEIGHT_M = 10500000
INITIAL_CAMERA = {
    "lat": INITIAL_LAT,
    "lon": INITIAL_LON,
    "height_m": INITIAL_HEIGHT_M,
}

DEFAULT_MAP_MODE = "2d"
DEFAULT_2D_VIEW = {
    "lat": 26.0,
    "lon": 162.0,
    "height_m": 19500000,
}

TILESETS_3D = [
    {
        "id": "nanjing_city_3d",
        "label": "南京全城 3D 建筑",
        "url": "/assets/zetianji_2072/nanjing_3dtiles/tileset.json",
        "bounds": [118.66, 31.92, 119.00, 32.14],
        "enabled": True,
    }
]

LOCAL_IMAGERY_OVERLAYS = [
    {
        "id": "nanjing_esri_sat_xyz",
        "type": "xyz_tiles",
        "label": "南京高精度卫星底图 (z13-16)",
        "url": "/assets/zetianji_2072/nanjing_sat_tiles/{z}/{x}/{y}.jpg",
        "bounds": [118.66, 31.92, 119.00, 32.14],
        "minimum_level": 13,
        "maximum_level": 16,
        "saturation": 0.72,
        "brightness": 0.88,
        "contrast": 1.12,
        "gamma": 0.98,
    }
]

LOCAL_TERRAIN_DEM = {
    "id": "nanjing_terrarium_dem",
    "url": "/assets/zetianji_2072/nanjing_3dtiles/nanjing_dem.png",
    "bounds": [118.66, 31.92, 119.00, 32.14],
    "encoding": "terrarium",
}

EXTRA_CAMERA_PRESETS = [
    {
        "id": "preset_nanjing_3d_skyline",
        "label": "南京全城 · 3D 实景",
        "label_en": "Nanjing 3D Skyline",
        "scale_frame_id": "sf_jiankang_city",
        "prefer_3d": True,
        "geo_camera": {
            "lat": 32.036,
            "lon": 118.778,
            "height_m": 1650,
            "heading_deg": 22,
            "pitch_deg": -24,
            "duration_s": 1.4,
            "prefer_3d": True,
        },
    },
    {
        "id": "preset_qilin_3d_tactical",
        "label": "麒麟镇 · 3D 低空",
        "label_en": "Qilin 3D Tactical",
        "scale_frame_id": "sf_jiankang_city",
        "prefer_3d": True,
        "geo_camera": {
            "lat": 32.012,
            "lon": 118.925,
            "height_m": 2800,
            "heading_deg": -15,
            "pitch_deg": -30,
            "duration_s": 1.4,
            "prefer_3d": True,
        },
    },
]

THEATERS = [
    {
        "id": "theater_east_china",
        "label": "华东 · 建康",
        "tone": "crimson",
        "match_bbox": [26, 36, 113, 124],
        "keywords": [
            "建康", "麒麟镇", "镇江", "江宁", "长江", "华东",
            "玄武", "紫金山", "九龙", "贫民窟", "填埋场", "氯气",
            "大胜关", "下燕路", "宝华山", "宝塔桥", "朱雀湖", "希尔顿",
        ],
        "match_keywords": [
            "建康", "麒麟镇", "镇江", "江宁", "长江", "华东",
            "玄武", "紫金山", "九龙", "贫民窟", "填埋场", "氯气",
            "大胜关", "下燕路", "宝华山", "宝塔桥", "朱雀湖", "希尔顿",
        ],
        "camera": {"lat": 32.06, "lon": 118.80, "height_m": 4800000},
        "detail_camera": {
            "lat": 32.036,
            "lon": 118.778,
            "height_m": 1650,
            "heading_deg": 22,
            "pitch_deg": -24,
            "prefer_3d": True,
        },
        "nanjing_3d_focus": {
            "lat": 32.036,
            "lon": 118.778,
            "height_m": 1650,
            "heading_deg": 22,
            "pitch_deg": -24,
            "prefer_3d": True,
        },
    },
    {
        "id": "theater_eurasia",
        "label": "燕京 · 欧亚",
        "tone": "bone",
        "match_bbox": [36, 75, 55, 135],
        "keywords": [
            "燕京", "金龙阁", "西伯利亚", "欧洲", "莫斯科", "中亚",
            "北方", "哈萨克", "欧亚", "京畿", "北京", "长白",
            "青藏", "核威慑", "核洗地", "粉红色地球",
        ],
        "match_keywords": [
            "燕京", "金龙阁", "西伯利亚", "欧洲", "莫斯科", "中亚",
            "北方", "哈萨克", "欧亚", "京畿", "北京", "长白",
            "青藏", "核威慑", "核洗地", "粉红色地球",
        ],
        "camera": {"lat": 46.0, "lon": 112.0, "height_m": 4800000},
    },
    {
        "id": "theater_west_pacific",
        "label": "西太 · 日菲",
        "tone": "slate",
        "match_bbox": [4, 42, 120, 158],
        "keywords": [
            "横滨", "东京", "冲绳", "琉球", "菲律宾", "吕宋", "马尼拉",
            "太平洋", "第38", "航母", "日菲", "日本", "美军基地", "西太",
            "航母战斗群", "东京湾", "关岛", "夏威夷",
            "浦沪", "飞抵", "急飞", "专机", "发运",
        ],
        "match_keywords": [
            "横滨", "东京", "冲绳", "琉球", "菲律宾", "吕宋", "马尼拉",
            "太平洋", "第38", "航母", "日菲", "日本", "美军基地", "西太",
            "航母战斗群", "东京湾", "关岛", "夏威夷",
            "浦沪", "飞抵", "急飞", "专机", "发运",
        ],
        "camera": {"lat": 25.0, "lon": 132.0, "height_m": 4800000},
    },
    {
        "id": "theater_north_america",
        "label": "北美 · 纽蒙洛",
        "tone": "ochre",
        "match_bbox": [20, 60, -135, -60],
        "keywords": [
            "纽约", "洛杉矶", "蒙大拿", "华盛顿", "五角大楼", "北美",
            "加州", "旧金山", "内华达", "美军", "莱昂纳德", "剑与血",
            "阿贝尔", "拉法利", "哈德逊", "阿尔伯斯汀", "马里兰", "TOY-BOX",
        ],
        "match_keywords": [
            "纽约", "洛杉矶", "蒙大拿", "华盛顿", "五角大楼", "北美",
            "加州", "旧金山", "内华达", "美军", "莱昂纳德", "剑与血",
            "阿贝尔", "拉法利", "哈德逊", "阿尔伯斯汀", "马里兰", "TOY-BOX",
        ],
        "camera": {"lat": 40.0, "lon": -96.0, "height_m": 5800000},
    },
]

ZONE_SHORT_LABELS = {
    "zone_hudson_12h_lockdown": "哈德逊河封锁圈",
    "zone_east_china_nics_blackout": "华东 NICS 断网区",
    "zone_jiankang_zhenjiang_15000km2": "建康联合搜索圈",
    "zone_qilin_chlorine_lockdown": "麒麟镇氯气封锁区",
    "zone_redemption_pink_earth_wave": "粉红色地球生态波",
}

ZONE_BRANCH_OVERRIDES = {
    "zone_jiankang_zhenjiang_15000km2": {"branch_id": "main"},
    "zone_qilin_chlorine_lockdown": {"branch_id": "main"},
    "zone_redemption_pink_earth_wave": {"branch_id": "redemption_apocalypse", "t_start": 2.8, "t_end": 10.5},
}

REDEMPTION_BRANCH_ID = "redemption_apocalypse"
REDEMPTION_BRANCH_FACT = {
    "branch_id": REDEMPTION_BRANCH_ID,
    "label": "救赎平行线",
    "parent_branch_id": "main",
    "fork_at_time": 2.5,
    "merge_target_branch_id": None,
    "merge_at_time": None,
    "merge_policy": None,
    "metadata": {
        "label_en": "Redemption Parallel",
        "fork_summary": "2072-12-24 平安夜，SEERS 落入麒麟镇垃圾场并与畸形少女开启 7 日粉红色地球终局分支。",
    },
}
APOC_EVENT_IDS = (
    "ev_apoc_underground",
    "ev_apoc_east_china_pacific",
    "ev_apoc_pink_earth",
)

TIMELINE_CLOCK_CONFIG = {
    "mode": "piecewise_datetime",
    "utc_offset_minutes": 480,
    "display_range": [0.0, 5.0],
    "default_t": 4.8,
    "anchors": [
        {"t": 0.0, "iso": "2072-12-22T00:00:00+08:00"},
        {"t": 10.0, "iso": "2073-01-01T00:00:00+08:00"},
    ],
    "phases": [
        {"id": "day_open", "label": "DAY OPEN", "label_en": "DAY OPEN", "t_start": 0.0, "t_end": 2.0, "focus_t": 1.0, "tone": "neutral"},
        {"id": "day_fall", "label": "DAY FALL", "label_en": "DAY FALL", "t_start": 2.0, "t_end": 3.0, "focus_t": 2.2, "tone": "amber"},
        {"id": "day_rest", "label": "DAY REST", "label_en": "DAY REST", "t_start": 3.0, "t_end": 4.0, "focus_t": 3.5, "tone": "amber"},
        {"id": "day_set", "label": "DAY SET", "label_en": "DAY SET", "t_start": 4.0, "t_end": 5.0, "focus_t": 4.8, "tone": "crimson"},
    ],
    "branch_labels": {
        "main": {"zh": "福音主线", "en": "Gospel Main", "tone": "neutral"},
        "redemption_apocalypse": {"zh": "救赎平行线", "en": "Redemption Parallel", "tone": "rose"},
    },
    "branch_overrides": {
        "redemption_apocalypse": {
            "display_range": [2.0, 10.0],
            "default_t": 8.5,
            "default_camera": {
                "lat": 30.0,
                "lon": 128.0,
                "height_m": 11800000,
                "heading_deg": 0,
                "pitch_deg": -88,
                "duration_s": 1.2,
            },
            "phases": [
                {"id": "redemption_symbiosis", "label": "平安夜·共生", "label_en": "Eve · Symbiosis", "t_start": 2.0, "t_end": 6.8, "focus_t": 2.8, "tone": "amber"},
                {"id": "redemption_wave", "label": "华东·太平洋", "label_en": "East China · Pacific", "t_start": 6.8, "t_end": 9.8, "focus_t": 8.5, "tone": "crimson"},
                {"id": "redemption_pink_earth", "label": "粉红色地球", "label_en": "Pink Earth", "t_start": 9.8, "t_end": 10.0, "focus_t": 10.0, "tone": "crimson"},
            ],
        }
    },
}

STORY_BEATS = [
    {
        "id": "beat_01_skynet_ny",
        "index": 1,
        "phase": "DAY OPEN",
        "t": 1.0,
        "title": "序幕 · 天网降临",
        "title_en": "Prologue · Skynet Zero-Point",
        "brief": (
            "2072年12月22日，纽约阿尔伯斯汀研究所爆发“天网事件”，SEERS劫持全美核威慑通道并引爆西伯利亚核威慑；"
            "伍德携储运囊借哈德逊河诱饵脱身，MARS越级调动国民警卫队封锁哈德逊河12小时。"
        ),
        "brief_en": (
            "Dec 22, 2072: The Skynet incident erupts at Alberstein NY Lab as SEERS hijacks US strategic deterrence; "
            "Wood escapes via a Hudson River decoy while MARS locks down the river for 12 hours."
        ),
        "geo_camera": {
            "lat": 40.7128,
            "lon": -74.006,
            "height_m": 6200000,
            "heading_deg": 0,
            "pitch_deg": -84,
            "duration_s": 1.4,
        },
        "focus_entities": [
            "loc_ny_alberstein",
            "loc_hudson_bay",
            "char_wood",
            "char_seers",
            "char_mars",
        ],
        "recommended_pov": "char_wood",
        "active_layers": ["landmarks", "trajectories", "security"],
    },
    {
        "id": "beat_02_east_china_blackout",
        "index": 2,
        "phase": "DAY FALL",
        "t": 2.2,
        "title": "华东断网 · 极光与危机初现",
        "title_en": "East China Blackout · Dawn of Crisis",
        "brief": (
            "伍德经浦沪入境并在无证钟点房连网，SEERS释放200余枚逻辑炸弹瘫痪华东NICS至少36小时；"
            "九龙率艾佐斯SRT急飞浦沪强装接入端，华东长三角陷入全面封锁与拉网排查。"
        ),
        "brief_en": (
            "Wood lands in Puhu and triggers 200+ SEERS logic bombs, knocking out East China NICS for 36 hours "
            "as Jiulong's Azoth SRT deploys across the Yangtze Delta."
        ),
        "geo_camera": {
            "lat": 31.65,
            "lon": 120.15,
            "height_m": 5200000,
            "heading_deg": 0,
            "pitch_deg": -82,
            "duration_s": 1.4,
        },
        "focus_entities": [
            "loc_puhu",
            "loc_jiankang",
            "char_wood",
            "char_jiulong",
            "char_wesker",
        ],
        "recommended_pov": "char_wesker",
        "active_layers": ["landmarks", "trajectories", "security", "hazard"],
    },
    {
        "id": "beat_03_jiankang_labyrinth",
        "index": 3,
        "phase": "DAY REST",
        "t": 3.5,
        "title": "建康迷局 · 伍德与九龙入局",
        "title_en": "Jiankang Labyrinth · Wood & Jiulong",
        "brief": (
            "NSA下达“见之即杀”密令，伍德逃离羔羊庇护所、辗转麒麟镇垃圾场确认SEERS去向后高烧藏身贫民窟；"
            "与此同时九龙在建康—镇江15,000 km²搜索圈内步步紧逼，长江过滤坝增至8层。"
        ),
        "brief_en": (
            "Under an NSA kill-on-sight order, feverish Wood flees Lamb Shelter to Qilin's slums after checking the landfill, "
            "while Jiulong tightens the 15,000 km² dragnet across Jiankang."
        ),
        "geo_camera": {
            "lat": 32.0603,
            "lon": 118.7969,
            "height_m": 4800000,
            "heading_deg": 0,
            "pitch_deg": -82,
            "duration_s": 1.4,
        },
        "focus_entities": [
            "loc_jiankang",
            "loc_lamb_shelter",
            "loc_qilin_landfill",
            "char_wood",
            "char_jiulong",
        ],
        "recommended_pov": "char_wood",
        "active_layers": ["landmarks", "trajectories", "hazard"],
    },
    {
        "id": "beat_04_day_set_qilin_chlorine",
        "index": 4,
        "phase": "DAY SET",
        "t": 4.8,
        "title": "DAY SET · 麒麟镇高压氯气封锁",
        "title_en": "DAY SET · Qilin Chlorine Lockdown",
        "brief": (
            "麒麟镇寻获空储运囊并揭穿通缉令被SEERS篡改的72小时盲区；查尼斯军警与“邮筒”以登革热名义封锁贫民窟并喷射高压氯气，"
            "高烧伍德受困，SRT在大胜关24号仓库集结迎来决战死线。"
        ),
        "brief_en": (
            "The empty capsule is found at Qilin Landfill, exposing SEERS's 72-hour warrant tamper; "
            "forces seal the slum with pressurized chlorine as SRT assembles at Warehouse 24."
        ),
        "geo_camera": {
            "lat": 32.0205,
            "lon": 118.9425,
            "height_m": 5000000,
            "heading_deg": 0,
            "pitch_deg": -82,
            "duration_s": 1.4,
        },
        "focus_entities": [
            "loc_qilin_slum",
            "loc_qilin_landfill",
            "loc_dashengguan_wh24",
            "char_jiulong",
            "char_wood",
        ],
        "recommended_pov": "char_jiulong",
        "active_layers": ["landmarks", "trajectories", "hazard"],
    },
    {
        "id": "beat_05_transpacific_standoff",
        "index": 5,
        "branch_id": "main",
        "phase": "DAY SET",
        "t": 4.6,
        "title": "跨太平洋暗战 · 洛杉矶与燕京金龙阁",
        "title_en": "Trans-Pacific Standoff · LA & Yanjing",
        "brief": (
            "蒙大拿峰会摊牌13家竞品MAD计划与偷运“暴君”真相，洛杉矶阿贝尔基地重装经横滨驰援华东；"
            "大洋两岸燕京金龙阁、华盛顿与洛杉矶在核威慑与生化失控的边缘展开终极博弈。"
        ),
        "brief_en": (
            "After the Montana summit reveals 13 rival MAD programs and smuggled bio-weapons, "
            "Abel Base ships heavy gear via Yokohama while Yanjing, Washington, and LA face off across the Pacific."
        ),
        "geo_camera": {
            "lat": 36.0,
            "lon": 165.0,
            "height_m": 12500000,
            "heading_deg": 0,
            "pitch_deg": -88,
            "duration_s": 1.4,
        },
        "focus_entities": [
            "loc_los_angeles",
            "loc_yanjing",
            "loc_montana_farm",
            "loc_yokohama_base",
            "char_leonard",
            "char_vj",
        ],
        "recommended_pov": "char_leonard",
        "active_layers": ["landmarks", "trajectories", "security", "hazard"],
    },
    {
        "id": "beat_06_redemption_pink_earth",
        "index": 6,
        "branch_id": "redemption_apocalypse",
        "phase": "华东·太平洋",
        "t": 8.5,
        "title": "救赎线 · 粉红色地球生态波",
        "title_en": "Redemption · Pink Earth Ecological Wave",
        "brief": (
            "救赎支线全面展开：SEERS与畸形少女完成地下生态演化后自建康向外席卷华东、长江与西太平洋，"
            "粉红色生态波改写大气与海洋，直至2073年元旦重塑整颗“粉红色地球”。"
        ),
        "brief_en": (
            "In the Redemption branch, SEERS and the Gaia Girl surge out of Jiankang across East Asia and the Pacific, "
            "rewriting biosphere and ocean on the path to the 2073 Pink Earth."
        ),
        "geo_camera": {
            "lat": 30.0,
            "lon": 128.0,
            "height_m": 11800000,
            "heading_deg": 0,
            "pitch_deg": -88,
            "duration_s": 1.4,
        },
        "focus_entities": [
            "loc_jiankang",
            "loc_western_pacific",
            "loc_tibetan_plateau",
            "char_seers",
            "char_gaia_girl",
        ],
        "recommended_pov": "char_seers",
        "active_layers": ["landmarks", "trajectories", "ecology"],
    },
]


def main() -> None:
    if not DB_PATH.exists():
        raise FileNotFoundError(f"Database not found: {DB_PATH.resolve()}")

    conn = sqlite3.connect(str(DB_PATH))
    try:
        cur = conn.cursor()

        nirn_before = cur.execute(
            "SELECT COUNT(*) FROM facts WHERE sandbox_id = 'nirn_unified'"
        ).fetchone()[0]
        if nirn_before != EXPECTED_NIRN_COUNT:
            raise RuntimeError(
                f"Expected nirn_unified count={EXPECTED_NIRN_COUNT}, got {nirn_before}"
            )

        # Verify all referenced focus_entities and recommended_pov exist in zetianji_2072
        active_entities: set[str] = set()
        for rid, tomb in cur.execute(
            "SELECT record_id, tombstone FROM facts "
            "WHERE sandbox_id = ? AND kind = 'entities' ORDER BY tx_seq ASC",
            (SANDBOX_ID,),
        ):
            if tomb == 0:
                active_entities.add(rid)
            else:
                active_entities.discard(rid)

        for beat in STORY_BEATS:
            for eid in beat["focus_entities"]:
                if eid not in active_entities:
                    raise ValueError(f"Missing focus entity in DB: {eid}")
            pov = beat.get("recommended_pov")
            if pov and pov not in active_entities:
                raise ValueError(f"Missing recommended_pov entity in DB: {pov}")

        row = cur.execute(
            """
            SELECT tx_seq, kind, record_id, branch_id, revision_id, plane_id,
                   valid_from, valid_to, plugin_id, plugin_semver, schema_version,
                   tombstone, fact_json
            FROM facts
            WHERE sandbox_id = ? AND kind = 'manifolds' AND record_id = ?
            ORDER BY tx_seq DESC
            LIMIT 1
            """,
            (SANDBOX_ID, RECORD_ID),
        ).fetchone()
        if not row:
            raise RuntimeError(f"{RECORD_ID} not found in {SANDBOX_ID}")

        (
            prev_tx,
            kind,
            record_id,
            branch_id,
            revision_id,
            plane_id,
            valid_from,
            valid_to,
            plugin_id,
            plugin_semver,
            schema_version,
            tombstone,
            fact_json,
        ) = row

        mf = json.loads(fact_json)
        backdrop_spec = dict(mf.get("backdrop_spec") or {})
        params = dict(backdrop_spec.get("params") or {})
        dock_caps = dict(params.get("dock_capabilities") or {})

        # Shorten verbose tactical_zones labels & apply parallel-branch scoping
        zones = []
        for z in params.get("tactical_zones") or []:
            z_copy = dict(z)
            zid = z_copy.get("id")
            if zid in ZONE_SHORT_LABELS:
                z_copy["label"] = ZONE_SHORT_LABELS[zid]
            if zid in ZONE_BRANCH_OVERRIDES:
                z_copy.update(ZONE_BRANCH_OVERRIDES[zid])
            zones.append(z_copy)

        # Dual-branch timeline clock: clean 5-day Gospel main + Redemption parallel branch
        timeline_clock = TIMELINE_CLOCK_CONFIG

        # Merge EXTRA_CAMERA_PRESETS idempotently while preserving existing presets
        extra_ids = {cp["id"] for cp in EXTRA_CAMERA_PRESETS}
        merged_camera_presets = [
            cp for cp in (params.get("camera_presets") or [])
            if cp.get("id") not in extra_ids
        ] + EXTRA_CAMERA_PRESETS

        already_up_to_date = (
            params.get("minimal_hud") is True
            and dock_caps.get("optical_memory") is False
            and params.get("initial_lat") == INITIAL_LAT
            and params.get("initial_lon") == INITIAL_LON
            and params.get("initial_height_m") == INITIAL_HEIGHT_M
            and params.get("initial_camera") == INITIAL_CAMERA
            and params.get("tactical_zones") == zones
            and params.get("story_beats") == STORY_BEATS
            and params.get("default_map_mode") == DEFAULT_MAP_MODE
            and params.get("default_2d_view") == DEFAULT_2D_VIEW
            and params.get("theaters") == THEATERS
            and params.get("timeline_clock") == timeline_clock
            and params.get("tilesets_3d") == TILESETS_3D
            and params.get("local_imagery_overlays") == LOCAL_IMAGERY_OVERLAYS
            and params.get("local_terrain_dem") == LOCAL_TERRAIN_DEM
            and params.get("camera_presets") == merged_camera_presets
        )

        if already_up_to_date:
            print(
                f"[SKIP] {RECORD_ID} (tx_seq={prev_tx}) already has updated orbital camera, "
                f"concise zone labels, 6 story_beats, minimal_hud=True, and optical_memory=False."
            )
        else:
            dock_caps["optical_memory"] = False
            params["dock_capabilities"] = dock_caps
            params["minimal_hud"] = True
            params["initial_lat"] = INITIAL_LAT
            params["initial_lon"] = INITIAL_LON
            params["initial_height_m"] = INITIAL_HEIGHT_M
            params["initial_camera"] = INITIAL_CAMERA
            params["tactical_zones"] = zones
            params["story_beats"] = STORY_BEATS
            params["default_map_mode"] = DEFAULT_MAP_MODE
            params["default_2d_view"] = DEFAULT_2D_VIEW
            params["theaters"] = THEATERS
            params["timeline_clock"] = timeline_clock
            params["tilesets_3d"] = TILESETS_3D
            params["local_imagery_overlays"] = LOCAL_IMAGERY_OVERLAYS
            params["local_terrain_dem"] = LOCAL_TERRAIN_DEM
            params["camera_presets"] = merged_camera_presets
            backdrop_spec["params"] = params
            mf["backdrop_spec"] = backdrop_spec

            now_iso = datetime.now(timezone.utc).isoformat()
            cur.execute(
                """
                INSERT INTO facts (
                    sandbox_id, kind, record_id, branch_id, revision_id, plane_id,
                    valid_from, valid_to, plugin_id, plugin_semver, schema_version,
                    tombstone, created_at, fact_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    SANDBOX_ID,
                    kind,
                    record_id,
                    branch_id,
                    revision_id,
                    plane_id,
                    valid_from,
                    valid_to,
                    plugin_id,
                    plugin_semver,
                    schema_version,
                    0,
                    now_iso,
                    json.dumps(mf, ensure_ascii=False),
                ),
            )
            conn.commit()
            new_tx = cur.lastrowid
            print(
                f"[OK] Appended {RECORD_ID} fact (tx_seq={new_tx}) with orbital initial_camera "
                f"({INITIAL_LAT}, {INITIAL_LON}, {INITIAL_HEIGHT_M}m), concise zone labels, "
                f"and {len(STORY_BEATS)} story_beats."
            )

        # Update redemption_apocalypse branch metadata (fork_at_time = 2.5, label = 救赎平行线)
        now_iso = datetime.now(timezone.utc).isoformat()
        b_row = cur.execute(
            """
            SELECT revision_id, plane_id, valid_from, valid_to, plugin_id, plugin_semver, schema_version, fact_json
            FROM facts
            WHERE sandbox_id = ? AND kind = 'branches' AND record_id = ?
            ORDER BY tx_seq DESC LIMIT 1
            """,
            (SANDBOX_ID, REDEMPTION_BRANCH_ID),
        ).fetchone()
        if b_row:
            b_rev, b_plane, b_vf, b_vt, b_pid, b_pver, b_sver, b_json = b_row
            if json.loads(b_json) != REDEMPTION_BRANCH_FACT:
                cur.execute(
                    """
                    INSERT INTO facts (
                        sandbox_id, kind, record_id, branch_id, revision_id, plane_id,
                        valid_from, valid_to, plugin_id, plugin_semver, schema_version,
                        tombstone, created_at, fact_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        SANDBOX_ID, "branches", REDEMPTION_BRANCH_ID, REDEMPTION_BRANCH_ID,
                        b_rev, b_plane, b_vf, b_vt, b_pid, b_pver, b_sver,
                        0, now_iso, json.dumps(REDEMPTION_BRANCH_FACT, ensure_ascii=False),
                    ),
                )
                print(f"[OK] Updated branch {REDEMPTION_BRANCH_ID} (fork_at_time=2.5, label=救赎平行线)")

        # Move ev_apoc_* events off main onto redemption_apocalypse (idempotent append-only)
        moved_events = 0
        for ev_id in APOC_EVENT_IDS:
            main_row = cur.execute(
                """
                SELECT revision_id, plane_id, valid_from, valid_to, plugin_id, plugin_semver, schema_version, tombstone, fact_json
                FROM facts
                WHERE sandbox_id = ? AND kind = 'events' AND record_id = ? AND branch_id = 'main'
                ORDER BY tx_seq DESC LIMIT 1
                """,
                (SANDBOX_ID, ev_id),
            ).fetchone()
            red_row = cur.execute(
                """
                SELECT tombstone, fact_json
                FROM facts
                WHERE sandbox_id = ? AND kind = 'events' AND record_id = ? AND branch_id = ?
                ORDER BY tx_seq DESC LIMIT 1
                """,
                (SANDBOX_ID, ev_id, REDEMPTION_BRANCH_ID),
            ).fetchone()
            if main_row and main_row[7] == 0:
                e_rev, e_plane, e_vf, e_vt, e_pid, e_pver, e_sver, _tomb, e_json = main_row
                ev_data = json.loads(e_json)
                # 1) Tombstone on main
                cur.execute(
                    """
                    INSERT INTO facts (
                        sandbox_id, kind, record_id, branch_id, revision_id, plane_id,
                        valid_from, valid_to, plugin_id, plugin_semver, schema_version,
                        tombstone, created_at, fact_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        SANDBOX_ID, "events", ev_id, "main",
                        e_rev, e_plane, e_vf, e_vt, e_pid, e_pver, e_sver,
                        1, now_iso, e_json,
                    ),
                )
                # 2) Active copy on redemption_apocalypse
                if not red_row or red_row[0] != 0:
                    ev_red = dict(ev_data)
                    ev_red["branch_id"] = REDEMPTION_BRANCH_ID
                    cur.execute(
                        """
                        INSERT INTO facts (
                            sandbox_id, kind, record_id, branch_id, revision_id, plane_id,
                            valid_from, valid_to, plugin_id, plugin_semver, schema_version,
                            tombstone, created_at, fact_json
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            SANDBOX_ID, "events", ev_id, REDEMPTION_BRANCH_ID,
                            e_rev, e_plane, e_vf, e_vt, e_pid, e_pver, e_sver,
                            0, now_iso, json.dumps(ev_red, ensure_ascii=False),
                        ),
                    )
                moved_events += 1
        if moved_events:
            conn.commit()
            print(f"[OK] Moved {moved_events} apocalypse events from main -> {REDEMPTION_BRANCH_ID}")
        else:
            conn.commit()

        nirn_after = cur.execute(
            "SELECT COUNT(*) FROM facts WHERE sandbox_id = 'nirn_unified'"
        ).fetchone()[0]
        assert nirn_after == EXPECTED_NIRN_COUNT, (
            f"nirn_unified count changed! {nirn_before} -> {nirn_after}"
        )
        print(f"[VERIFY] nirn_unified facts count = {nirn_after} (unchanged)")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
