#!/usr/bin/env python3
"""
Verbatim-Grounded Seamless 3D Scene Stage Builder for `zetianji_2072` (Zone B).

8 flagship scenes strictly grounded in the uploaded chapter texts (`泽天记_分章.7z`),
with generic procedural 3D `shape` hints and exact chapter+line `source_ref` citations:
  Main (Gospel):
    1. scene_qilin_slum_lockdown         (DAY SET L1288–1412)
    2. scene_wh24_assembly               (DAY SET L1824–2040)
    3. scene_qilin_landfill_escape       (DAY SET L1184–1288 & DAY FALL L1476)
    4. scene_zhuque_lake_heli_jump       (DAY SET L1772–1864)
    5. scene_xiayan_red30_rip_intel      (DAY SET L308–624)
    6. scene_hilton_top_floor_parley     (DAY REST L2268–2568)
  Redemption Parallel (redemption_apocalypse):
    7. scene_qilin_landfill_redemption       (引子与新年：救赎 L310–694)
    8. scene_zhuque_christmas_eve_redemption (引子与新年：救赎 L242–314)
"""
from __future__ import annotations

import argparse
import json
from typing import Any

from world_sandbox.api.sdk import WorldSandboxSDK

SANDBOX_ID = "zetianji_2072"

SCENES_JSON = r"""[
  {
    "scene_id": "scene_qilin_slum_lockdown",
    "branch_id": "main",
    "label": "麒麟镇省际高速 · 激光封锁与氯气驱散",
    "label_en": "Qilin Highway · Laser Cordon & Chlorine Dispersal",
    "tone": "crimson",
    "source_ref": "新年：福音——DAY SET · L1288–1412",
    "event_ids": [
      "ev_slum_chlorine_lockdown"
    ],
    "location_id": "loc_qilin_slum",
    "t_start": 4.9,
    "t_end": 5.3,
    "anchor_geo": {
      "lat": 32.0368,
      "lon": 118.9285,
      "elevation_m": 42.0,
      "heading_deg": 8.0
    },
    "lod_radius_m": 950.0,
    "beacon_height_m": 28.0,
    "bounds_m": {
      "width": 100.0,
      "depth": 80.0,
      "height": 14.0
    },
    "camera_preset": {
      "lat": 32.0358,
      "lon": 118.9281,
      "height_m": 150.0,
      "heading_deg": 18.0,
      "pitch_deg": -34.0,
      "duration_s": 1.25,
      "prefer_3d": true
    },
    "structures": [
      {
        "id": "hw_roadbed",
        "label": "省际高速封锁段",
        "kind": "pad",
        "floor": 1,
        "enu": [
          0,
          16,
          0
        ],
        "size": [
          94,
          16,
          0.5
        ],
        "color": "#2E343D",
        "edge_color": "#8E9BA8",
        "alpha": 0.86
      },
      {
        "id": "hw_industrial_edge",
        "label": "对面工业区边界",
        "kind": "pad",
        "floor": 1,
        "enu": [
          0,
          32,
          0
        ],
        "size": [
          72,
          12,
          0.6
        ],
        "color": "#39404A",
        "edge_color": "#7F8E9F",
        "alpha": 0.7
      },
      {
        "id": "hw_laser_cordon",
        "label": "激光警戒线",
        "kind": "perimeter",
        "floor": 1,
        "enu": [
          0,
          4.5,
          0.4
        ],
        "size": [
          90,
          0.6,
          2.2
        ],
        "color": "#D94A38",
        "edge_color": "#FF7A68",
        "alpha": 0.55
      },
      {
        "id": "slum_asphalt_road",
        "label": "通往垃圾场沥青路",
        "kind": "pad",
        "floor": 1,
        "enu": [
          14,
          -15,
          0
        ],
        "size": [
          10,
          36,
          0.35
        ],
        "color": "#343942",
        "edge_color": "#788492",
        "alpha": 0.82
      },
      {
        "id": "slum_shacks_w",
        "label": "麒麟镇贫民窟棚户区",
        "kind": "floor_slab",
        "floor": 1,
        "enu": [
          -20,
          -15,
          0
        ],
        "size": [
          26,
          18,
          4.2
        ],
        "color": "#434954",
        "edge_color": "#94A0AE",
        "alpha": 0.8
      },
      {
        "id": "slum_supermarket",
        "label": "对面居民区小超市",
        "kind": "floor_slab",
        "floor": 1,
        "enu": [
          -24,
          -31,
          0
        ],
        "size": [
          12,
          9,
          3.6
        ],
        "color": "#4E5866",
        "edge_color": "#D8B36A",
        "alpha": 0.82
      }
    ],
    "props": [
      {
        "id": "prop_mil_truck_1",
        "label": "查尼斯军车 #1",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          -28,
          17,
          0.5
        ],
        "size": [
          7.5,
          2.8,
          3.0
        ],
        "color": "#58684B"
      },
      {
        "id": "prop_mil_truck_2",
        "label": "查尼斯军车 #2",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          0,
          18,
          0.5
        ],
        "size": [
          7.5,
          2.8,
          3.0
        ],
        "color": "#58684B"
      },
      {
        "id": "prop_mil_truck_3",
        "label": "查尼斯军车 #3",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          28,
          17,
          0.5
        ],
        "size": [
          7.5,
          2.8,
          3.0
        ],
        "color": "#58684B"
      },
      {
        "id": "prop_crowd_front",
        "label": "贫民窟聚集人群",
        "kind": "cover",
        "floor": 1,
        "enu": [
          0,
          -3.5,
          0.2
        ],
        "size": [
          24,
          5.5,
          1.7
        ],
        "color": "#737D8A"
      }
    ],
    "fields": [
      {
        "id": "field_cordon_zone",
        "label": "登革热隔离封锁区",
        "kind": "cordon_ring",
        "enu": [
          0,
          -10,
          0.3
        ],
        "radius_m": 34,
        "height_m": 2.6,
        "color": "#C95B49",
        "alpha": 0.14
      },
      {
        "id": "field_chlorine_cloud",
        "label": "稀释氯气驱散云",
        "kind": "gas_plume",
        "enu": [
          0,
          -4.5,
          0.6
        ],
        "radius_m": 20,
        "height_m": 6.5,
        "color": "#94B056",
        "alpha": 0.3
      }
    ],
    "beats": [
      {
        "beat_id": "slum_b1",
        "t": 4.92,
        "time_label": "12/26 17:40 · DAY SET L1288–1320",
        "title": "省际高速激光警戒线与邮筒巡逻",
        "title_en": "Highway Laser Cordon & Postman AS Patrol",
        "summary": "伍德沿沥青马路走向灯火通明的省际高速：路面停满军车与防化服军人，刺眼的激光警戒线封死贫民窟，“邮筒”轻型 AS 沿线巡逻并循环播报登革热检疫与“违者格杀勿论”。",
        "summary_en": "Wood walks up the asphalt road to the lit provincial highway lined with military trucks, NBC troops, a blinding laser cordon, and patrolling Postman AS mechs broadcasting dengue quarantine warnings.",
        "active_fields": [
          "field_cordon_zone"
        ],
        "actors": [
          {
            "entity_id": "char_wood",
            "label": "伍德 (人群中)",
            "role": "target",
            "enu": [
              10,
              -7.5,
              0.2
            ],
            "heading_deg": 350,
            "color": "#E2B15B"
          },
          {
            "entity_id": "eq_postman_as",
            "label": "邮筒 AS #1",
            "role": "mech",
            "shape": "mech",
            "enu": [
              -15,
              8.5,
              0.5
            ],
            "heading_deg": 180,
            "color": "#C94A38"
          },
          {
            "entity_id": "eq_postman_as_2",
            "label": "邮筒 AS #2",
            "role": "mech",
            "shape": "mech",
            "enu": [
              15,
              8.5,
              0.5
            ],
            "heading_deg": 185,
            "color": "#C94A38"
          },
          {
            "entity_id": "f_chines_nbc_line",
            "label": "防化服军人线",
            "role": "guard",
            "enu": [
              0,
              11.5,
              0.5
            ],
            "heading_deg": 180,
            "color": "#7E9468"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -15,
              8.5,
              2.8
            ],
            "to_enu": [
              -6,
              -3.5,
              1.5
            ],
            "kind": "sightline",
            "color": "#D17D70",
            "label": "传感器扫视"
          },
          {
            "from_enu": [
              15,
              8.5,
              2.8
            ],
            "to_enu": [
              10,
              -7.5,
              1.5
            ],
            "kind": "sightline",
            "color": "#D17D70",
            "label": "枪口指向贫民窟"
          }
        ]
      },
      {
        "beat_id": "slum_b2",
        "t": 5.05,
        "time_label": "12/26 17:52 · DAY SET L1324–1348",
        "title": "差别放行与汉族越线者遭点射",
        "title_en": "Selective Passage & Precision Burst on Crossers",
        "summary": "外籍人群跨过激光警戒线走向公路对面工业区，邮筒与军人仅好言相劝不敢阻拦；十余名汉族平民随后效仿越线，瞬间遭两台邮筒精确点射全部倒在警戒线外。",
        "summary_en": "Foreigners cross the laser cordon unopposed toward the industrial zone; a dozen Han civilians follow and are instantly cut down by the Postmen's precision burst fire.",
        "active_fields": [
          "field_cordon_zone"
        ],
        "actors": [
          {
            "entity_id": "char_wood",
            "label": "伍德 (目睹后退)",
            "role": "target",
            "enu": [
              9,
              -9.0,
              0.2
            ],
            "heading_deg": 355,
            "color": "#E2B15B"
          },
          {
            "entity_id": "eq_postman_as",
            "label": "邮筒 AS #1 (开火)",
            "role": "mech",
            "shape": "mech",
            "enu": [
              -14,
              8.5,
              0.5
            ],
            "heading_deg": 165,
            "color": "#C94A38"
          },
          {
            "entity_id": "eq_postman_as_2",
            "label": "邮筒 AS #2 (开火)",
            "role": "mech",
            "shape": "mech",
            "enu": [
              14,
              8.5,
              0.5
            ],
            "heading_deg": 195,
            "color": "#C94A38"
          },
          {
            "entity_id": "f_chines_nbc_line",
            "label": "防化服士兵 (列队)",
            "role": "guard",
            "enu": [
              0,
              11.5,
              0.5
            ],
            "heading_deg": 180,
            "color": "#7E9468"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -26,
              1.5,
              1.2
            ],
            "to_enu": [
              -26,
              30,
              1.2
            ],
            "kind": "movement",
            "color": "#7CB7D9",
            "label": "外籍人群越线"
          },
          {
            "from_enu": [
              -14,
              8.5,
              2.4
            ],
            "to_enu": [
              -5,
              3.8,
              1.0
            ],
            "kind": "trajectory",
            "color": "#E05A47",
            "label": "邮筒精确点射"
          },
          {
            "from_enu": [
              14,
              8.5,
              2.4
            ],
            "to_enu": [
              6,
              3.8,
              1.0
            ],
            "kind": "trajectory",
            "color": "#E05A47",
            "label": "越线平民倒地"
          }
        ]
      },
      {
        "beat_id": "slum_b3",
        "t": 5.2,
        "time_label": "12/26 18:05 · DAY SET L1356–1408",
        "title": "手持高压氯气驱散与伍德脱逃",
        "title_en": "Handheld Pressurized Chlorine & Wood's Escape",
        "summary": "防化服士兵举起形似火焰喷射器的手持高压氯气喷射器朝人群喷射稀释氯气驱赶；伍德掉头狂奔至安全湿地面喘息，随后藏好钞票跑去对面居民区小超市买面包与可乐。",
        "summary_en": "NBC troops raise handheld pressurized chlorine sprayers to drive the crowd back; Wood sprints to safe wet ground and heads to the residential supermarket opposite the slum.",
        "active_fields": [
          "field_cordon_zone",
          "field_chlorine_cloud"
        ],
        "actors": [
          {
            "entity_id": "char_wood",
            "label": "伍德 (奔向小超市)",
            "role": "target",
            "enu": [
              -18,
              -26,
              0.2
            ],
            "heading_deg": 230,
            "color": "#E2B15B"
          },
          {
            "entity_id": "eq_postman_as",
            "label": "邮筒 AS #1 (警戒)",
            "role": "mech",
            "shape": "mech",
            "enu": [
              -15,
              8.5,
              0.5
            ],
            "heading_deg": 180,
            "color": "#C94A38"
          },
          {
            "entity_id": "f_chines_nbc_line",
            "label": "防化服士兵 (氯气喷射)",
            "role": "guard",
            "enu": [
              0,
              10.5,
              0.5
            ],
            "heading_deg": 180,
            "color": "#94B056"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              0,
              10.5,
              1.8
            ],
            "to_enu": [
              0,
              -4.5,
              2.0
            ],
            "kind": "trajectory",
            "color": "#9BB65D",
            "label": "高压氯气喷射"
          },
          {
            "from_enu": [
              9,
              -9.0,
              1.2
            ],
            "to_enu": [
              -18,
              -26,
              1.2
            ],
            "kind": "movement",
            "color": "#E2B15B",
            "label": "伍德狂奔脱逃"
          }
        ]
      }
    ]
  },
  {
    "scene_id": "scene_wh24_assembly",
    "branch_id": "main",
    "label": "大胜关 24 号地点 · 4 号仓集结",
    "label_en": "Site #24 Dashengguan · Bay #4 SRT Assembly",
    "tone": "neutral",
    "source_ref": "新年：福音——DAY SET · L1824–2040",
    "event_ids": [
      "ev_wh24_assembly"
    ],
    "location_id": "loc_dashengguan_wh24",
    "t_start": 5.3,
    "t_end": 5.7,
    "anchor_geo": {
      "lat": 31.9592,
      "lon": 118.6365,
      "elevation_m": 42.0,
      "heading_deg": -12.0
    },
    "lod_radius_m": 950.0,
    "beacon_height_m": 24.0,
    "bounds_m": {
      "width": 70.0,
      "depth": 56.0,
      "height": 11.0
    },
    "camera_preset": {
      "lat": 31.9583,
      "lon": 118.636,
      "height_m": 122.0,
      "heading_deg": 24.0,
      "pitch_deg": -36.0,
      "duration_s": 1.25,
      "prefer_3d": true
    },
    "structures": [
      {
        "id": "wh24_bay4_floor",
        "label": "4 号仓主厅",
        "kind": "floor_slab",
        "floor": 1,
        "enu": [
          0,
          0,
          0
        ],
        "size": [
          52,
          30,
          0.7
        ],
        "color": "#343B46",
        "edge_color": "#8FB8D8",
        "alpha": 0.85
      },
      {
        "id": "wh24_wall_n",
        "label": "北侧钢构墙",
        "kind": "wall",
        "floor": 1,
        "enu": [
          0,
          15,
          0.7
        ],
        "size": [
          52,
          0.8,
          7.2
        ],
        "color": "#2A303A",
        "edge_color": "#7F8E9F",
        "alpha": 0.74
      },
      {
        "id": "wh24_wall_w",
        "label": "西侧隔墙 (近妇幼医院)",
        "kind": "wall",
        "floor": 1,
        "enu": [
          -26,
          0,
          0.7
        ],
        "size": [
          0.8,
          30,
          7.2
        ],
        "color": "#2A303A",
        "edge_color": "#7F8E9F",
        "alpha": 0.68
      },
      {
        "id": "wh24_yard_s",
        "label": "仓外装卸空地",
        "kind": "pad",
        "floor": 1,
        "enu": [
          0,
          -20,
          0
        ],
        "size": [
          44,
          8,
          0.4
        ],
        "color": "#3D4450",
        "edge_color": "#7A8798",
        "alpha": 0.65
      }
    ],
    "props": [
      {
        "id": "prop_jobe_epr_truck",
        "label": "乔比 EPR 量子通讯专车",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          -16,
          9.0,
          0.7
        ],
        "size": [
          9.2,
          3.2,
          3.4
        ],
        "color": "#45749C"
      },
      {
        "id": "prop_gear_truck",
        "label": "新运装备卡车 (树皮装/间谍蛛)",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          16,
          9.0,
          0.7
        ],
        "size": [
          9.2,
          3.2,
          3.4
        ],
        "color": "#A67C46"
      },
      {
        "id": "prop_jiulong_car",
        "label": "九龙民用轿车",
        "kind": "vehicle",
        "shape": "car",
        "floor": 1,
        "enu": [
          16,
          -19.5,
          0.4
        ],
        "size": [
          4.6,
          2.0,
          1.5
        ],
        "color": "#556272"
      },
      {
        "id": "prop_vrd_brief_table",
        "label": "威斯克简报台",
        "kind": "terminal",
        "floor": 1,
        "enu": [
          0,
          -3.5,
          0.7
        ],
        "size": [
          4.0,
          1.8,
          1.2
        ],
        "color": "#5C7694"
      }
    ],
    "fields": [
      {
        "id": "field_epr_quantum",
        "label": "EPR 量子屏蔽区",
        "kind": "cordon_ring",
        "enu": [
          -15,
          2.0,
          0.8
        ],
        "radius_m": 13.0,
        "height_m": 2.8,
        "color": "#6BA3CC",
        "alpha": 0.18
      }
    ],
    "beats": [
      {
        "beat_id": "wh24_b1",
        "t": 5.35,
        "time_label": "12/26 18:50 · DAY SET L1868–1904",
        "title": "18:50 准时抵仓与两辆大卡车清点",
        "title_en": "18:50 Arrival & Two-Truck Gear Inspection",
        "summary": "九龙与霍夫曼在跳机夺车后于 18:50 准时抵达 4 号仓；威斯克与乔比已在两辆大卡车旁等候（利普未参与此次聚会），九龙清点 25 套奇美拉树皮装、50 个间谍蛛与抗感染纳米药剂。",
        "summary_en": "Jiulong and Hoffman arrive on time at 18:50; Wesker and Jobe wait beside the two big trucks (Lip is absent) as Jiulong inspects 25 Bark Suits, 50 spy spiders, and Chimera anti-infection nanomedicine.",
        "active_fields": [
          "field_epr_quantum"
        ],
        "actors": [
          {
            "entity_id": "char_wesker",
            "label": "威斯克 (指挥官)",
            "role": "commander",
            "enu": [
              0,
              3.5,
              0.7
            ],
            "heading_deg": 170,
            "color": "#D4A15F"
          },
          {
            "entity_id": "char_jobe",
            "label": "乔比 (EPR 专车旁)",
            "role": "tech",
            "enu": [
              -16,
              -4.5,
              0.7
            ],
            "heading_deg": 110,
            "color": "#6BA3CC"
          },
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (清点装备)",
            "role": "lead",
            "enu": [
              15,
              1.5,
              0.7
            ],
            "heading_deg": 350,
            "color": "#C96A55"
          },
          {
            "entity_id": "char_hoffman",
            "label": "霍夫曼 (惊魂未定)",
            "role": "tech",
            "enu": [
              10,
              -8.0,
              0.7
            ],
            "heading_deg": 330,
            "color": "#7EB69C"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              16,
              -17.5,
              1.4
            ],
            "to_enu": [
              15,
              1.5,
              1.4
            ],
            "kind": "movement",
            "color": "#C96A55",
            "label": "18:50 准时入仓"
          }
        ]
      },
      {
        "beat_id": "wh24_b2",
        "t": 5.48,
        "time_label": "12/26 19:00 · DAY SET L1924–1996",
        "title": "SRT 四队 20 人到齐与老鼠感染简报",
        "title_en": "All 20 SRT Present & Infected-Rat Briefing",
        "summary": "ALPHA/BRAVO/CHARLIE/DELTA 四支小队 20 人全部安然到齐；威斯克通报下午捕获的被 SEERS 细胞寄生并自毁的老鼠，宣布首要任务为采样拖延，并定下 27 日 18:30 等离子迫击炮/重装撤退死线。",
        "summary_en": "All 20 SRT operatives assemble intact; Wesker briefs on the SEERS-infected rat, stresses sampling/delay as the goal, and sets the Dec 27 18:30 plasma-mortar / heavy-gear withdrawal deadline.",
        "active_fields": [
          "field_epr_quantum"
        ],
        "actors": [
          {
            "entity_id": "char_wesker",
            "label": "威斯克 (简报中)",
            "role": "commander",
            "enu": [
              0,
              3.5,
              0.7
            ],
            "heading_deg": 180,
            "color": "#D4A15F"
          },
          {
            "entity_id": "char_jiulong",
            "label": "九龙 · ALPHA 队",
            "role": "lead",
            "enu": [
              -12.5,
              -9.5,
              0.7
            ],
            "heading_deg": 40,
            "color": "#C96A55"
          },
          {
            "entity_id": "char_kalinin",
            "label": "卡列宁 · BRAVO 队",
            "role": "lead",
            "enu": [
              -4.0,
              -11.0,
              0.7
            ],
            "heading_deg": 15,
            "color": "#8FA8C8"
          },
          {
            "entity_id": "char_kramadi",
            "label": "克拉玛迪 · CHARLIE 队",
            "role": "lead",
            "enu": [
              4.5,
              -11.0,
              0.7
            ],
            "heading_deg": 345,
            "color": "#B88A9E"
          },
          {
            "entity_id": "char_brian",
            "label": "布莱恩 · DELTA 队",
            "role": "lead",
            "enu": [
              13.0,
              -9.5,
              0.7
            ],
            "heading_deg": 320,
            "color": "#8EB897"
          },
          {
            "entity_id": "char_jobe",
            "label": "乔比 (EPR 发报)",
            "role": "tech",
            "enu": [
              -18,
              -3.5,
              0.7
            ],
            "heading_deg": 90,
            "color": "#6BA3CC"
          },
          {
            "entity_id": "char_hoffman",
            "label": "霍夫曼 (生化分析)",
            "role": "tech",
            "enu": [
              -9.5,
              3.0,
              0.7
            ],
            "heading_deg": 120,
            "color": "#7EB69C"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -9.5,
              3.0,
              1.6
            ],
            "to_enu": [
              -16,
              9.0,
              2.2
            ],
            "kind": "comms",
            "color": "#6BA3CC",
            "label": "EPR 传回美国"
          },
          {
            "from_enu": [
              0,
              3.5,
              1.8
            ],
            "to_enu": [
              0,
              -10.0,
              1.6
            ],
            "kind": "sightline",
            "color": "#D4A15F",
            "label": "27日 18:30 撤退死线"
          }
        ]
      },
      {
        "beat_id": "wh24_b3",
        "t": 5.62,
        "time_label": "12/26 19:15 · DAY SET L2000–2040",
        "title": "分发一次性暗码本与伍德真容曝光",
        "title_en": "One-Time Codebooks & True Wood Photo on VRD",
        "summary": "威斯克将乔比与霍夫曼编为搭档、向四位队长发放部署芯片与一次性暗码本（规避无线电监听），最后在全员 VRD 界面投出美方刚查明的未被 SEERS 篡改前的伍德真实照片。",
        "summary_en": "Wesker pairs Jobe with Hoffman, hands out one-time codebooks and tactical chips to the four squad leads, and flashes Wood's true unaltered photo across everyone's VRD.",
        "active_fields": [
          "field_epr_quantum"
        ],
        "actors": [
          {
            "entity_id": "char_wesker",
            "label": "威斯克 (VRD 伍德真容)",
            "role": "commander",
            "enu": [
              0,
              3.0,
              0.7
            ],
            "heading_deg": 180,
            "color": "#D4A15F"
          },
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (盯向霍夫曼)",
            "role": "lead",
            "enu": [
              -11.5,
              -9.0,
              0.7
            ],
            "heading_deg": 325,
            "color": "#C96A55"
          },
          {
            "entity_id": "char_kalinin",
            "label": "卡列宁 (暗码本)",
            "role": "lead",
            "enu": [
              -3.5,
              -10.5,
              0.7
            ],
            "heading_deg": 10,
            "color": "#8FA8C8"
          },
          {
            "entity_id": "char_kramadi",
            "label": "克拉玛迪 (暗码本)",
            "role": "lead",
            "enu": [
              4.5,
              -10.5,
              0.7
            ],
            "heading_deg": 350,
            "color": "#B88A9E"
          },
          {
            "entity_id": "char_brian",
            "label": "布莱恩 (暗码本)",
            "role": "lead",
            "enu": [
              12.0,
              -9.0,
              0.7
            ],
            "heading_deg": 330,
            "color": "#8EB897"
          },
          {
            "entity_id": "char_jobe",
            "label": "乔比 (搭档霍夫曼)",
            "role": "tech",
            "enu": [
              -18.5,
              -3.5,
              0.7
            ],
            "heading_deg": 100,
            "color": "#6BA3CC"
          },
          {
            "entity_id": "char_hoffman",
            "label": "霍夫曼 (避开目光)",
            "role": "tech",
            "enu": [
              -10.0,
              -1.5,
              0.7
            ],
            "heading_deg": 140,
            "color": "#7EB69C"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -11.5,
              -9.0,
              1.6
            ],
            "to_enu": [
              -10.0,
              -1.5,
              1.6
            ],
            "kind": "sightline",
            "color": "#C96A55",
            "label": "九龙质询目光"
          },
          {
            "from_enu": [
              0,
              3.0,
              1.7
            ],
            "to_enu": [
              -11.5,
              -9.0,
              1.7
            ],
            "kind": "comms",
            "color": "#D4A15F",
            "label": "分发芯片与暗码本"
          }
        ]
      }
    ]
  },
  {
    "scene_id": "scene_qilin_landfill_escape",
    "branch_id": "main",
    "label": "麒麟镇垃圾填埋场 · 夕阳搜查",
    "label_en": "Qilin Landfill · Sunset Search & Cordon",
    "tone": "crimson",
    "source_ref": "新年：福音——DAY SET · L1184–1288",
    "event_ids": [
      "ev_seers_escape_landfill",
      "ev_capsule_found_wanted_exposed"
    ],
    "location_id": "loc_qilin_landfill",
    "t_start": 4.7,
    "t_end": 5.0,
    "anchor_geo": {
      "lat": 32.012,
      "lon": 118.942,
      "elevation_m": 42.0,
      "heading_deg": 0.0
    },
    "lod_radius_m": 1000.0,
    "beacon_height_m": 32.0,
    "bounds_m": {
      "width": 94.0,
      "depth": 86.0,
      "height": 34.0
    },
    "camera_preset": {
      "lat": 32.011,
      "lon": 118.9415,
      "height_m": 165.0,
      "heading_deg": 24.0,
      "pitch_deg": -33.0,
      "duration_s": 1.3,
      "prefer_3d": true
    },
    "structures": [
      {
        "id": "lf_mound_outer",
        "label": "垃圾填埋场作业区",
        "kind": "pad",
        "floor": 1,
        "enu": [
          0,
          6,
          0
        ],
        "size": [
          62,
          46,
          2.2
        ],
        "color": "#3C3A36",
        "edge_color": "#9B8B74",
        "alpha": 0.84
      },
      {
        "id": "lf_cordon_tape",
        "label": "外围警戒线 (无围栏)",
        "kind": "perimeter",
        "floor": 1,
        "enu": [
          0,
          6,
          0.4
        ],
        "size": [
          70,
          54,
          1.1
        ],
        "color": "#C98949",
        "edge_color": "#E6B473",
        "alpha": 0.16
      },
      {
        "id": "lf_asphalt_spur",
        "label": "垃圾场沥青公路",
        "kind": "pad",
        "floor": 1,
        "enu": [
          -24,
          -22,
          0
        ],
        "size": [
          12,
          34,
          0.35
        ],
        "color": "#333840",
        "edge_color": "#7B8794",
        "alpha": 0.82
      },
      {
        "id": "lf_mud_crowd_area",
        "label": "外围泥地围观区",
        "kind": "pad",
        "floor": 1,
        "enu": [
          6,
          -24,
          0
        ],
        "size": [
          36,
          12,
          0.3
        ],
        "color": "#4A433B",
        "edge_color": "#8E7E6C",
        "alpha": 0.76
      }
    ],
    "props": [
      {
        "id": "prop_heli_1",
        "label": "悬停直升机 #1 (30m)",
        "kind": "vehicle",
        "shape": "helicopter",
        "floor": 2,
        "enu": [
          -18,
          12,
          29.0
        ],
        "size": [
          9.5,
          3.0,
          2.8
        ],
        "color": "#5C6B7A"
      },
      {
        "id": "prop_heli_2",
        "label": "悬停直升机 #2 (30m)",
        "kind": "vehicle",
        "shape": "helicopter",
        "floor": 2,
        "enu": [
          3,
          18,
          30.0
        ],
        "size": [
          9.5,
          3.0,
          2.8
        ],
        "color": "#5C6B7A"
      },
      {
        "id": "prop_heli_3",
        "label": "悬停直升机 #3 (30m)",
        "kind": "vehicle",
        "shape": "helicopter",
        "floor": 2,
        "enu": [
          22,
          6,
          29.5
        ],
        "size": [
          9.5,
          3.0,
          2.8
        ],
        "color": "#5C6B7A"
      },
      {
        "id": "prop_plain_truck_1",
        "label": "普通军卡 #1",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          -24,
          -12,
          0.4
        ],
        "size": [
          3.0,
          7.6,
          3.0
        ],
        "color": "#59684C"
      },
      {
        "id": "prop_plain_truck_2",
        "label": "普通军卡 #2",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          -24,
          -26,
          0.4
        ],
        "size": [
          3.0,
          7.6,
          3.0
        ],
        "color": "#59684C"
      },
      {
        "id": "prop_capsule_target",
        "label": "荧光 SEERS 储运囊线索",
        "kind": "terminal",
        "shape": "capsule",
        "floor": 1,
        "enu": [
          7,
          10,
          2.2
        ],
        "size": [
          2.2,
          1.4,
          1.2
        ],
        "color": "#5CC4B8"
      }
    ],
    "fields": [
      {
        "id": "field_searchlights",
        "label": "外围低亮度探照灯圈",
        "kind": "cordon_ring",
        "enu": [
          0,
          6,
          0.6
        ],
        "radius_m": 34,
        "height_m": 4.2,
        "color": "#D4AE6A",
        "alpha": 0.16
      }
    ],
    "beats": [
      {
        "beat_id": "lf_b1",
        "t": 4.75,
        "time_label": "12/26 16:40 · DAY SET L1184–1208",
        "title": "血色夕阳下三架直升机 30 米悬停",
        "title_en": "Three Helicopters Hovering at 30m at Sunset",
        "summary": "三架舱门敞开的直升机在垃圾场上空 30 米悬停督阵，沥青公路停着普通军用卡车（无生化调查车与技术人员），大批受雇拾荒者手持带钩长杆在垃圾场里翻找储运囊。",
        "summary_en": "Three open-door helicopters hover 30m over the landfill at sunset while plain military trucks line the spur road and hired scavengers rake the trash with hooked poles.",
        "active_fields": [],
        "actors": [
          {
            "entity_id": "char_wood",
            "label": "伍德 (围观人群)",
            "role": "target",
            "enu": [
              10,
              -26,
              0.4
            ],
            "heading_deg": 0,
            "color": "#E2B15B"
          },
          {
            "entity_id": "f_chines_guard_lf",
            "label": "防化服警戒士兵",
            "role": "guard",
            "enu": [
              6,
              -17,
              0.4
            ],
            "heading_deg": 180,
            "color": "#7E9468"
          },
          {
            "entity_id": "f_scavengers_hired",
            "label": "受雇拾荒者 (长杆翻找)",
            "role": "neutral",
            "enu": [
              -5,
              4,
              2.2
            ],
            "heading_deg": 45,
            "color": "#A89984"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              3,
              18,
              29.0
            ],
            "to_enu": [
              -5,
              4,
              2.8
            ],
            "kind": "sightline",
            "color": "#D4AE6A",
            "label": "30m 悬停督阵"
          }
        ]
      },
      {
        "beat_id": "lf_b2",
        "t": 4.84,
        "time_label": "12/26 17:05 · DAY SET L1216–1264",
        "title": "伍德欲投诚遭内爆弹鸣枪并被打晕",
        "title_en": "Wood's Surrender Attempt, Warning Shot & Knockout",
        "summary": "伍德挤到最前排想亮明身份，防化服士兵未认出其流浪汉装扮，一发内爆弹打在面前湿泥地上；伍德躲回人群竖中指泄愤，反惹前排黑人大汉一拳打晕在泥地。",
        "summary_en": "Wood steps up to surrender, takes an implosion warning shot into the wet mud at his feet, flips off the soldier from the crowd, and gets knocked out cold by a large man in front of him.",
        "active_fields": [],
        "actors": [
          {
            "entity_id": "char_wood",
            "label": "伍德 (被打晕倒地)",
            "role": "target",
            "enu": [
              9,
              -24,
              0.4
            ],
            "heading_deg": 180,
            "color": "#E2B15B"
          },
          {
            "entity_id": "f_chines_guard_lf",
            "label": "防化服士兵 (鸣枪)",
            "role": "guard",
            "enu": [
              6,
              -17,
              0.4
            ],
            "heading_deg": 180,
            "color": "#C95A49"
          },
          {
            "entity_id": "f_scavengers_hired",
            "label": "受雇拾荒者",
            "role": "neutral",
            "enu": [
              -6,
              9,
              2.2
            ],
            "heading_deg": 90,
            "color": "#A89984"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              6,
              -17,
              1.6
            ],
            "to_enu": [
              8,
              -21.5,
              0.4
            ],
            "kind": "trajectory",
            "color": "#E05A47",
            "label": "内爆弹鸣枪"
          }
        ]
      },
      {
        "beat_id": "lf_b3",
        "t": 4.9,
        "time_label": "12/26 17:35 · DAY SET L1268–1288",
        "title": "夜幕探照灯亮起与伍德走向高速",
        "title_en": "Night Searchlights & Wood Heads to Highway",
        "summary": "天色全黑，直升机已飞离，围观人群散去；垃圾场周围亮起一圈低亮度探照灯，拾荒者仍在徒劳翻找。醒来发现 500 元被偷的伍德沿沥青马路踉跄走向灯火通明的省际高速。",
        "summary_en": "After dark, the choppers depart and low-brightness searchlights ring the landfill while scavengers keep searching; Wood wakes robbed of his 500 yuan and staggers along the asphalt road toward the highway.",
        "active_fields": [
          "field_searchlights"
        ],
        "actors": [
          {
            "entity_id": "char_wood",
            "label": "伍德 (走向省际高速)",
            "role": "target",
            "enu": [
              -24,
              -35,
              0.4
            ],
            "heading_deg": 195,
            "color": "#E2B15B"
          },
          {
            "entity_id": "f_chines_guard_lf",
            "label": "留守防化服士兵",
            "role": "guard",
            "enu": [
              6,
              -17,
              0.4
            ],
            "heading_deg": 180,
            "color": "#7E9468"
          },
          {
            "entity_id": "f_scavengers_hired",
            "label": "夜间拾荒者",
            "role": "neutral",
            "enu": [
              -4,
              6,
              2.2
            ],
            "heading_deg": 30,
            "color": "#A89984"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              9,
              -24,
              1.1
            ],
            "to_enu": [
              -24,
              -35,
              1.1
            ],
            "kind": "movement",
            "color": "#E2B15B",
            "label": "沿沥青路走向高速"
          }
        ]
      }
    ]
  },
  {
    "scene_id": "scene_qilin_landfill_redemption",
    "branch_id": "redemption_apocalypse",
    "label": "麒麟镇垃圾填埋场 · 平安夜银虫共生",
    "label_en": "Qilin Landfill · Christmas Eve Silver-Worm Symbiosis",
    "tone": "rose",
    "source_ref": "引子与新年：救赎 · L310–694",
    "event_ids": [
      "ev_apoc_christmas_eve",
      "ev_apoc_underground"
    ],
    "location_id": "loc_qilin_landfill",
    "t_start": 0.0,
    "t_end": 4.2,
    "anchor_geo": {
      "lat": 32.012,
      "lon": 118.942,
      "elevation_m": 42.0,
      "heading_deg": 0.0
    },
    "lod_radius_m": 1000.0,
    "beacon_height_m": 32.0,
    "bounds_m": {
      "width": 88.0,
      "depth": 82.0,
      "height": 30.0
    },
    "camera_preset": {
      "lat": 32.0111,
      "lon": 118.9416,
      "height_m": 152.0,
      "heading_deg": 28.0,
      "pitch_deg": -35.0,
      "duration_s": 1.3,
      "prefer_3d": true
    },
    "structures": [
      {
        "id": "red_landfill_mound",
        "label": "寒夜垃圾填埋坡地",
        "kind": "pad",
        "floor": 1,
        "enu": [
          0,
          0,
          0
        ],
        "size": [
          60,
          48,
          2.0
        ],
        "color": "#382F35",
        "edge_color": "#B37A8B",
        "alpha": 0.84
      },
      {
        "id": "red_fresh_dump",
        "label": "新倾倒垃圾堆",
        "kind": "floor_slab",
        "floor": 1,
        "enu": [
          -12,
          5,
          2.0
        ],
        "size": [
          18,
          14,
          2.6
        ],
        "color": "#4B3B42",
        "edge_color": "#D48EA2",
        "alpha": 0.82
      },
      {
        "id": "red_rags_shelter",
        "label": "破布藏身窝点",
        "kind": "floor_slab",
        "floor": 1,
        "enu": [
          12,
          -10,
          2.0
        ],
        "size": [
          10,
          8,
          1.4
        ],
        "color": "#5E3F4D",
        "edge_color": "#F0A8BA",
        "alpha": 0.88
      }
    ],
    "props": [
      {
        "id": "prop_garbage_truck",
        "label": "平安夜末班垃圾车",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          -26,
          6,
          2.0
        ],
        "size": [
          8.6,
          3.0,
          3.2
        ],
        "color": "#5B616B"
      },
      {
        "id": "prop_broken_seers_vial",
        "label": "破损 SEERS 储运囊",
        "kind": "terminal",
        "shape": "capsule",
        "floor": 1,
        "enu": [
          -6,
          6,
          4.6
        ],
        "size": [
          1.8,
          1.2,
          0.9
        ],
        "color": "#7FE0D4"
      },
      {
        "id": "prop_night_heli",
        "label": "夜空搜索直升机",
        "kind": "vehicle",
        "shape": "helicopter",
        "floor": 2,
        "enu": [
          6,
          18,
          26.0
        ],
        "size": [
          9.0,
          2.8,
          2.6
        ],
        "color": "#647282"
      }
    ],
    "fields": [
      {
        "id": "field_rainbow_aura",
        "label": "银虫七彩光带",
        "kind": "bio_bloom",
        "enu": [
          12,
          -10,
          2.4
        ],
        "radius_m": 9.0,
        "height_m": 3.4,
        "color": "#A9D4E6",
        "alpha": 0.26
      },
      {
        "id": "field_seers_symbiosis",
        "label": "SEERS 共生觉醒场",
        "kind": "bio_bloom",
        "enu": [
          8,
          -4,
          2.4
        ],
        "radius_m": 28.0,
        "height_m": 12.0,
        "color": "#E86F9A",
        "alpha": 0.34
      },
      {
        "id": "field_cortical_pulse",
        "label": "千万细胞皮层直连",
        "kind": "bio_bloom",
        "enu": [
          14,
          -12,
          3.0
        ],
        "radius_m": 15.0,
        "height_m": 16.0,
        "color": "#9DE2F2",
        "alpha": 0.28
      }
    ],
    "beats": [
      {
        "beat_id": "red_b1",
        "t": 0.1,
        "time_label": "12/24 平安夜 · 救赎 L310–518",
        "title": "末班垃圾车倾倒与拾获银色镜面蠕虫",
        "title_en": "Last Garbage Truck & Mirror-Silver Worm Discovery",
        "summary": "平安夜末班垃圾车驶入市郊填埋场，畸形少女爬入新倒垃圾堆觅食，发现砸破的荧光“SEERS”容器和手指粗细、如水银般光滑并泛起七彩光带的银虫；一架直升机掠空扫过炽烈探照灯，少女藏好银虫爬回破布窝点。",
        "summary_en": "The last Christmas Eve garbage truck dumps its load; the malformed girl finds the broken fluorescent SEERS vial and a mirror-silver worm pulsing with rainbow light as a helicopter sweeps its searchlight overhead.",
        "active_fields": [
          "field_rainbow_aura"
        ],
        "actors": [
          {
            "entity_id": "char_gaia_girl",
            "label": "畸形少女",
            "role": "host",
            "enu": [
              -9.0,
              0.5,
              4.6
            ],
            "heading_deg": 135,
            "color": "#F0A8BA"
          },
          {
            "entity_id": "ent_seers",
            "label": "SEERS (银虫)",
            "role": "symbiont",
            "enu": [
              -4.0,
              2.0,
              4.6
            ],
            "heading_deg": 0,
            "color": "#CBE4F2"
          },
          {
            "entity_id": "f_night_scavengers",
            "label": "夜间拾荒者",
            "role": "neutral",
            "enu": [
              -18,
              -16,
              2.0
            ],
            "heading_deg": 35,
            "color": "#8E847C"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              6,
              18,
              25.0
            ],
            "to_enu": [
              -6.5,
              1.5,
              4.8
            ],
            "kind": "sightline",
            "color": "#F2DF9B",
            "label": "探照灯扫过"
          },
          {
            "from_enu": [
              -9.0,
              0.5,
              4.8
            ],
            "to_enu": [
              10,
              -10,
              3.6
            ],
            "kind": "movement",
            "color": "#F0A8BA",
            "label": "藏银虫爬回窝点"
          }
        ]
      },
      {
        "beat_id": "red_b2",
        "t": 1.1,
        "time_label": "12/25 圣诞日 · 救赎 L522–578",
        "title": "腹伤根须寄生与银虫快速倍增",
        "title_en": "Abdominal Wound Rootlets & Rapid Growth",
        "summary": "次日苏醒，银虫伸出如尼龙绳般结实的纤毛根须扎入少女发黑坏死的腹部玻璃割伤，吸食脓液与体组织并于日落前体型倍增；入夜后少女因败血症高烧垂死，蜷缩在破布堆中。",
        "summary_en": "Next morning the worm anchors nylon-strong cilia rootlets into her blackened abdominal glass wound, doubling in size by sunset while sepsis leaves her dying in her rags.",
        "active_fields": [
          "field_rainbow_aura"
        ],
        "actors": [
          {
            "entity_id": "char_gaia_girl",
            "label": "畸形少女 (高烧垂死)",
            "role": "host",
            "enu": [
              9.5,
              -11.0,
              3.4
            ],
            "heading_deg": 270,
            "color": "#F0A8BA"
          },
          {
            "entity_id": "ent_seers",
            "label": "SEERS (根须寄生)",
            "role": "symbiont",
            "enu": [
              14.5,
              -8.5,
              3.4
            ],
            "heading_deg": 270,
            "color": "#CBE4F2"
          },
          {
            "entity_id": "f_night_scavengers",
            "label": "路过拾荒者",
            "role": "neutral",
            "enu": [
              -2,
              -16,
              2.0
            ],
            "heading_deg": 90,
            "color": "#8E847C"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              14.5,
              -8.5,
              4.0
            ],
            "to_enu": [
              9.5,
              -11.0,
              4.0
            ],
            "kind": "comms",
            "color": "#E88EA4",
            "label": "纤毛根须寄生"
          }
        ]
      },
      {
        "beat_id": "red_b3",
        "t": 2.2,
        "time_label": "12/26 共生觉醒 · 救赎 L606–694",
        "title": "钻入子宫扎根与意识直连“SEERS”",
        "title_en": "Uterine Rooting & Direct Cortical Link: SEERS",
        "summary": "银虫拒绝让她死去，沿伤口钻入子宫融化扩散并骗过免疫系统，随后沿脊髓直抵大脑皮层：上千万 SEERS 细胞直接赋予她语言与认知，同时已修复 60% 病变机体——救赎线由此彻底分岔。",
        "summary_en": "Refusing to let her die, the worm burrows into her uterus, bypasses immunity, ascends her spinal cord to her cortex, writes language directly into her mind as 'SEERS', and repairs 60% of her body.",
        "active_fields": [
          "field_rainbow_aura",
          "field_seers_symbiosis",
          "field_cortical_pulse"
        ],
        "actors": [
          {
            "entity_id": "char_gaia_girl",
            "label": "畸形少女 (觉醒·修复60%)",
            "role": "host",
            "enu": [
              9.5,
              -11.0,
              3.4
            ],
            "heading_deg": 320,
            "color": "#F2A0B5"
          },
          {
            "entity_id": "ent_seers",
            "label": "SEERS (皮层直连)",
            "role": "symbiont",
            "enu": [
              14.5,
              -8.0,
              5.8
            ],
            "heading_deg": 0,
            "color": "#9DE2F2"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              14.5,
              -8.0,
              5.8
            ],
            "to_enu": [
              9.5,
              -11.0,
              4.2
            ],
            "kind": "comms",
            "color": "#9DE2F2",
            "label": "脊髓直抵大脑皮层"
          },
          {
            "from_enu": [
              11.5,
              -9.5,
              4.8
            ],
            "to_enu": [
              -22,
              14,
              9.0
            ],
            "kind": "movement",
            "color": "#F27DA6",
            "label": "救赎线分岔起点"
          },
          {
            "from_enu": [
              11.5,
              -9.5,
              4.8
            ],
            "to_enu": [
              28,
              12,
              10.5
            ],
            "kind": "sightline",
            "color": "#F2C97D",
            "label": "远望紫光塔与朱雀湖"
          }
        ]
      }
    ]
  },
  {
    "scene_id": "scene_zhuque_lake_heli_jump",
    "branch_id": "main",
    "label": "朱雀湖上空 · 跳机与顶层花园夺车",
    "label_en": "Zhuque Lake Airspace · Chopper Bailout & Rooftop Carjacking",
    "tone": "crimson",
    "source_ref": "新年：福音——DAY SET · L1772–1864",
    "event_ids": [
      "ev_capsule_found_wanted_exposed"
    ],
    "location_id": "loc_zhuque_lake",
    "t_start": 5.0,
    "t_end": 5.3,
    "anchor_geo": {
      "lat": 32.073,
      "lon": 118.795,
      "elevation_m": 42.0,
      "heading_deg": 0.0
    },
    "lod_radius_m": 1100.0,
    "beacon_height_m": 38.0,
    "bounds_m": {
      "width": 110.0,
      "depth": 96.0,
      "height": 36.0
    },
    "camera_preset": {
      "lat": 32.0718,
      "lon": 118.7945,
      "height_m": 175.0,
      "heading_deg": 16.0,
      "pitch_deg": -32.0,
      "duration_s": 1.3,
      "prefer_3d": true
    },
    "structures": [
      {
        "id": "zq_lake_surface",
        "label": "朱雀湖湖面空域（直升机离地不足30米西飞段）",
        "kind": "pad",
        "shape": "box",
        "floor": 1,
        "enu": [
          18,
          -12,
          0
        ],
        "size": [
          56,
          44,
          0.5
        ],
        "color": "#263D52",
        "edge_color": "#6BA3CC",
        "alpha": 0.8
      },
      {
        "id": "zq_penthouse_tower",
        "label": "湖畔高档住宅区顶层公寓楼体",
        "kind": "floor_slab",
        "shape": "box",
        "floor": 1,
        "enu": [
          -24,
          16,
          0
        ],
        "size": [
          28,
          22,
          18.0
        ],
        "color": "#38404B",
        "edge_color": "#94A3B3",
        "alpha": 0.82
      },
      {
        "id": "zq_rooftop_garden",
        "label": "顶层住户屋顶花园柔软草坪（下坠不足5米）",
        "kind": "pad",
        "shape": "box",
        "floor": 2,
        "enu": [
          -24,
          14,
          18.0
        ],
        "size": [
          24,
          14,
          0.6
        ],
        "color": "#456B4E",
        "edge_color": "#8AC795",
        "alpha": 0.88
      },
      {
        "id": "zq_penthouse_room",
        "label": "顶层住户客厅（屋主钱包与糖果糕点）",
        "kind": "floor_slab",
        "shape": "box",
        "floor": 2,
        "enu": [
          -24,
          24,
          18.0
        ],
        "size": [
          14,
          7,
          3.6
        ],
        "color": "#4C5563",
        "edge_color": "#D8B36A",
        "alpha": 0.84
      },
      {
        "id": "zq_community_garage",
        "label": "高档住宅社区车库出口（芯片定位取车）",
        "kind": "pad",
        "shape": "box",
        "floor": 1,
        "enu": [
          -24,
          -18,
          0
        ],
        "size": [
          26,
          16,
          0.5
        ],
        "color": "#343942",
        "edge_color": "#8E9BA8",
        "alpha": 0.84
      }
    ],
    "props": [
      {
        "id": "prop_mil_heli_west",
        "label": "联合行动直升机（朱雀湖上空<30m·史密斯跳机）",
        "kind": "vehicle",
        "shape": "helicopter",
        "floor": 2,
        "enu": [
          18,
          -10,
          28.0
        ],
        "size": [
          11.0,
          3.2,
          3.0
        ],
        "color": "#5C6B7A"
      },
      {
        "id": "prop_heli_autopilot",
        "label": "自动驾驶转北飞向长江的直升机（掠过屋顶<5m）",
        "kind": "vehicle",
        "shape": "helicopter",
        "floor": 2,
        "enu": [
          -16,
          28,
          23.0
        ],
        "size": [
          11.0,
          3.2,
          3.0
        ],
        "color": "#6B7C8D"
      },
      {
        "id": "prop_owner_sedan",
        "label": "屋主民用轿车（载打包糖果糕点奔赴24号地点）",
        "kind": "vehicle",
        "shape": "car",
        "floor": 1,
        "enu": [
          -24,
          -18,
          0.5
        ],
        "size": [
          4.8,
          2.0,
          1.5
        ],
        "color": "#556272"
      },
      {
        "id": "prop_candy_key_pack",
        "label": "车钥匙识别芯片与打包糖果糕点",
        "kind": "terminal",
        "shape": "box",
        "floor": 2,
        "enu": [
          -24,
          24,
          18.8
        ],
        "size": [
          2.0,
          1.4,
          1.0
        ],
        "color": "#D4A15F"
      }
    ],
    "fields": [
      {
        "id": "field_low_alt_corridor",
        "label": "朱雀湖30米低空折返与劫机空域",
        "kind": "cordon_ring",
        "enu": [
          18,
          -10,
          27.0
        ],
        "radius_m": 24,
        "height_m": 6.0,
        "color": "#C95B49",
        "alpha": 0.16
      },
      {
        "id": "field_rooftop_drop_zone",
        "label": "屋顶花园5米贴地跳机草坪落点",
        "kind": "cordon_ring",
        "enu": [
          -24,
          14,
          18.6
        ],
        "radius_m": 14,
        "height_m": 5.5,
        "color": "#7EB69C",
        "alpha": 0.18
      }
    ],
    "beats": [
      {
        "beat_id": "zq_b1",
        "t": 5.05,
        "time_label": "12/26 17:48–17:52 · DAY SET L1772–1816",
        "title": "威斯克密令24号地点与朱雀湖上空跳机翻脸",
        "title_en": "Wesker's Site #24 Order & Zhuque Lake Mid-Air Bailout",
        "summary": "17:48威斯克上线命九龙19时前带霍夫曼赴24号地点；直升机西飞至朱雀湖上空（离地不足30米）时，史密斯毫无征兆率先跳机，九龙旋即一拳将绑着安全带的迪亚哥与飞行员打出机舱，辅助AI破译安全码接管驾驶。",
        "summary_en": "At 17:48 Wesker orders Jiulong to bring Hoffman to Site #24 before 19:00; over Zhuque Lake below 30m, Smith leaps out without warning, and Jiulong punches buckled Diego and the pilot overboard before his AI cracks the controls.",
        "active_fields": [
          "field_low_alt_corridor"
        ],
        "actors": [
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (接管驾驶座)",
            "role": "lead",
            "enu": [
              18,
              -10,
              28.0
            ],
            "heading_deg": 270,
            "color": "#C96A55"
          },
          {
            "entity_id": "char_hoffman",
            "label": "霍夫曼 (面如土色)",
            "role": "tech",
            "enu": [
              12,
              -14,
              28.0
            ],
            "heading_deg": 270,
            "color": "#7EB69C"
          },
          {
            "entity_id": "char_smith_cn",
            "label": "史密斯 (率先跳出机舱)",
            "role": "guard",
            "enu": [
              28,
              -10,
              12.0
            ],
            "heading_deg": 90,
            "color": "#8FA8C8"
          },
          {
            "entity_id": "char_diego",
            "label": "迪亚哥 (被一拳打出舱外)",
            "role": "target",
            "enu": [
              22,
              -2,
              16.0
            ],
            "heading_deg": 45,
            "color": "#D4A15F"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              18,
              -10,
              28.0
            ],
            "to_enu": [
              28,
              -10,
              12.0
            ],
            "kind": "movement",
            "color": "#8FA8C8",
            "label": "史密斯突兀跳机脱身"
          },
          {
            "from_enu": [
              18,
              -10,
              28.0
            ],
            "to_enu": [
              22,
              -2,
              16.0
            ],
            "kind": "trajectory",
            "color": "#E05A47",
            "label": "一拳打出迪亚哥与飞行员"
          }
        ]
      },
      {
        "beat_id": "zq_b2",
        "t": 5.16,
        "time_label": "12/26 17:54–17:57 · DAY SET L1824–1850",
        "title": "转北自动驾驶与揪领带霍夫曼跳入屋顶花园",
        "title_en": "Autopilot North & Rooftop Garden Jump with Hoffman",
        "summary": "九龙未直飞大胜关，而是转北朝长江方向开启自动驾驶；掠过一处高档住宅区屋顶花园上空不足5米时，九龙大喊“伙计，你喜欢冬季橄榄球联赛吗？”一把揪住霍夫曼衣领跳舱，翻滚当肉垫砸落柔软草坪。",
        "summary_en": "Setting autopilot north toward the Yangtze to mask Site #24, Jiulong grabs Hoffman by the collar less than 5m above a luxury rooftop garden, leaps out, and rolls as a human cushion onto the soft lawn.",
        "active_fields": [
          "field_rooftop_drop_zone"
        ],
        "actors": [
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (翻滚护住霍夫曼落地)",
            "role": "lead",
            "enu": [
              -20,
              14,
              18.6
            ],
            "heading_deg": 0,
            "color": "#C96A55"
          },
          {
            "entity_id": "char_hoffman",
            "label": "霍夫曼 (惊叫坠落草坪)",
            "role": "tech",
            "enu": [
              -28,
              14,
              18.6
            ],
            "heading_deg": 15,
            "color": "#7EB69C"
          },
          {
            "entity_id": "f_penthouse_owner",
            "label": "顶层住户屋主 (惊慌欲报警)",
            "role": "neutral",
            "enu": [
              -24,
              24,
              18.6
            ],
            "heading_deg": 180,
            "color": "#A89984"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -16,
              28,
              23.0
            ],
            "to_enu": [
              -20,
              14,
              18.6
            ],
            "kind": "movement",
            "color": "#C96A55",
            "label": "不足5米半空带人跳机"
          },
          {
            "from_enu": [
              18,
              -10,
              28.0
            ],
            "to_enu": [
              -16,
              28,
              23.0
            ],
            "kind": "movement",
            "color": "#6BA3CC",
            "label": "转北朝长江自动驾驶诱饵航线"
          }
        ]
      },
      {
        "beat_id": "zq_b3",
        "t": 5.26,
        "time_label": "12/26 17:58–18:02 · DAY SET L1852–1864",
        "title": "射杀屋主、打包糖果与十分钟夺车赴24号仓",
        "title_en": "Penthouse Shooting, Candy Loot & 10-Minute Getaway",
        "summary": "顶层屋主见直升机跳下两人欲报警，被九龙一枪爆头；九龙翻出钱包车钥匙并顺手打包屋内全部糖果糕点作聚会礼物，辅助AI读取芯片定位社区车库车位，十分钟内开车离去奔赴24号地点。",
        "summary_en": "Jiulong shoots the panicked owner trying to call police, grabs the car key and every candy/pastry for his team, lets his AI locate the sedan via key chip, and drives out of the garage within ten minutes.",
        "active_fields": [
          "field_rooftop_drop_zone"
        ],
        "actors": [
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (带糖果糕点驾车离去)",
            "role": "lead",
            "enu": [
              -20,
              -18,
              0.5
            ],
            "heading_deg": 225,
            "color": "#C96A55"
          },
          {
            "entity_id": "char_hoffman",
            "label": "霍夫曼 (彻底呆滞登车)",
            "role": "tech",
            "enu": [
              -28,
              -18,
              0.5
            ],
            "heading_deg": 225,
            "color": "#7EB69C"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -24,
              24,
              18.6
            ],
            "to_enu": [
              -24,
              -18,
              1.5
            ],
            "kind": "movement",
            "color": "#D4A15F",
            "label": "读取车钥匙芯片直抵社区车库"
          },
          {
            "from_enu": [
              -24,
              -18,
              1.2
            ],
            "to_enu": [
              -44,
              -36,
              1.2
            ],
            "kind": "movement",
            "color": "#C96A55",
            "label": "10分钟内驱车赶赴大胜关24号地点"
          }
        ]
      }
    ]
  },
  {
    "scene_id": "scene_xiayan_red30_rip_intel",
    "branch_id": "main",
    "label": "下燕路红 30 楼 · 利普接头与 48 备选地点交付",
    "label_en": "Xiayan Rd Red Bldg 30F · Rip Rendezvous & 48 Sites Handover",
    "tone": "crimson",
    "source_ref": "新年：福音——DAY SET · L308–624",
    "event_ids": [
      "ev_redhouse_rip_breakfast_intel"
    ],
    "location_id": "loc_xiayan_red30",
    "t_start": 4.3,
    "t_end": 4.55,
    "anchor_geo": {
      "lat": 32.11,
      "lon": 118.758,
      "elevation_m": 42.0,
      "heading_deg": 0.0
    },
    "lod_radius_m": 950.0,
    "beacon_height_m": 34.0,
    "bounds_m": {
      "width": 84.0,
      "depth": 76.0,
      "height": 26.0
    },
    "camera_preset": {
      "lat": 32.1091,
      "lon": 118.7575,
      "height_m": 148.0,
      "heading_deg": 18.0,
      "pitch_deg": -34.0,
      "duration_s": 1.25,
      "prefer_3d": true
    },
    "structures": [
      {
        "id": "red30_building_base",
        "label": "下燕路赭红色楼房（底层商铺·上层民居·指挥部7点钟方向）",
        "kind": "floor_slab",
        "shape": "tower",
        "floor": 1,
        "enu": [
          -14,
          6,
          0
        ],
        "size": [
          26,
          22,
          16.0
        ],
        "color": "#6E3A36",
        "edge_color": "#C97A70",
        "alpha": 0.84
      },
      {
        "id": "red30_apt_living",
        "label": "30楼民居客厅（敞开观察窗·朝向临时指挥部）",
        "kind": "floor_slab",
        "shape": "box",
        "floor": 2,
        "enu": [
          -14,
          6,
          16.0
        ],
        "size": [
          24,
          18,
          0.8
        ],
        "color": "#42393B",
        "edge_color": "#D49B8C",
        "alpha": 0.88
      },
      {
        "id": "red30_kitchen_bath",
        "label": "30楼厨房与卫生间（焚毁纸质地图冲入马桶）",
        "kind": "floor_slab",
        "shape": "box",
        "floor": 2,
        "enu": [
          -14,
          19,
          16.0
        ],
        "size": [
          20,
          8,
          3.2
        ],
        "color": "#373B44",
        "edge_color": "#8E9BA8",
        "alpha": 0.8
      },
      {
        "id": "red30_street_alley",
        "label": "下燕路主街与背街安全潜行通道（避开8处狙击位）",
        "kind": "pad",
        "shape": "box",
        "floor": 1,
        "enu": [
          8,
          -18,
          0
        ],
        "size": [
          48,
          12,
          0.4
        ],
        "color": "#31363F",
        "edge_color": "#7B8794",
        "alpha": 0.82
      },
      {
        "id": "red30_xiayan_hq_ref",
        "label": "1点钟方向远景 · 下燕路临江停车场临时指挥部",
        "kind": "pad",
        "shape": "box",
        "floor": 1,
        "enu": [
          26,
          20,
          0
        ],
        "size": [
          22,
          16,
          2.2
        ],
        "color": "#3A444F",
        "edge_color": "#6BA3CC",
        "alpha": 0.78
      }
    ],
    "props": [
      {
        "id": "prop_dining_table",
        "label": "客厅中央餐桌（两副刀叉·红黄标注纸质建康旅游地图）",
        "kind": "terminal",
        "shape": "box",
        "floor": 2,
        "enu": [
          -14,
          6,
          16.8
        ],
        "size": [
          4.2,
          2.2,
          1.1
        ],
        "color": "#A67C46"
      },
      {
        "id": "prop_peanut_and_chip",
        "label": "花生壳状SEERS自毁样本与军用存储芯片（293号指令库）",
        "kind": "terminal",
        "shape": "capsule",
        "floor": 2,
        "enu": [
          -6,
          6,
          16.8
        ],
        "size": [
          1.6,
          1.2,
          0.9
        ],
        "color": "#5CC4B8"
      },
      {
        "id": "prop_sniper_window",
        "label": "30楼敞开观察窗（原龙组狙击点·散落两把手枪）",
        "kind": "cover",
        "shape": "barrier",
        "floor": 2,
        "enu": [
          -14,
          -2.5,
          16.8
        ],
        "size": [
          8.0,
          0.8,
          2.4
        ],
        "color": "#8E5C54"
      },
      {
        "id": "prop_hq_command_tent",
        "label": "临江停车场后勤帐篷与生化分析车位",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          26,
          20,
          2.2
        ],
        "size": [
          8.4,
          3.0,
          3.2
        ],
        "color": "#58684B"
      }
    ],
    "fields": [
      {
        "id": "field_sniper_overwatch",
        "label": "30楼俯瞰临时指挥部7点钟狙击监控扇区",
        "kind": "cordon_ring",
        "enu": [
          -14,
          6,
          16.4
        ],
        "radius_m": 18,
        "height_m": 4.0,
        "color": "#C95B49",
        "alpha": 0.15
      },
      {
        "id": "field_radio_silence",
        "label": "防SEERS生物量子监听 · 物理离线面谈区",
        "kind": "cordon_ring",
        "enu": [
          -14,
          6,
          16.8
        ],
        "radius_m": 11,
        "height_m": 3.2,
        "color": "#6BA3CC",
        "alpha": 0.18
      }
    ],
    "beats": [
      {
        "beat_id": "red30_b1",
        "t": 4.34,
        "time_label": "12/26 07:05–07:20 · DAY SET L308–416",
        "title": "绕避8处狙击位潜抵红30楼与利普开门相迎",
        "title_en": "Counter-Sniper Approach to Red Bldg 30F & Rip's Welcome",
        "summary": "利普通讯相约指挥部7点钟方向红房子30楼面传威斯克口信；九龙从停车场二层跳窗穿背街避开8处高层狙击位，用战术墨镜确认30楼敞开窗后戴廉价墨镜的利普并上楼，两名龙组退役狙击手已被利普一枪未发折断四肢制伏于窗边。",
        "summary_en": "Rip invites Jiulong to the red building's 30th floor at 7 o'clock from HQ; Jiulong slips out a second-floor window along a sniper-proof alley route and enters to find two ex-Longzu snipers already subdued without a shot fired.",
        "active_fields": [
          "field_sniper_overwatch"
        ],
        "actors": [
          {
            "entity_id": "char_rip",
            "label": "利普·范·温克尔 (廉价墨镜·开门迎客)",
            "role": "lead",
            "enu": [
              -18,
              5,
              16.8
            ],
            "heading_deg": 90,
            "color": "#B88A9E"
          },
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (战术墨镜潜入30楼)",
            "role": "lead",
            "enu": [
              -10,
              5,
              16.8
            ],
            "heading_deg": 270,
            "color": "#C96A55"
          },
          {
            "entity_id": "f_longzu_snipers",
            "label": "龙组退役狙击手×2 (窗边被制伏)",
            "role": "target",
            "enu": [
              -14,
              -2.0,
              16.8
            ],
            "heading_deg": 0,
            "color": "#7E9468"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              24,
              18,
              2.2
            ],
            "to_enu": [
              8,
              -18,
              1.2
            ],
            "kind": "movement",
            "color": "#C96A55",
            "label": "停车场跳窗穿背街安全路线"
          },
          {
            "from_enu": [
              -14,
              -2.5,
              18.2
            ],
            "to_enu": [
              26,
              20,
              3.0
            ],
            "kind": "sightline",
            "color": "#D17D70",
            "label": "30楼敞开窗直视临时指挥部"
          }
        ]
      },
      {
        "beat_id": "red30_b2",
        "t": 4.44,
        "time_label": "12/26 07:35–07:55 · DAY SET L512–588",
        "title": "纸质旅游地图交付5排查点、48备选地与花生壳样本",
        "title_en": "Paper Map Handover: 5 Search Sites, 48 Rally Points & Peanut Sample",
        "summary": "因SEERS攀升不足60小时且可能监听无线电，利普递出纸质建康旅游地图：红笔标出海北坪码头、紫金山垃圾中转站及沿江镇/皮库/麒麟镇3座垃圾场共5处储运囊重点搜索点，黄笔标出48个带米级坐标的夜间集合备选点，并交付花生壳状自毁样本、军用存储芯片与293号指令库。",
        "summary_en": "Warning that SEERS may tap radio comms with <60h to ascension, Rip hands over a paper Jiankang map marking 5 red capsule search sites and 48 yellow rally coordinates, plus the peanut-sized self-dissolving sample, memory chip, and Codebook 293.",
        "active_fields": [
          "field_sniper_overwatch",
          "field_radio_silence"
        ],
        "actors": [
          {
            "entity_id": "char_rip",
            "label": "利普 (交付纸质地图与293号暗码库)",
            "role": "lead",
            "enu": [
              -18,
              6,
              16.8
            ],
            "heading_deg": 90,
            "color": "#B88A9E"
          },
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (辅助AI扫描记录48个米级坐标)",
            "role": "lead",
            "enu": [
              -10,
              6,
              16.8
            ],
            "heading_deg": 270,
            "color": "#C96A55"
          },
          {
            "entity_id": "f_longzu_snipers",
            "label": "窗边龙组狙击手 (伯希莱私仇派驻)",
            "role": "target",
            "enu": [
              -14,
              -2.0,
              16.8
            ],
            "heading_deg": 0,
            "color": "#7E9468"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -18,
              6,
              18.0
            ],
            "to_enu": [
              -10,
              6,
              18.0
            ],
            "kind": "comms",
            "color": "#5CC4B8",
            "label": "离线交付5红点+48黄点+花生壳样本"
          }
        ]
      },
      {
        "beat_id": "red30_b3",
        "t": 4.52,
        "time_label": "12/26 08:00–08:15 · DAY SET L604–624",
        "title": "焚毁纸质地图防泄密与返营密交霍夫曼分析",
        "title_en": "Map Burned in Toilet & Secret Sample Delivery to Hoffman",
        "summary": "8时整交接完毕，利普离开继续向其余SRT成员当面传话；九龙将纸质地图点火烧毁冲进抽水马桶，沿另一安全路线返抵下燕路临时指挥部，密令霍夫曼分析花生壳样本并仅存芯片销毁本地记录，同时电邮通知史密斯与迪亚哥排查5处地点。",
        "summary_en": "At 08:00 Rip leaves to brief the other squads in person; Jiulong burns and flushes the paper map, returns to Xiayan HQ via an alternate route, orders Hoffman to analyze the sample off-grid onto the chip, and emails the 5 search sites to Smith and Diego.",
        "active_fields": [
          "field_radio_silence"
        ],
        "actors": [
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (返营密交样本与芯片)",
            "role": "lead",
            "enu": [
              20,
              18,
              2.2
            ],
            "heading_deg": 90,
            "color": "#C96A55"
          },
          {
            "entity_id": "char_hoffman",
            "label": "霍夫曼 (受命秘密分析并毁本地记录)",
            "role": "tech",
            "enu": [
              28,
              18,
              2.2
            ],
            "heading_deg": 270,
            "color": "#7EB69C"
          },
          {
            "entity_id": "char_rip",
            "label": "利普 (离楼赴其余炮灰处当面传话)",
            "role": "lead",
            "enu": [
              -12,
              -18,
              0.4
            ],
            "heading_deg": 180,
            "color": "#B88A9E"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -14,
              19,
              17.5
            ],
            "to_enu": [
              20,
              18,
              3.0
            ],
            "kind": "movement",
            "color": "#C96A55",
            "label": "烧毁地图后沿另一安全路线返营"
          },
          {
            "from_enu": [
              20,
              18,
              3.4
            ],
            "to_enu": [
              28,
              18,
              3.4
            ],
            "kind": "comms",
            "color": "#5CC4B8",
            "label": "密交花生壳样本与存储芯片"
          }
        ]
      }
    ]
  },
  {
    "scene_id": "scene_hilton_top_floor_parley",
    "branch_id": "main",
    "label": "建康希尔顿 400 米顶层 · 三方会面与击耳立威",
    "label_en": "Jiankang Hilton 400m Top Floor · Tripartite Parley & Ear Shot",
    "tone": "crimson",
    "source_ref": "新年：福音——DAY REST · L2268–2568",
    "event_ids": [
      "ev_hilton_meeting"
    ],
    "location_id": "loc_jiankang_hilton",
    "t_start": 3.9,
    "t_end": 4.2,
    "anchor_geo": {
      "lat": 32.082,
      "lon": 118.82,
      "elevation_m": 96.0,
      "heading_deg": 0.0
    },
    "lod_radius_m": 1200.0,
    "beacon_height_m": 42.0,
    "bounds_m": {
      "width": 100.0,
      "depth": 76.0,
      "height": 44.0
    },
    "camera_preset": {
      "lat": 32.0808,
      "lon": 118.8206,
      "height_m": 165.0,
      "heading_deg": 342.0,
      "pitch_deg": -30.0,
      "duration_s": 1.3,
      "prefer_3d": true
    },
    "structures": [
      {
        "id": "hilton_tower_shaft",
        "label": "建康希尔顿酒店塔体（全高逾400米·建康第二高楼）",
        "kind": "floor_slab",
        "shape": "tower",
        "floor": 1,
        "enu": [
          8,
          0,
          0
        ],
        "size": [
          30,
          26,
          22.0
        ],
        "color": "#343D4B",
        "edge_color": "#8FB8D8",
        "alpha": 0.84
      },
      {
        "id": "hilton_presidential_suite",
        "label": "顶层总统套间起居与宴会厅（仅次于装修中皇家套间）",
        "kind": "floor_slab",
        "shape": "box",
        "floor": 2,
        "enu": [
          12,
          0,
          22.0
        ],
        "size": [
          20,
          22,
          0.8
        ],
        "color": "#463E4A",
        "edge_color": "#D8B36A",
        "alpha": 0.9
      },
      {
        "id": "hilton_helipad_deck",
        "label": "寒风凛冽的高空室外停机坪（消音手枪朝天射击位）",
        "kind": "pad",
        "shape": "box",
        "floor": 2,
        "enu": [
          -12,
          0,
          22.0
        ],
        "size": [
          18,
          18,
          0.6
        ],
        "color": "#2E3540",
        "edge_color": "#94A3B3",
        "alpha": 0.86
      },
      {
        "id": "hilton_west_ascension_silhouette",
        "label": "西面远景 · 1013米升华之塔（八股独立盘绕巨塔）",
        "kind": "perimeter",
        "shape": "tower",
        "floor": 1,
        "enu": [
          -44,
          6,
          0
        ],
        "size": [
          12,
          12,
          42.0
        ],
        "color": "#4C5873",
        "edge_color": "#A9C8E8",
        "alpha": 0.72
      }
    ],
    "props": [
      {
        "id": "prop_gilded_dinner_table",
        "label": "三人份西餐长桌（镀金刀叉·水晶玻璃杯）",
        "kind": "terminal",
        "shape": "box",
        "floor": 2,
        "enu": [
          12,
          0,
          22.8
        ],
        "size": [
          5.0,
          2.4,
          1.1
        ],
        "color": "#C99F54"
      },
      {
        "id": "prop_vrd_secret_treaty",
        "label": "公共VRD密约投影（中美高层印章·互开空头支票）",
        "kind": "terminal",
        "shape": "box",
        "floor": 2,
        "enu": [
          12,
          8.0,
          22.8
        ],
        "size": [
          2.8,
          1.2,
          1.8
        ],
        "color": "#6BA3CC"
      },
      {
        "id": "prop_med_sewing_kit",
        "label": "史密斯便携医用缝纫机与液体创口贴喷罐",
        "kind": "cover",
        "shape": "capsule",
        "floor": 2,
        "enu": [
          18.5,
          -6.5,
          22.8
        ],
        "size": [
          1.4,
          1.0,
          0.9
        ],
        "color": "#5CC4B8"
      },
      {
        "id": "prop_helipad_barrier",
        "label": "400米高空停机坪防风护栏",
        "kind": "cover",
        "shape": "barrier",
        "floor": 2,
        "enu": [
          -20.5,
          0,
          22.6
        ],
        "size": [
          0.8,
          16.0,
          1.4
        ],
        "color": "#7F8E9F"
      }
    ],
    "fields": [
      {
        "id": "field_helipad_wind",
        "label": "400米高空停机坪凛冽夜风与消音弹道区",
        "kind": "cordon_ring",
        "enu": [
          -12,
          0,
          22.8
        ],
        "radius_m": 12,
        "height_m": 8.0,
        "color": "#6BA3CC",
        "alpha": 0.16
      },
      {
        "id": "field_parley_tension",
        "label": "总统套间无内部监听 · 三方高压对峙区",
        "kind": "cordon_ring",
        "enu": [
          12,
          0,
          22.8
        ],
        "radius_m": 14,
        "height_m": 4.0,
        "color": "#C95B49",
        "alpha": 0.18
      }
    ],
    "beats": [
      {
        "beat_id": "hilton_b1",
        "t": 3.94,
        "time_label": "12/25 19:45–19:56 · DAY REST L2268–2288",
        "title": "停机坪远眺1013米升华之塔与朝天打空弹匣",
        "title_en": "Helipad View of 1013m Ascension Tower & Skyward Magazine Dump",
        "summary": "两日阴雨放晴，九龙立于逾400米高空停机坪远眺西面1013米八股盘绕的升华之塔，盘算等“劲弩”运抵先推倒巨塔，随即拔出消音手枪朝夜空打空整匣子弹；19:56三人份西餐与镀金餐具摆毕。",
        "summary_en": "After two days of rain, Jiulong stands on the 400m+ helipad admiring the 1013m eight-strand Ascension Tower to the west, empties a suppressed magazine into the night sky, and sits down as dinner is set at 19:56.",
        "active_fields": [
          "field_helipad_wind"
        ],
        "actors": [
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (停机坪消音手枪朝天射击)",
            "role": "lead",
            "enu": [
              -12,
              0,
              22.6
            ],
            "heading_deg": 270,
            "color": "#C96A55"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -12,
              0,
              24.0
            ],
            "to_enu": [
              -44,
              6,
              36.0
            ],
            "kind": "sightline",
            "color": "#A9C8E8",
            "label": "西望1013米升华之塔夜景"
          },
          {
            "from_enu": [
              -12,
              0,
              24.0
            ],
            "to_enu": [
              -12,
              0,
              40.0
            ],
            "kind": "trajectory",
            "color": "#E05A47",
            "label": "消音手枪朝夜空打空整匣"
          }
        ]
      },
      {
        "beat_id": "hilton_b2",
        "t": 4.06,
        "time_label": "12/25 19:58–20:15 · DAY REST L2292–2428",
        "title": "中美密约摊牌与枪击打飞史密斯左半耳",
        "title_en": "Hollow-Check Treaty & Shooting Off Half of Smith's Ear",
        "summary": "19:58:38迪亚哥与史密斯准时抵达，在公共VRD展示互开空头支票的中美联合密约；史密斯警告九龙禁杀黑人、穆斯林、党政军干部与外宾，九龙拔枪抵额旋即开火打飞其左半耳，史密斯面不改色掏出医用缝纫机现场缝合并反将九龙一军。",
        "summary_en": "Diego and Smith arrive at 19:58:38 with the bilateral pact on VRD; when Smith lays down untouchable categories, Jiulong shoots off half his left ear—and Smith calmly stitches it shut with a pocket medical stapler.",
        "active_fields": [
          "field_parley_tension"
        ],
        "actors": [
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (开枪打飞史密斯半耳)",
            "role": "lead",
            "enu": [
              6,
              0,
              22.8
            ],
            "heading_deg": 90,
            "color": "#C96A55"
          },
          {
            "entity_id": "char_smith_cn",
            "label": "史密斯 (医用缝纫机现场缝耳)",
            "role": "guard",
            "enu": [
              14,
              0,
              22.8
            ],
            "heading_deg": 270,
            "color": "#8FA8C8"
          },
          {
            "entity_id": "char_diego",
            "label": "迪亚哥 (面如土色·FBI代表)",
            "role": "target",
            "enu": [
              12,
              -7.5,
              22.8
            ],
            "heading_deg": 350,
            "color": "#D4A15F"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              6,
              0,
              24.2
            ],
            "to_enu": [
              14,
              0,
              24.2
            ],
            "kind": "trajectory",
            "color": "#E05A47",
            "label": "子弹打飞史密斯左半耳"
          },
          {
            "from_enu": [
              12,
              -7.5,
              24.0
            ],
            "to_enu": [
              12,
              8.0,
              24.0
            ],
            "kind": "comms",
            "color": "#6BA3CC",
            "label": "公共VRD展示中美联合密约"
          }
        ]
      },
      {
        "beat_id": "hilton_b3",
        "t": 4.16,
        "time_label": "12/25 20:20–20:35 · DAY REST L2512–2568",
        "title": "威斯克预警交火与读唇密令“拷问后杀伍德”",
        "title_en": "Wesker's Clash Warning & Lip-Read Kill Order on Wood",
        "summary": "威斯克突现指挥官频道预警40–56小时后将与查尼斯军警交手、SEERS攀升不足70小时；双方确认长江已布8层过滤坝、封锁朱雀湖并派霍夫曼来华，九龙以读唇模式密询迪亚哥，获答“尽快拷问出投放位置，尽快杀了他”。",
        "summary_en": "Wesker flashes a warning of armed clash in 40–56h with <70h to SEERS ascension; after noting 8 Yangtze filter dams and Hoffman's arrival, Jiulong lip-reads Diego's directive: interrogate Wood for the drop site, then kill him.",
        "active_fields": [
          "field_parley_tension"
        ],
        "actors": [
          {
            "entity_id": "char_jiulong",
            "label": "九龙 (收威斯克密讯·读唇问询)",
            "role": "lead",
            "enu": [
              6,
              1.5,
              22.8
            ],
            "heading_deg": 125,
            "color": "#C96A55"
          },
          {
            "entity_id": "char_smith_cn",
            "label": "史密斯 (通报8层过滤坝与伯希莱动向)",
            "role": "guard",
            "enu": [
              14,
              2.0,
              22.8
            ],
            "heading_deg": 255,
            "color": "#8FA8C8"
          },
          {
            "entity_id": "char_diego",
            "label": "迪亚哥 (读唇密复：拷问后杀伍德)",
            "role": "target",
            "enu": [
              10,
              -6.5,
              22.8
            ],
            "heading_deg": 335,
            "color": "#D4A15F"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              6,
              1.5,
              24.2
            ],
            "to_enu": [
              10,
              -6.5,
              24.2
            ],
            "kind": "comms",
            "color": "#D4A15F",
            "label": "读唇模式密商：拷问后立即处决伍德"
          }
        ]
      }
    ]
  },
  {
    "scene_id": "scene_zhuque_christmas_eve_redemption",
    "branch_id": "redemption_apocalypse",
    "label": "平安夜朱雀湖 · 50 米圣诞树与 400 米紫光塔",
    "label_en": "Christmas Eve Zhuque Lake · 50m Tree & 400m Ziguang Tower",
    "tone": "rose",
    "source_ref": "引子与新年：救赎 · L242–314",
    "event_ids": [
      "ev_apoc_christmas_eve",
      "ev_apoc_underground"
    ],
    "location_id": "loc_zhuque_lake",
    "t_start": 0.0,
    "t_end": 0.6,
    "anchor_geo": {
      "lat": 32.073,
      "lon": 118.795,
      "elevation_m": 42.0,
      "heading_deg": 0.0
    },
    "lod_radius_m": 1400.0,
    "beacon_height_m": 56.0,
    "bounds_m": {
      "width": 120.0,
      "depth": 110.0,
      "height": 68.0
    },
    "camera_preset": {
      "lat": 32.0716,
      "lon": 118.7956,
      "height_m": 185.0,
      "heading_deg": 340.0,
      "pitch_deg": -26.0,
      "duration_s": 1.35,
      "prefer_3d": true
    },
    "structures": [
      {
        "id": "ce_zhuque_lake_basin",
        "label": "寒湿夜色中的朱雀湖湖面（映照金色圣诞树灯海）",
        "kind": "pad",
        "shape": "box",
        "floor": 1,
        "enu": [
          12,
          6,
          0
        ],
        "size": [
          68,
          56,
          0.5
        ],
        "color": "#233447",
        "edge_color": "#E8B95B",
        "alpha": 0.84
      },
      {
        "id": "ce_park_promenade",
        "label": "朱雀湖公园滨湖步行广场（冬装市民漫步庆节）",
        "kind": "pad",
        "shape": "box",
        "floor": 1,
        "enu": [
          -26,
          -12,
          0
        ],
        "size": [
          34,
          42,
          0.6
        ],
        "color": "#3C3846",
        "edge_color": "#D4A86A",
        "alpha": 0.86
      },
      {
        "id": "ce_christmas_tree_50m",
        "label": "朱雀湖公园 50 米高巨型圣诞树（挂满彩灯·金色光芒）",
        "kind": "perimeter",
        "shape": "tower",
        "floor": 1,
        "enu": [
          -14,
          -4,
          0.6
        ],
        "size": [
          14,
          14,
          50.0
        ],
        "color": "#3F7A4D",
        "edge_color": "#F5D06B",
        "alpha": 0.86
      },
      {
        "id": "ce_ziguang_tower_400m",
        "label": "远方天际线 · 逾 400 米紫光塔（世界十高之一·温暖明亮光柱）",
        "kind": "floor_slab",
        "shape": "tower",
        "floor": 1,
        "enu": [
          -48,
          -36,
          0
        ],
        "size": [
          16,
          16,
          66.0
        ],
        "color": "#6F4E94",
        "edge_color": "#E2B8FF",
        "alpha": 0.88
      },
      {
        "id": "ce_downtown_boulevard",
        "label": "建康市区灯火辉煌商业街区（昨日大雨后阴湿寒夜）",
        "kind": "pad",
        "shape": "box",
        "floor": 1,
        "enu": [
          -44,
          18,
          0
        ],
        "size": [
          24,
          34,
          4.0
        ],
        "color": "#453B4F",
        "edge_color": "#E8B95B",
        "alpha": 0.82
      }
    ],
    "props": [
      {
        "id": "prop_tree_golden_plaza",
        "label": "50米圣诞树基座彩灯护栏",
        "kind": "cover",
        "shape": "barrier",
        "floor": 1,
        "enu": [
          -14,
          -18,
          0.6
        ],
        "size": [
          18,
          1.2,
          1.6
        ],
        "color": "#D4A854"
      },
      {
        "id": "prop_festive_crowd_a",
        "label": "滨湖漫步的厚冬装市民群（互道平安夜快乐）",
        "kind": "cover",
        "shape": "box",
        "floor": 1,
        "enu": [
          -26,
          -8,
          0.6
        ],
        "size": [
          10,
          6,
          1.8
        ],
        "color": "#8A7B94"
      },
      {
        "id": "prop_festive_crowd_b",
        "label": "建康繁华街头欢庆人群（忘却前日天网核危机）",
        "kind": "cover",
        "shape": "box",
        "floor": 1,
        "enu": [
          -34,
          16,
          0.6
        ],
        "size": [
          12,
          6,
          1.8
        ],
        "color": "#9C84A8"
      },
      {
        "id": "prop_suburb_truck_contrast",
        "label": "文明灯火之外远景 · 驶向市郊填埋场的平安夜末班垃圾车",
        "kind": "vehicle",
        "shape": "truck",
        "floor": 1,
        "enu": [
          46,
          -26,
          0.5
        ],
        "size": [
          8.6,
          3.0,
          3.2
        ],
        "color": "#5B616B"
      }
    ],
    "fields": [
      {
        "id": "field_tree_golden_glow",
        "label": "50米圣诞树笼罩朱雀湖的金色光芒场",
        "kind": "bio_bloom",
        "enu": [
          -14,
          -4,
          4.0
        ],
        "radius_m": 34,
        "height_m": 18.0,
        "color": "#E8B95B",
        "alpha": 0.2
      },
      {
        "id": "field_ziguang_beacon",
        "label": "逾400米紫光塔温暖明亮光柱（令圣诞树黯然失色）",
        "kind": "bio_bloom",
        "enu": [
          -48,
          -36,
          6.0
        ],
        "radius_m": 26,
        "height_m": 44.0,
        "color": "#C48CE6",
        "alpha": 0.24
      }
    ],
    "beats": [
      {
        "beat_id": "ce_b1",
        "t": 0.05,
        "time_label": "12/24 20:00 · 救赎 L242–302",
        "title": "天网核危机两日后 · 寒湿阴夜里的建康灯火狂欢",
        "title_en": "Two Days After Skynet · Damp Cold Night & Festive Crowds",
        "summary": "12月22日天网核导弹险些引爆全面核战争，仅过两天，昨日大雨残留的阴沉湿气与寒意仍挡不住建康街头的辉煌灯火；身着厚实冬装的市民兴高采烈互道“平安夜快乐”，将灭亡边缘抛诸脑后。",
        "summary_en": "Just two days after Skynet nearly triggered nuclear war, Jiankang's streets blaze with light despite cold post-rain dampness as bundled citizens cheerfully wish one another a Merry Christmas Eve.",
        "active_fields": [
          "field_tree_golden_glow"
        ],
        "actors": [
          {
            "entity_id": "f_jiankang_citizens_1",
            "label": "滨湖冬装市民 (互道平安夜快乐)",
            "role": "neutral",
            "enu": [
              -26,
              -10,
              0.6
            ],
            "heading_deg": 45,
            "color": "#E8B95B"
          },
          {
            "entity_id": "f_jiankang_citizens_2",
            "label": "繁华街头欢庆人群",
            "role": "neutral",
            "enu": [
              -36,
              14,
              0.6
            ],
            "heading_deg": 120,
            "color": "#D4A88C"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -36,
              14,
              1.8
            ],
            "to_enu": [
              -26,
              -10,
              1.8
            ],
            "kind": "movement",
            "color": "#E8B95B",
            "label": "市民涌向朱雀湖公园赏灯"
          }
        ]
      },
      {
        "beat_id": "ce_b2",
        "t": 0.15,
        "time_label": "12/24 21:30 · 救赎 L306",
        "title": "50米金色圣诞树与400米紫光塔光柱交辉",
        "title_en": "50m Golden Christmas Tree Dwarfed by 400m Ziguang Tower",
        "summary": "市中心朱雀湖公园高达50米、挂满彩灯的圣诞树将整片朱雀湖笼罩在金色光芒中；但在远方世界十高建筑之一、逾400米高的紫光塔所散发的温暖明亮光柱面前，巨型圣诞树仍黯然失色。",
        "summary_en": "A 50m lit Christmas tree bathes Zhuque Lake in golden radiance, yet pales beside the warm luminous pillar of the 400m+ Ziguang Tower rising as one of the world's ten tallest buildings.",
        "active_fields": [
          "field_tree_golden_glow",
          "field_ziguang_beacon"
        ],
        "actors": [
          {
            "entity_id": "f_jiankang_citizens_1",
            "label": "朱雀湖畔观景市民 (仰望圣诞树与紫光塔)",
            "role": "neutral",
            "enu": [
              -22,
              -6,
              0.6
            ],
            "heading_deg": 235,
            "color": "#E8B95B"
          },
          {
            "entity_id": "f_jiankang_citizens_2",
            "label": "灯火商业街漫步人群",
            "role": "neutral",
            "enu": [
              -34,
              10,
              0.6
            ],
            "heading_deg": 195,
            "color": "#E2B8FF"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -14,
              -4,
              32.0
            ],
            "to_enu": [
              18,
              10,
              1.0
            ],
            "kind": "sightline",
            "color": "#F5D06B",
            "label": "50米圣诞树金色光芒笼罩湖面"
          },
          {
            "from_enu": [
              -48,
              -36,
              56.0
            ],
            "to_enu": [
              -14,
              -4,
              32.0
            ],
            "kind": "sightline",
            "color": "#C48CE6",
            "label": "400米紫光塔光柱令圣诞树黯然失色"
          }
        ]
      },
      {
        "beat_id": "ce_b3",
        "t": 0.3,
        "time_label": "12/24 23:00 · 救赎 L310–314",
        "title": "繁华灯火之外 · 驶向市郊填埋场的末班垃圾车",
        "title_en": "Beyond the City Lights · Last Garbage Truck to the Landfill",
        "summary": "在这片繁华富足的都市文明光芒照耀不到的市郊黑暗处，平安夜最后一辆垃圾车驶入恶臭与病菌弥漫的垃圾填埋场——与朱雀湖金紫灯海形成残酷对照，救赎线畸形少女与SEERS的命运交汇即刻拉开帷幕。",
        "summary_en": "Beyond the reach of the glittering downtown skyline, Christmas Eve's final garbage truck rolls into the reeking suburban landfill—setting up the stark contrast where the malformed girl crawls toward SEERS.",
        "active_fields": [
          "field_tree_golden_glow",
          "field_ziguang_beacon"
        ],
        "actors": [
          {
            "entity_id": "f_jiankang_citizens_1",
            "label": "市中心漫步市民 (不知市郊异变将启)",
            "role": "neutral",
            "enu": [
              -24,
              -12,
              0.6
            ],
            "heading_deg": 90,
            "color": "#E8B95B"
          },
          {
            "entity_id": "f_suburb_garbage_crew",
            "label": "市郊末班垃圾车 (驶离都市灯火边缘)",
            "role": "neutral",
            "enu": [
              46,
              -26,
              0.6
            ],
            "heading_deg": 115,
            "color": "#9E8490"
          }
        ],
        "vectors": [
          {
            "from_enu": [
              -14,
              -4,
              18.0
            ],
            "to_enu": [
              46,
              -26,
              2.0
            ],
            "kind": "movement",
            "color": "#D97592",
            "label": "文明灯火边缘 → 市郊麒麟镇填埋场对照轴"
          }
        ]
      }
    ]
  }
]"""


def build_scenes() -> list[dict[str, Any]]:
    from pathlib import Path as _Path

    scenes = json.loads(SCENES_JSON)
    data_dir = _Path(__file__).resolve().parent / "data"

    # Apply Round 13 label polish + POV overrides + Round 14 redemption climax scenes
    polish_path = data_dir / "zetianji_scenes_batch3_redemption_and_polish.json"
    if polish_path.exists():
        pack = json.loads(polish_path.read_text(encoding="utf-8"))
        lbl_ov = pack.get("label_polish_overrides") or {}
        pov_ov = pack.get("pov_overrides") or {}
        for sc in scenes:
            sid = sc.get("scene_id")
            if sid in lbl_ov:
                ov = lbl_ov[sid]
                for bucket in ("structures", "props", "fields"):
                    bmap = ov.get(bucket) or {}
                    for item in sc.get(bucket) or []:
                        if item.get("id") in bmap:
                            item["label"] = bmap[item["id"]]
            if sid in pov_ov:
                pov = pov_ov[sid]
                prop_pov = pov.get("props") or {}
                for pr in sc.get("props") or []:
                    if pr.get("id") in prop_pov:
                        pr.update(prop_pov[pr["id"]])
                actor_pov = pov.get("actors") or {}
                for bt in sc.get("beats") or []:
                    for ac in bt.get("actors") or []:
                        eid = ac.get("entity_id")
                        if eid in actor_pov:
                            ac.update(actor_pov[eid])
        scenes.extend(pack.get("new_redemption_scenes") or [])

    # Append Round 10-12 main branch scenes
    main_path = data_dir / "zetianji_scenes_batch3_main.json"
    if main_path.exists():
        scenes.extend(json.loads(main_path.read_text(encoding="utf-8")))

    return scenes


def main() -> None:
    parser = argparse.ArgumentParser(description="Upsert 8 verbatim-grounded seamless 3D scenes for zetianji_2072")
    parser.add_argument("--db", default="world_sandbox.db")
    parser.add_argument("--force", action="store_true", help="Force update existing scene records")
    args = parser.parse_args()

    sdk = WorldSandboxSDK(args.db)
    scenes = build_scenes()
    existing_by_branch: dict[str, dict[str, dict[str, Any]]] = {}
    for br in {"main", "redemption_apocalypse"}:
        existing_by_branch[br] = {
            s["scene_id"]: s for s in sdk.list_scenes(SANDBOX_ID, branch_id=br)
        }

    inserted = 0
    updated = 0
    skipped = 0
    for sc in scenes:
        br = sc["branch_id"]
        prev = existing_by_branch.get(br, {}).get(sc["scene_id"])
        if prev is not None and not args.force:
            if (
                prev.get("source_ref") == sc.get("source_ref")
                and prev.get("label") == sc.get("label")
                and prev.get("structures") == sc.get("structures")
                and prev.get("props") == sc.get("props")
                and prev.get("fields") == sc.get("fields")
                and prev.get("beats") == sc.get("beats")
            ):
                skipped += 1
                continue
        sdk.upsert_scene(SANDBOX_ID, sc, branch_id=br)
        if prev is None:
            inserted += 1
        else:
            updated += 1

    print(
        json.dumps(
            {
                "sandbox_id": SANDBOX_ID,
                "inserted": inserted,
                "updated": updated,
                "skipped": skipped,
                "total_defined": len(scenes),
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
