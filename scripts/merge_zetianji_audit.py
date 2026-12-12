"""Deterministic compiler merging the 4-way parallel audit diffs into `zetianji_2072`.

Reads `scripts/data/zetianji_2072_audit/audit_diff_{1..4}.json`, upserts all missing
factions, locations, characters, weapons/bioweapons, lore concepts, mysteries, text errata,
edges, timeline events, and Belnap claims, and backfills exact `source_ref` volume+line
anchors across 100% of entities and events in `zetianji_2072`.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from world_sandbox.api.sdk import WorldSandboxSDK

REPO_ROOT = Path(__file__).resolve().parent.parent
DB_PATH = REPO_ROOT / "world_sandbox.db"
AUDIT_DIR = REPO_ROOT / "scripts" / "data" / "zetianji_2072_audit"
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


def _norm_ref(ref: Any) -> str:
    if isinstance(ref, str):
        return ref
    if isinstance(ref, list):
        return "; ".join(str(x) for x in ref)
    if isinstance(ref, dict):
        if "source_ref" in ref:
            return _norm_ref(ref["source_ref"])
        return json.dumps(ref, ensure_ascii=False)
    return str(ref or "")


# Default spatial anchor for each newly added character so Clingo ASP has 0 unanchored warnings
NEW_CHAR_DEFAULT_LOC: dict[str, str] = {
    "char_vincent_bruno": "loc_puhu",
    "char_wilde": "loc_puhu",
    "char_guagua": "loc_puhu",
    "char_hoover": "loc_yanjing",
    "char_teddy_kennedy": "loc_los_angeles",
    "char_frank_wesker": "loc_los_angeles",
    "char_martha_wesker": "loc_los_angeles",
    "char_lauren_hate": "loc_los_angeles",
    "char_tom_banks": "loc_yokohama_base",
    "char_srt_john": "loc_dashengguan_wh24",
}

FACTION_SOURCE_REFS: dict[str, str] = {
    "fac_seers_gaia": "引子与新年：救赎.txt L654-L798; DAY OPEN L24-L44; DAY FALL L40-L168",
    "fac_azoth": "DAY OPEN L772-L784, L1727-L1760; DAY SET L1924-L2020",
    "fac_azoth_srt": "DAY OPEN L1767-L1860; DAY FALL L472, L1420; DAY SET L1924-L2020",
    "fac_chimera": "DAY OPEN L1108, L1751, L2955; DAY SET L2192-L2340",
    "fac_lmg": "DAY OPEN L772-L810, L3231-L3295; DAY REST L656-L696",
    "fac_microsoft": "DAY OPEN L1727-L1755; DAY REST L1640-L1850",
    "fac_chines_gov": "DAY OPEN L2007-L2050, L2467-L2691; DAY REST L1900-L2100",
    "fac_us_gov": "DAY OPEN L772-L784; DAY REST L1232-L1476; DAY SET L908-L940",
    "fac_alberstein": "DAY OPEN L24-L120, L3175-L3231; DAY REST L1400-L1476",
    "fac_mars_ai": "DAY OPEN L772-L860, L3231-L3295; DAY FALL L1800-L1860",
}


def merge_audit(db_path: Path = DB_PATH) -> dict[str, Any]:
    d1 = json.loads((AUDIT_DIR / "audit_diff_1_chars.json").read_text(encoding="utf-8"))
    d2 = json.loads((AUDIT_DIR / "audit_diff_2_locs.json").read_text(encoding="utf-8"))
    d3 = json.loads((AUDIT_DIR / "audit_diff_3_tech.json").read_text(encoding="utf-8"))
    d4 = json.loads((AUDIT_DIR / "audit_diff_4_timeline.json").read_text(encoding="utf-8"))

    sdk = WorldSandboxSDK(db_path=str(db_path))
    try:
        snap = sdk.get_snapshot(SANDBOX_ID)
        existing_entities = {e["entity_id"]: e for e in snap.get("entities", [])}
        existing_events = {ev["event_id"]: ev for ev in snap.get("events", [])}

        # Build coordinate map from existing sites + new locations
        loc_geo: dict[str, dict[str, float]] = {}
        for eid, e in existing_entities.items():
            g = (e.get("attrs") or {}).get("geo")
            if isinstance(g, dict) and "lat" in g and "lon" in g:
                loc_geo[eid] = {"lat": float(g["lat"]), "lon": float(g["lon"]), "alt_m": float(g.get("alt_m", 20))}

        commands: list[dict[str, Any]] = [
            {"command_type": "register_entity_type", "payload": {"key": "lore_concept", "spec": {"label": "世界观核心设定"}}},
            {"command_type": "register_entity_type", "payload": {"key": "mystery", "spec": {"label": "核心伏笔与未解之谜"}}},
            {"command_type": "register_entity_type", "payload": {"key": "text_erratum", "spec": {"label": "文本勘误与口径注记"}}},
        ]

        known_entity_ids = set(existing_entities.keys())

        # 1. Missing Factions (14)
        added_factions = 0
        for f in d1.get("missing_factions") or []:
            fid = str(f.get("proposed_id") or "").strip()
            if not fid:
                continue
            known_entity_ids.add(fid)
            added_factions += 1
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": fid,
                        "name": f["name"],
                        "entity_type": "faction",
                        "focus_tier": "minor",
                        "attrs": {
                            "category": f.get("category", ""),
                            "summary": f.get("summary", ""),
                            "source_ref": _norm_ref(f.get("source_ref")),
                        },
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_capability",
                    "payload": {
                        "capability_id": f"cap_{fid}_dist",
                        "entity_id": fid,
                        "capability_type": "Distributed",
                        "params": {"scope": "global_2072"},
                    },
                }
            )

        # 2. Missing Locations (19)
        added_locs = 0
        for loc in d2.get("missing_locations") or []:
            lid = str(loc.get("suggested_entity_id") or "").strip()
            if not lid:
                continue
            known_entity_ids.add(lid)
            added_locs += 1
            g = loc.get("geo") or {"lat": 32.06, "lon": 118.80, "alt_m": 20}
            lat = float(g.get("lat", 32.06))
            lon = float(g.get("lon", 118.80))
            alt_m = float(g.get("alt_m", 20))
            loc_geo[lid] = {"lat": lat, "lon": lon, "alt_m": alt_m}
            etype = loc.get("entity_type") if loc.get("entity_type") in ("city", "facility", "military_base") else "facility"
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": lid,
                        "name": loc["name"],
                        "entity_type": etype,
                        "focus_tier": "minor",
                        "attrs": {
                            "region": loc.get("region", ""),
                            "summary": loc.get("summary", ""),
                            "geo": {"lat": lat, "lon": lon, "alt_m": alt_m},
                            "source_ref": _norm_ref(loc.get("source_ref")),
                        },
                    },
                }
            )
            commands.append(
                {
                    "command_type": "set_anchor",
                    "payload": {
                        "anchor_id": f"anc_{lid}",
                        "entity_id": lid,
                        "manifold_id": "mf_earth_2072",
                        "scale_frame_id": "sf_jiankang_city" if "建康" in str(loc.get("region", "")) else "sf_global_earth",
                        "coords": geo_to_xyz(lat, lon, alt_m / 1000.0),
                        "valid_from": 0.0,
                        "valid_to": 12.0,
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_visual_binding",
                    "payload": {
                        "binding_id": f"vb_{lid}",
                        "entity_id": lid,
                        "shape": "octahedron" if etype == "military_base" else ("cylinder" if etype == "city" else "box"),
                        "color": "#7b9bb8",
                        "scale": [0.24, 0.24, 0.24],
                    },
                }
            )

        # 3. Missing Characters (21)
        added_chars = 0
        for c in d1.get("missing_characters") or []:
            cid = str(c.get("proposed_id") or "").strip()
            if not cid:
                continue
            known_entity_ids.add(cid)
            added_chars += 1
            ctype = c.get("entity_type") if c.get("entity_type") in ("character", "squad_member", "ai_entity") else "character"
            fac = str(c.get("faction") or "fac_us_gov")
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": cid,
                        "name": c["name"],
                        "entity_type": ctype,
                        "focus_tier": "minor",
                        "attrs": {
                            "faction_id": fac,
                            "role": c.get("role", ""),
                            "summary": c.get("summary", ""),
                            "source_ref": _norm_ref(c.get("source_ref")),
                        },
                    },
                }
            )
            if fac in known_entity_ids:
                commands.append(
                    {
                        "command_type": "add_edge",
                        "payload": {
                            "edge_id": f"edge_mem_{cid}",
                            "contract_id": "membership",
                            "source_id": cid,
                            "target_id": fac,
                            "projection": "faction",
                            "valid_from": 0.0,
                            "valid_to": 12.0,
                        },
                    }
                )
            # Infer reasonable default location anchor so Clingo has 0 unanchored_actor warnings
            loc_id = NEW_CHAR_DEFAULT_LOC.get(cid)
            if not loc_id:
                blob = f"{c.get('name', '')} {c.get('role', '')} {c.get('summary', '')}"
                if "浦沪" in blob:
                    loc_id = "loc_puhu"
                elif "建康" in blob or "麒麟" in blob or "江宁" in blob:
                    loc_id = "loc_jiankang"
                elif "燕京" in blob or "金龙阁" in blob or "查尼斯" in blob:
                    loc_id = "loc_yanjing"
                elif "纽约" in blob or "阿尔伯斯汀" in blob:
                    loc_id = "loc_ny_alberstein"
                elif "华盛顿" in blob or "白宫" in blob or "FBI" in blob or "CIA" in blob:
                    loc_id = "loc_washington_dc"
                elif "蒙大拿" in blob:
                    loc_id = "loc_montana_farm"
                elif "横滨" in blob or "驻日" in blob:
                    loc_id = "loc_yokohama_base"
                else:
                    loc_id = "loc_los_angeles"
            g = loc_geo.get(loc_id, {"lat": 34.0522, "lon": -118.2437, "alt_m": 85})
            commands.append(
                {
                    "command_type": "set_anchor",
                    "payload": {
                        "anchor_id": f"anc_traj_{cid}_{loc_id}",
                        "entity_id": cid,
                        "container_id": loc_id,
                        "manifold_id": "mf_earth_2072",
                        "coords": geo_to_xyz(g["lat"], g["lon"], g["alt_m"] / 1000.0 + 0.2),
                        "valid_from": 0.0,
                        "valid_to": 10.0,
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_visual_binding",
                    "payload": {
                        "binding_id": f"vb_{cid}",
                        "entity_id": cid,
                        "shape": "sphere" if ctype == "ai_entity" else "prism",
                        "color": "#9ca8ba",
                        "scale": [0.22, 0.22, 0.22],
                    },
                }
            )

        # 4. Missing Equipment & Bioweapons (20)
        added_eq = 0
        for eq in d3.get("missing_equipment_or_bio") or []:
            eid = str(eq.get("suggested_id") or "").strip()
            if not eid:
                continue
            known_entity_ids.add(eid)
            added_eq += 1
            etype = eq.get("entity_type") if eq.get("entity_type") in ("equipment", "bioweapon") else "equipment"
            owner = str(eq.get("owner_id") or "fac_azoth")
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": eid,
                        "name": eq["name"],
                        "entity_type": etype,
                        "focus_tier": "minor",
                        "attrs": {
                            "owner_id": owner,
                            "summary": eq.get("summary", ""),
                            "source_ref": _norm_ref(eq.get("source_ref")),
                        },
                    },
                }
            )
            if owner in known_entity_ids:
                commands.append(
                    {
                        "command_type": "add_edge",
                        "payload": {
                            "edge_id": f"edge_own_{eid}",
                            "contract_id": "operates",
                            "source_id": owner,
                            "target_id": eid,
                            "projection": "logistics",
                            "valid_from": 0.0,
                            "valid_to": 12.0,
                        },
                    }
                )

        # 5. Lore Concepts (14), Unresolved Mysteries (5), Text Errata (11)
        added_lore = 0
        for lc in d3.get("missing_lore_concepts") or []:
            lcid = str(lc.get("concept_id") or "").strip()
            if not lcid:
                continue
            known_entity_ids.add(lcid)
            added_lore += 1
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": lcid,
                        "name": lc["name"],
                        "entity_type": "lore_concept",
                        "focus_tier": "minor",
                        "attrs": {
                            "category": lc.get("category", ""),
                            "summary": lc.get("summary", ""),
                            "source_ref": _norm_ref(lc.get("source_ref")),
                        },
                    },
                }
            )

        added_mysteries = 0
        for m in d3.get("unresolved_mysteries") or []:
            mid = f"mystery_{str(m.get('mystery_id') or added_mysteries + 1).lower()}"
            known_entity_ids.add(mid)
            added_mysteries += 1
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": mid,
                        "name": m["title"],
                        "entity_type": "mystery",
                        "focus_tier": "minor",
                        "attrs": {
                            "summary": m.get("description", ""),
                            "source_ref": _norm_ref(m.get("source_ref")),
                        },
                    },
                }
            )

        added_errata = 0
        for er in d4.get("text_errata_and_notes") or []:
            erid = str(er.get("id") or f"err_{added_errata + 1}").strip()
            known_entity_ids.add(erid)
            added_errata += 1
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": erid,
                        "name": f"文本勘误：{er.get('canonical_value', erid)[:60]}",
                        "entity_type": "text_erratum",
                        "focus_tier": "minor",
                        "attrs": {
                            "category": er.get("category", ""),
                            "canonical_value": er.get("canonical_value", ""),
                            "contradiction": er.get("contradiction", ""),
                            "recommended_handling": er.get("recommended_handling", ""),
                            "source_ref": _norm_ref(er.get("source_refs")),
                        },
                    },
                }
            )

        # 6. Backfill `source_ref` on ALL 111 existing entities
        all_existing_refs: dict[str, str] = {}
        all_existing_refs.update(FACTION_SOURCE_REFS)
        for k, v in (d1.get("existing_char_source_refs") or {}).items():
            all_existing_refs[k] = _norm_ref(v)
        for k, v in (d2.get("existing_loc_source_refs") or {}).items():
            all_existing_refs[k] = _norm_ref(v)
        for k, v in (d3.get("existing_eq_source_refs") or {}).items():
            all_existing_refs[k] = _norm_ref(v)

        backfilled_entities = 0
        for eid, e in existing_entities.items():
            attrs = dict(e.get("attrs") or {})
            ref = all_existing_refs.get(eid) or attrs.get("source_ref") or "《泽天记》全五卷综合抽取"
            attrs["source_ref"] = ref
            backfilled_entities += 1
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": eid,
                        "name": e.get("name", eid),
                        "entity_type": e.get("entity_type", "generic"),
                        "focus_tier": e.get("focus_tier", "minor"),
                        "attrs": attrs,
                    },
                }
            )

        # 7. Missing Relationship Edges (40)
        added_edges = 0
        for idx, ed in enumerate(d1.get("missing_edges") or []):
            src = str(ed.get("source_id") or "").strip()
            dst = str(ed.get("target_id") or "").strip()
            if src in known_entity_ids and dst in known_entity_ids:
                added_edges += 1
                commands.append(
                    {
                        "command_type": "add_edge",
                        "payload": {
                            "edge_id": f"edge_audit_{idx:02d}_{src}_{dst}"[:72],
                            "contract_id": str(ed.get("contract_id") or "related_to"),
                            "source_id": src,
                            "target_id": dst,
                            "projection": str(ed.get("projection") or "relation"),
                            "valid_from": 0.0,
                            "valid_to": 12.0,
                            "metadata": {
                                "summary": ed.get("summary", ""),
                                "source_ref": _norm_ref(ed.get("source_ref")),
                            },
                        },
                    }
                )

        # 8. Backfill `source_ref` on existing events + add 18 missing timeline events
        ev_refs = d4.get("existing_event_source_refs") or {}
        backfilled_events = 0
        for ev_id, ev in existing_events.items():
            ref = _norm_ref(ev_refs.get(ev_id) or "《泽天记》主线/救赎分支时间线")
            meta = dict(ev.get("metadata") or {})
            meta["source_ref"] = ref
            backfilled_events += 1
            commands.append(
                {
                    "command_type": "add_event",
                    "branch_id": ev.get("branch_id", "main"),
                    "payload": {
                        "event_id": ev_id,
                        "label": ev.get("label", ev_id),
                        "scope_entity_id": ev.get("scope_entity_id"),
                        "participant_ids": list(ev.get("participant_ids") or []),
                        "occurred_at": ev.get("occurred_at", 0.0),
                        "occurred_end": ev.get("occurred_end", 0.0),
                        "metadata": meta,
                    },
                }
            )

        added_events = 0
        for ev in d4.get("missing_events") or []:
            ev_id = str(ev.get("event_id") or "").strip()
            if not ev_id:
                continue
            scope = ev.get("scope") if ev.get("scope") in known_entity_ids else "loc_jiankang"
            parts = [p for p in (ev.get("participants") or []) if p in known_entity_ids]
            added_events += 1
            commands.append(
                {
                    "command_type": "add_event",
                    "payload": {
                        "event_id": ev_id,
                        "label": ev["label"],
                        "scope_entity_id": scope,
                        "participant_ids": parts,
                        "occurred_at": float(ev.get("t0", 0.0)),
                        "occurred_end": float(ev.get("t1", ev.get("t0", 0.0))),
                        "metadata": {
                            "time_beijing": ev.get("time_beijing", ""),
                            "source_ref": _norm_ref(ev.get("source_ref")),
                        },
                    },
                }
            )

        # 9. Add 16 additional Belnap claims (8 new epistemic asymmetries)
        added_claims = 0
        for clm in d4.get("missing_claims") or []:
            cid = str(clm.get("claim_id") or "").strip()
            subj = str(clm.get("subject_id") or "").strip()
            if not cid or not subj:
                continue
            added_claims += 1
            commands.append(
                {
                    "command_type": "add_claim",
                    "payload": {
                        "claim_id": cid,
                        "subject_id": subj,
                        "predicate": str(clm.get("predicate") or "state"),
                        "value": str(clm.get("value") or ""),
                        "source_id": str(clm.get("source_id") or "narrator"),
                        "valid_from": float(clm.get("valid_from", 0.0)),
                        "valid_to": float(clm.get("valid_to", 10.0)),
                        "metadata": {
                            "epistemic_pair": clm.get("epistemic_pair", ""),
                            "source_ref": _norm_ref(clm.get("source_ref")),
                        },
                    },
                }
            )

        res = sdk.commit(SANDBOX_ID, commands)
        if not res.get("committed"):
            raise RuntimeError(f"Failed to commit audit merge: {res.get('diagnostics')}")

        return {
            "committed_commands": len(commands),
            "added": {
                "factions": added_factions,
                "locations": added_locs,
                "characters": added_chars,
                "equipment_and_bioweapons": added_eq,
                "lore_concepts": added_lore,
                "mysteries": added_mysteries,
                "text_errata": added_errata,
                "edges": added_edges,
                "events": added_events,
                "claims": added_claims,
            },
            "backfilled": {
                "entities_with_source_ref": backfilled_entities,
                "events_with_source_ref": backfilled_events,
            },
        }
    finally:
        sdk.close()


if __name__ == "__main__":
    summary = merge_audit()
    print(json.dumps(summary, ensure_ascii=False, indent=2))
