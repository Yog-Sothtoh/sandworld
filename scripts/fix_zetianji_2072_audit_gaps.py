#!/usr/bin/env python3
"""Repair script for zetianji_2072 deep-audit findings:
1. Assign all 20 unassigned events to their chapters & mark chapters SYNCED.
2. Retire duplicate edge edge_mem_char_vincent_bruno.
3. Backfill scale_frame_id on all 232 spatial_anchors currently set to None.
4. Connect orphan characters, factions, cities, military_bases, and mysteries with grounded edges.
"""

import json
import math
import sqlite3
from world_sandbox.api.sdk import WorldSandboxSDK

DB_PATH = "world_sandbox.db"
SANDBOX_ID = "zetianji_2072"

# Jiankang center coordinates in the Earth manifold
JIANKANG_XYZ = (-3.4701, 4.5119, -6.3129)


def dist3(a, b):
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


def infer_scale_frame(coords):
    if isinstance(coords, (list, tuple)) and len(coords) >= 3:
        d = dist3(coords, JIANKANG_XYZ)
        if d < 0.04:
            return "sf_jiankang_city"
        if d < 0.45:
            return "sf_east_china"
    return "sf_global_earth"


def load_active_records():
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
    active = load_active_records()
    entities = {rid: p for (k, rid), p in active.items() if k == "entities"}

    # --- FIX 1: Assign 20 unassigned events to chapters & set sync_status='SYNCED' ---
    chapter_event_additions = {
        "ch_01_day_open": [
            "ev_seers_lab_genesis",
            "ev_hudson_decoy_mars_lockdown",
            "ev_toybox3_jiulong_recruitment",
            "ev_puhu_hotel_nics_blackout",
            "ev_azoth_flight_departure",
            "ev_puhu_consulate_bruno_vehicles_lickers",
            "ev_puhu_binjiang_coercion_wilde_exec",
            "ev_maryland_mars36_13_competitors",
        ],
        "ch_02_day_fall": [
            "ev_wood_noon_toilet_swap_voice_1218",
            "ev_nuke_rejected_riot",
            "ev_jiulong_roadside_restaurant_massacre",
        ],
        "ch_03_day_rest": [
            "ev_wood_robbed_taiwan_gang_slum",
            "ev_124_websites_skynet_leak",
            "ev_fbi_rescue_boxilai_family",
            "ev_wesker_24h_gear_order_vj_call",
        ],
        "ch_04_day_set": [
            "ev_abel_base_shipment1_leonard_faint",
            "ev_redhouse_rip_breakfast_intel",
            "ev_capsule_found_chlorine",
            "ev_jiulong_maternity_hospital_massacre",
            "ev_heavy_gear_yangtze_smuggling",
        ],
    }

    chapters_updated = 0
    for (k, ch_id), ch in sorted(active.items()):
        if k != "chapters":
            continue
        existing_evs = list(ch.get("event_ids") or [])
        for ev_id in chapter_event_additions.get(ch_id, []):
            if ev_id not in existing_evs and ("events", ev_id) in active:
                existing_evs.append(ev_id)
        sdk.upsert_chapter(
            SANDBOX_ID,
            ch_id,
            title=ch.get("title", ""),
            summary=ch.get("summary", ""),
            order_key=ch.get("order_key"),
            world_time=ch.get("world_time"),
            branch_id=ch.get("branch_id", "main"),
            revision_id=ch.get("revision_id", "rev_0"),
            entity_ids=ch.get("entity_ids") or [],
            event_ids=existing_evs,
            content=ch.get("content", ""),
            metadata=ch.get("metadata") or {},
            sync_status="CLEAN",
            sync_order_structure=False,
        )
        chapters_updated += 1
    print(f"[FIX 1] Updated {chapters_updated} chapters (all events assigned, sync_status=CLEAN)")

    # --- FIX 2: Retire duplicate edge ---
    if ("edges", "edge_mem_char_vincent_bruno") in active:
        sdk.retire_record(
            SANDBOX_ID,
            "edges",
            "edge_mem_char_vincent_bruno",
            reason="Duplicate of edge_audit_01_char_vincent_bruno_fac_us_cia (which has full metadata & source_ref)",
        )
        print("[FIX 2] Retired duplicate edge edge_mem_char_vincent_bruno")
    else:
        print("[FIX 2] Duplicate edge already retired")

    # --- FIX 3: Backfill scale_frame_id on all spatial_anchors with None ---
    sf_counts = {"sf_jiankang_city": 0, "sf_east_china": 0, "sf_global_earth": 0}
    anchors_fixed = 0
    for (k, anc_id), anc in active.items():
        if k != "spatial_anchors":
            continue
        if anc.get("scale_frame_id") is not None:
            continue
        sf_id = infer_scale_frame(anc.get("coords"))
        sf_counts[sf_id] += 1
        payload = dict(anc)
        payload["scale_frame_id"] = sf_id
        sdk.set_anchor(SANDBOX_ID, anchor=payload)
        anchors_fixed += 1
    print(f"[FIX 3] Backfilled scale_frame_id on {anchors_fixed} spatial_anchors -> {sf_counts}")

    # --- FIX 4: Connect orphan characters, factions, cities, military bases, mysteries ---
    # Helper to find exact entity ID safely
    def first_existing(*candidates):
        for c in candidates:
            if c in entities:
                return c
        return None

    char_richard = first_existing("char_richard_bernadotte", "char_swedish_king", "char_bernadotte")
    char_vj = first_existing("char_vj", "char_vj_unknown")
    srt_xia1 = first_existing("srt_xia_yulan", "srt_xiayulan")
    srt_xia2 = first_existing("srt_xia_yufang", "srt_xiayufang")

    new_edges = [
        # 4 Orphan Characters
        ("edge_fix_abdullah_hoover", "diplomatic_visit", "char_abdullah_ii", "char_hoover", "politics",
         "圣诞期间访问查尼斯并获胡佛主席接见", "DAY OPEN L2007; DAY REST L2396"),
        ("edge_fix_helen_hilton_hotel", "stayed_at", "char_helen_hilton", "loc_jiankang_hilton", "spatial",
         "数日前入住建康希尔顿皇家套间举办派对导致套间被迫装修", "DAY REST L868-L872"),
        ("edge_fix_cornilo_leonard", "hostility_rumor", "char_antonio_cornilo", "char_leonard", "politics",
         "据传安东尼奥·科尼洛与其子系被莱昂纳德大舅子亲手斩首", "DAY FALL L1724"),
        ("edge_fix_wood_mother_kinship", "kinship", "char_wood_mother", "char_wood", "social",
         "伍德之母；伍德潜逃前致电劝其离家避难，12月23日遭查尼斯国安局搜寻", "DAY OPEN L348-L368, L2271"),

        # 8 Orphan Factions
        ("edge_fix_13_competitors_seers", "rivalry", "fac_13_ai_competitors", "char_seers", "faction",
         "13家秘密研发类SEERS项目的科技公司，天网事件后全部冷冻样本", "DAY OPEN L3231-L3283"),
        ("edge_fix_dragon_group_chines", "subordinate_to", "fac_dragon_group", "fac_chines_gov", "faction",
         "查尼斯军事委员会直属秘密特勤部门，派往建康狙击九龙的狙击手被利普清光", "DAY SET L584-L608"),
        ("edge_fix_anti_ai_aht", "hostility", "fac_anti_ai_groups", "fac_alberstein", "faction",
         "124家网站曝光天网内幕后，8家反AI激进组织扬言报复阿尔伯斯汀公司", "DAY REST L1860, L1992-L2000"),
        ("edge_fix_zi_ms_azoth", "predecessor_of", "fac_zi_military_services", "fac_azoth", "faction",
         "九龙原有PMC，后与莱昂纳德等人以其为基础组建全球最大PMC艾佐斯公司", "DAY OPEN L1727; DAY SET L1088"),
        ("edge_fix_zi_ms_jiulong", "founded_by", "fac_zi_military_services", "char_jiulong", "faction",
         "九龙创立的私人军事服务公司", "DAY OPEN L1727"),
        ("edge_fix_ng_us_gov", "subordinate_to", "fac_us_national_guard", "fac_us_gov", "faction",
         "受MARS 18号模块越级调动在哈德逊河启动IV级生物危害封锁", "DAY OPEN L488, L512"),
        ("edge_fix_ng_mars", "mobilized_by", "fac_us_national_guard", "char_mars", "faction",
         "MARS驱动国民警卫队动用60+运输机与24+船只封锁哈德逊河12小时", "DAY OPEN L976-L1108"),
        ("edge_fix_jk_mil_chines", "subordinate_to", "fac_chines_jiankang_military", "fac_chines_gov", "faction",
         "查尼斯建康军区，《救赎》线中于12月29日上午9时前全军覆没", "引子与救赎 L1622"),
        ("edge_fix_religious_chines", "subordinate_to", "fac_chines_religious_bureau", "fac_chines_gov", "faction",
         "查尼斯民宗局与宗教警察，负责建康宗教治安并配合主持死刑仪式", "DAY SET L708, L728"),
        ("edge_fix_religious_jiankang", "operates_in", "fac_chines_religious_bureau", "loc_jiankang", "spatial",
         "在建康市负责维护宗教治安", "DAY SET L708, L728"),
        ("edge_fix_paramount_us_gov", "tax_exempt_by", "fac_paramount", "fac_us_gov", "economy",
         "因联邦国税局班克斯宣布电影业免税而股价暴涨", "DAY REST L1232, L1708-L1712"),

        # 3 Orphan Cities (SRT outer perimeter points)
        ("edge_fix_yangzhou_srt", "deployment_point_for", "loc_yangzhou", "fac_azoth_srt", "spatial",
         "24日晨夏玉兰、夏玉芳驻守的SRT外围拦截点，7:59向建康收网", "DAY FALL L472"),
        ("edge_fix_changzhou_danigan", "deployment_point_for", "loc_changzhou", "srt_danigan", "spatial",
         "24日晨达尼甘驻守的SRT外围拦截点，7:59向建康收网", "DAY FALL L472"),
        ("edge_fix_zhenjiang_guan", "deployment_point_for", "loc_zhenjiang", "srt_guan_bianbao", "spatial",
         "24日晨关边保驻守点，纳入建康—镇江15000平方公里联合搜索圈", "DAY FALL L472, L792"),

        # 3 Orphan Military Bases
        ("edge_fix_tf38_us_gov", "operated_by", "loc_philippines_tf38", "fac_us_gov", "military",
         "美军第38航母战斗群部署点，对华东局势保持战略威慑", "DAY REST L2320"),
        ("edge_fix_abel_azoth", "logistics_hub_for", "loc_abel_air_base", "fac_azoth", "logistics",
         "25日下午艾佐斯首批反生化装备由此空军基地发往横滨再转运建康", "DAY SET L1008"),
        ("edge_fix_jk_mil_base_fac", "garrison_of", "loc_jiankang_military_region", "fac_chines_jiankang_military", "military",
         "建康军区防卫集群驻地，《救赎》线中阻击盖娅/SEERS扩张", "引子与救赎 L1622"),

        # 5 Mysteries linked to their core subjects
        ("edge_fix_m1_seers", "concerns", "mystery_m1", "char_seers", "mystery",
         "天网事件真实目的与13家竞品锁死假说", "DAY OPEN L3231-3298"),
        ("edge_fix_m1_comp", "concerns", "mystery_m1", "fac_13_ai_competitors", "mystery",
         "13家类SEERS竞品同步遭木马锁死", "DAY FALL L1952-1996"),
        ("edge_fix_m2_wood", "concerns", "mystery_m2", "char_wood", "mystery",
         "SEERS对伍德的情绪声波操控与水银灯被侵入疑云", "DAY FALL L900-984"),
        ("edge_fix_m3_chines", "concerns", "mystery_m3", "fac_chines_gov", "mystery",
         "查尼斯提前获知SEERS真相、舔食者部署点与九龙行踪之谜", "DAY OPEN L2271, L2723"),
        ("edge_fix_m4_wesker", "concerns", "mystery_m4", "char_wesker", "mystery",
         "威斯克无声通讯、莱昂纳德顺风耳与利普真实身份悬念", "DAY OPEN L1747, L2295"),
        ("edge_fix_m4_rip", "concerns", "mystery_m4", "char_rip", "mystery",
         "利普·范·温克尔的真实身份与心脏黑红粘液装置", "DAY SET L584, L1932"),
        ("edge_fix_m5_gaia", "concerns", "mystery_m5", "char_gaia_girl", "mystery",
         "《救赎》线盖娅与《福音》线时间线分叉及普罗维登斯残留地名", "引子与救赎 L310-318"),
    ]

    if char_richard:
        new_edges.append(
            ("edge_fix_paramount_richard", "owned_by", "fac_paramount", char_richard, "economy",
             "被瑞典国王理查德·贝纳多特收购以复兴古典真人电影", "DAY OPEN L3183")
        )
    if char_vj:
        new_edges.append(
            ("edge_fix_13_comp_vj", "targeted_by", "fac_13_ai_competitors", char_vj, "economy",
             "VJ试图收购13家竞品的类SEERS成品样本", "DAY SET L952, L1104")
        )
    if srt_xia1:
        new_edges.append(
            ("edge_fix_yangzhou_xiayulan", "deployment_point_for", "loc_yangzhou", srt_xia1, "spatial",
             "24日晨夏玉兰驻守扬州外围拦截点", "DAY FALL L472")
        )
    if srt_xia2:
        new_edges.append(
            ("edge_fix_yangzhou_xiayufang", "deployment_point_for", "loc_yangzhou", srt_xia2, "spatial",
             "24日晨夏玉芳驻守扬州外围拦截点", "DAY FALL L472")
        )

    edges_added = 0
    for eid, contract, src, dst, proj, summ, sref in new_edges:
        if src not in entities or dst not in entities:
            print(f"  [SKIP] {eid}: missing endpoint src={src in entities} dst={dst in entities}")
            continue
        sdk.add_edge(
            SANDBOX_ID,
            eid,
            contract,
            src,
            dst,
            projection=proj,
            valid_from=0.0,
            valid_to=12.0,
            metadata={"summary": summ, "source_ref": sref},
        )
        edges_added += 1
    print(f"[FIX 4] Added {edges_added} grounded edges connecting orphan entities")


if __name__ == "__main__":
    main()
