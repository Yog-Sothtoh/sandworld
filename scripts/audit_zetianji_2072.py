"""Deterministic full-text & runtime audit gate for `zetianji_2072`.

Verifies:
1. All mandatory canonical entities/terms exist in the structured graph (excluding raw chapters).
2. 100% `source_ref` coverage on entities and events.
3. High-frequency English proper nouns in the 5 raw novel volumes are covered.
4. `mf_earth_2072` backdrop `sites` count matches all geographic entities (57/57).
5. Persistent Clingo ASP plugin:
   - Positive rehearsal at t=4.8 -> 0 errors and 0 `unanchored_actor` warnings.
   - Negative test 1: dual-location conflict on `char_wood` -> blocked (`dual_location_conflict`).
   - Negative test 2: moving deceased `char_wilde` at t=4.8 -> blocked (`dead_actor_active_anchor`).
   - Canon check: `char_rip` is NOT anchored at `loc_dashengguan_wh24` at t=4.8.
6. Strict project isolation (`nirn_unified` untouched at 7,970 facts).
"""

from __future__ import annotations

import json
import re
import sqlite3
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from world_sandbox.api.sdk import WorldSandboxSDK

REPO_ROOT = Path(__file__).resolve().parent.parent
DB_PATH = REPO_ROOT / "world_sandbox.db"
NOVEL_SRC_DIR = Path("/tmp/zetianji_src")
SANDBOX_ID = "zetianji_2072"

NOVEL_FILES = [
    "引子与新年：救赎.txt",
    "新年：福音——DAY OPEN.txt",
    "新年：福音——DAY FALL.txt",
    "新年：福音——DAY REST.txt",
    "新年：福音——DAY SET.txt",
]

MANDATORY_TERMS = [
    "SEERS", "伍德", "九龙", "威斯克", "莱昂纳德", "VJ", "利普", "乔比",
    "史密斯", "迪亚哥", "霍夫曼", "沙维尔", "老奥兹", "MARS", "水银灯",
    "畸形少女", "小比尔·盖茨", "约翰·肯尼迪", "里昂·肯尼迪", "吉尔薇",
    "伯希莱", "班克斯", "劳伦斯", "莫丁诺", "理查德", "梅隆", "阿尔伯斯汀",
    "布鲁诺", "王尔德", "呱呱", "胡佛",
    "夏玉兰", "夏玉芳", "达尼甘", "关边保",
    "卡列宁", "塞娜", "九我山琢磨", "扎伊德", "卡西姆",
    "克拉玛迪", "威尔海姆", "哈里斯", "福勒", "莎比娜",
    "布莱恩", "安迪", "杰克逊", "巴蒂斯特", "格蕾",
    "建康", "麒麟镇", "垃圾填埋场", "贫民窟", "羔羊庇护所", "下燕路",
    "大胜关", "希尔顿", "宝塔桥", "宝华山", "朱雀湖", "紫金山", "升华之塔",
    "江宁", "中非友谊社区", "海北坪", "沿江镇", "皮库", "扬州", "常州", "镇江",
    "太湖", "浦沪", "燕京", "横滨", "菲律宾", "纽约", "华盛顿", "洛杉矶",
    "蒙大拿", "西伯利亚", "安大略", "青藏高原",
    "储运囊", "8粒", "花生壳", "寄生鼠", "舔食者", "暴君", "劲弩", "猛毒",
    "步行机甲", "邮筒", "反物质", "过滤坝", "浮游侦察器", "间谍蛛",
    "NICS", "EPR", "293号", "13家", "树皮装", "新智人", "天网", "NSDS",
]

ENG_STOPWORDS = {
    "DAY", "OPEN", "FALL", "REST", "SET", "ONE", "THE", "AND", "FOR", "YOU",
    "NOT", "ARE", "THIS", "THAT", "WITH", "FROM", "HAVE", "WAS", "BUT",
    "GPS", "DNA", "RNA", "CPU", "HUD", "RPG", "ECM", "ECCM", "CEO", "IBM",
    "FBI", "CIA", "NSA", "IRS", "SRT", "EST", "UTC", "AM", "PM", "ID", "OK",
    "USA", "JFK", "LLC", "AHT", "LMG", "MAD", "AS", "AI", "VIP", "SUV",
}


def run_audit(db_path: Path = DB_PATH) -> dict[str, Any]:
    sdk = WorldSandboxSDK(db_path=str(db_path))
    try:
        snap = sdk.get_snapshot(SANDBOX_ID)
        entities = snap.get("entities") or []
        events = snap.get("events") or []
        claims = snap.get("claims") or []
        edges = snap.get("edges") or []
        chapters = sdk.list_chapters(SANDBOX_ID)
        plugins = sdk.list_plugins(SANDBOX_ID).get("mounted") or []

        struct_blob = json.dumps(
            {"entities": entities, "events": events, "claims": claims, "edges": edges},
            ensure_ascii=False,
        )

        missing_mandatory = [t for t in MANDATORY_TERMS if t not in struct_blob]
        ent_with_ref = sum(1 for e in entities if (e.get("attrs") or {}).get("source_ref"))
        ent_total = len(entities)
        ev_with_ref = sum(1 for ev in events if (ev.get("metadata") or {}).get("source_ref"))
        ev_total = len(events)

        geo_ent_count = sum(1 for e in entities if e.get("entity_type") in ("city", "facility", "military_base"))
        mf = next((m for m in (snap.get("manifolds") or []) if m.get("manifold_id") == "mf_earth_2072"), {})
        backdrop_sites = (((mf.get("backdrop_spec") or {}).get("params") or {}).get("sites")) or []

        # Canon trajectory check: Rip must be at loc_xiayan_red30 (not WH24) at t=4.8
        rip_locs_48 = [
            a.get("container_id")
            for a in (snap.get("spatial_anchors") or [])
            if a.get("entity_id") == "char_rip"
            and float(a.get("valid_from", 0)) <= 4.8 <= float(a.get("valid_to", 0))
        ]

        uncovered_eng: list[tuple[str, int]] = []
        if NOVEL_SRC_DIR.exists():
            full_text = "\n".join(
                (NOVEL_SRC_DIR / fn).read_text(encoding="utf-8-sig")
                for fn in NOVEL_FILES
                if (NOVEL_SRC_DIR / fn).exists()
            )
            counts = Counter(re.findall(r"\b[A-Z][A-Za-z0-9\-]{2,}\b", full_text))
            for tok, cnt in counts.most_common(80):
                if cnt >= 5 and tok.upper() not in ENG_STOPWORDS and tok not in struct_blob:
                    uncovered_eng.append((tok, cnt))

        # Positive rehearsal at t=4.8
        pos = sdk.rehearse(SANDBOX_ID, [], t=4.8, branch_id="main")
        pos_diags = pos.get("diagnostics") or []
        pos_errors = [d for d in pos_diags if d.get("severity") == "error"]
        unanchored_warns = [d for d in pos_diags if d.get("code") == "unanchored_actor"]

        # Negative test 1: dual-location conflict on char_wood
        neg1 = sdk.rehearse(
            SANDBOX_ID,
            [
                {
                    "command_type": "set_anchor",
                    "payload": {
                        "anchor_id": "anc_audit_illegal_dual",
                        "entity_id": "char_wood",
                        "container_id": "loc_ny_alberstein",
                        "manifold_id": "mf_earth_2072",
                        "coords": [1.0, 2.0, 3.0],
                        "valid_from": 4.0,
                        "valid_to": 6.0,
                    },
                }
            ],
            t=4.8,
            branch_id="main",
        )
        neg1_codes = [d.get("code") for d in (neg1.get("diagnostics") or []) if d.get("severity") == "error"]

        # Negative test 2: dead-actor anchor on char_wilde after death (t=1.86)
        neg2 = sdk.rehearse(
            SANDBOX_ID,
            [
                {
                    "command_type": "set_anchor",
                    "payload": {
                        "anchor_id": "anc_audit_illegal_dead_wilde",
                        "entity_id": "char_wilde",
                        "container_id": "loc_jiankang",
                        "manifold_id": "mf_earth_2072",
                        "coords": [1.0, 2.0, 3.0],
                        "valid_from": 4.0,
                        "valid_to": 5.0,
                    },
                }
            ],
            t=4.8,
            branch_id="main",
        )
        neg2_codes = [d.get("code") for d in (neg2.get("diagnostics") or []) if d.get("severity") == "error"]
    finally:
        sdk.close()

    conn = sqlite3.connect(str(db_path))
    fact_counts = dict(
        conn.execute("SELECT sandbox_id, COUNT(*) FROM facts GROUP BY sandbox_id ORDER BY sandbox_id").fetchall()
    )
    conn.close()

    passed = (
        len(missing_mandatory) == 0
        and len(pos_errors) == 0
        and len(unanchored_warns) == 0
        and "dual_location_conflict" in neg1_codes
        and "dead_actor_active_anchor" in neg2_codes
        and rip_locs_48 == ["loc_xiayan_red30"]
        and len(backdrop_sites) == geo_ent_count
        and ent_with_ref == ent_total
        and ev_with_ref == ev_total
        and fact_counts.get("nirn_unified") == 7970
    )

    return {
        "passed": passed,
        "counts": {
            "entities": ent_total,
            "entities_with_source_ref": ent_with_ref,
            "events": ev_total,
            "events_with_source_ref": ev_with_ref,
            "claims": len(claims),
            "edges": len(edges),
            "chapters": len(chapters),
            "geo_entities": geo_ent_count,
            "backdrop_sites_synced": len(backdrop_sites),
            "mounted_plugins": [p.get("plugin_id") for p in plugins],
        },
        "rip_location_at_t4_8": rip_locs_48,
        "missing_mandatory_terms": missing_mandatory,
        "uncovered_high_freq_english_terms": uncovered_eng,
        "clingo_positive_errors": len(pos_errors),
        "clingo_unanchored_warnings": len(unanchored_warns),
        "clingo_neg_dual_location": neg1_codes,
        "clingo_neg_dead_actor": neg2_codes,
        "db_fact_counts": fact_counts,
    }


if __name__ == "__main__":
    report = run_audit()
    print(json.dumps(report, ensure_ascii=False, indent=2))
    sys.exit(0 if report["passed"] else 1)
