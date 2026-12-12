"""Build & enrich the standalone `zetianji_2072` Earth sandbox project in `world_sandbox.db`.

Strictly isolated from existing projects (such as `nirn_unified`) by `sandbox_id`.
Uses the opt-in `cesium_earth` real-Earth backdrop (no abstract cosmology orrery),
real WGS84 coordinates across East Asia and North America, dual narrative branches
(`main` for DAY OPEN/FALL/REST/SET/BREAK and `redemption_apocalypse` for the 7-day
Pink Earth prologue branch), fine-grained entities (38 sites, 10 factions, 28 core/
secondary characters & AI, all 19 Azoth SRT squad members, 16 weapons/tech/bioweapons),
all 8 Belnap epistemic asymmetries, all 5+1 novel chapter manuscripts, and a
persistently mounted declarative Clingo ASP plugin (`zetianji_2072_asp`).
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
NOVEL_SRC_DIR = Path("/tmp/zetianji_src")
SANDBOX_ID = "zetianji_2072"
EARTH_RADIUS = 8.5


def geo_to_xyz(lat_deg: float, lon_deg: float, alt_km: float = 0.0, radius: float = EARTH_RADIUS) -> list[float]:
    """Convert WGS84-like (lat, lon, alt_km) to 3D Cartesian coordinates on the sandbox globe."""
    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg)
    r = radius + (alt_km / 6371.0) * radius * 2.5
    x = r * math.cos(lat) * math.cos(lon)
    y = r * math.sin(lat)
    z = -r * math.cos(lat) * math.sin(lon)
    return [round(x, 4), round(y, 4), round(z, 4)]


# ---------------------------------------------------------------------------
# 1. Geographic Sites & Facilities (38 real-Earth WGS84 locations)
# ---------------------------------------------------------------------------
SITES: list[dict[str, Any]] = [
    # --- Core Theater: Jiankang (Nanjing prototype, Chines) ---
    {
        "id": "loc_jiankang",
        "name": "建康市（华东主战场）",
        "type": "city",
        "tier": "protagonist",
        "lat": 32.0603,
        "lon": 118.7969,
        "alt_m": 25,
        "color": "#e05a3f",
        "scale": [0.55, 0.55, 0.55],
        "region": "查尼斯·华东·江苏",
        "summary": "2072年“新年：福音”行动核心主战场（原型南京），覆盖紫金山、朱雀湖、麒麟镇及长江过滤防线。",
    },
    {
        "id": "loc_qilin_landfill",
        "name": "麒麟镇特大垃圾填埋场",
        "type": "facility",
        "tier": "protagonist",
        "lat": 32.0120,
        "lon": 118.9420,
        "alt_m": 30,
        "color": "#ff3b5c",
        "scale": [0.42, 0.42, 0.42],
        "region": "查尼斯·建康市江宁区东部",
        "summary": "SEERS本体储运囊被伍德丢弃后的最终流向地；24日19时前SEERS以“生物死灵术”蚀穿玻璃钢逃逸。",
    },
    {
        "id": "loc_qilin_slum",
        "name": "麒麟镇北面贫民窟（4楼出租屋）",
        "type": "facility",
        "tier": "major",
        "lat": 32.0205,
        "lon": 118.9425,
        "alt_m": 28,
        "color": "#d99b38",
        "scale": [0.34, 0.34, 0.34],
        "region": "查尼斯·建康市麒麟镇以东",
        "summary": "伍德25—26日高烧藏身地；26日傍晚遭查尼斯军警与“邮筒”以登革热名义封锁并喷射氯气。",
    },
    {
        "id": "loc_qilin_industrial",
        "name": "麒麟镇工业园区",
        "type": "facility",
        "tier": "major",
        "lat": 32.0250,
        "lon": 118.9200,
        "alt_m": 25,
        "color": "#b87a4a",
        "scale": [0.34, 0.34, 0.34],
        "region": "查尼斯·建康市紫金山以东6公里",
        "summary": "伍德23日晚抵建康后首个落脚区与SEERS初期投放走廊。",
    },
    {
        "id": "loc_sino_africa_10",
        "name": "中非友谊社区10号（徐家边）",
        "type": "facility",
        "tier": "minor",
        "lat": 32.0200,
        "lon": 118.9650,
        "alt_m": 26,
        "color": "#c98b5b",
        "scale": [0.26, 0.26, 0.26],
        "region": "查尼斯·建康市麒麟镇以东2公里",
        "summary": "麒麟镇垃圾场以东约2公里的聚居区，处于SEERS寄生鼠扩散首波辐射圈内。",
    },
    {
        "id": "loc_jiangning",
        "name": "江宁区（城乡结合部/菜市场/长途站）",
        "type": "facility",
        "tier": "major",
        "lat": 31.9520,
        "lon": 118.8400,
        "alt_m": 22,
        "color": "#d47d4e",
        "scale": [0.32, 0.32, 0.32],
        "region": "查尼斯·建康市南部",
        "summary": "24日伍德投放第4、5粒SEERS种子与两次更换培养基的NICS死角区；当晚因九龙杀害3名美裔黑人爆发暴动。",
    },
    {
        "id": "loc_lamb_shelter",
        "name": "羔羊庇护所（建康理工附近教堂）",
        "type": "facility",
        "tier": "major",
        "lat": 32.0280,
        "lon": 118.8560,
        "alt_m": 35,
        "color": "#e6c97a",
        "scale": [0.34, 0.34, 0.34],
        "region": "查尼斯·建康市紫金山南麓",
        "summary": "沙维尔修女创办的庇护所；伍德24日晚发烧避难处，25日晨误将护驾贵人的警车当成抓捕队而惊逃。",
    },
    {
        "id": "loc_zijinshan",
        "name": "紫金山",
        "type": "facility",
        "tier": "minor",
        "lat": 32.0710,
        "lon": 118.8490,
        "alt_m": 448,
        "color": "#619168",
        "scale": [0.32, 0.32, 0.32],
        "region": "查尼斯·建康市东部",
        "summary": "建康地理制高点；25日因“贵人”慰问活动引发周边大规模警力封锁，间接惊走教堂中的伍德。",
    },
    {
        "id": "loc_ascension_tower",
        "name": "升华之塔",
        "type": "facility",
        "tier": "minor",
        "lat": 32.0500,
        "lon": 118.7400,
        "alt_m": 320,
        "color": "#94a6c2",
        "scale": [0.28, 0.28, 0.28],
        "region": "查尼斯·建康市西端",
        "summary": "建康市西端地标摩天建筑，市区高空侦察与无线电中继视野参考点。",
    },
    {
        "id": "loc_zhuque_lake",
        "name": "朱雀湖（原型玄武湖）",
        "type": "facility",
        "tier": "minor",
        "lat": 32.0730,
        "lon": 118.7950,
        "alt_m": 15,
        "color": "#3d9ec4",
        "scale": [0.30, 0.30, 0.30],
        "region": "查尼斯·建康市中心偏北",
        "summary": "25日被纳入水体生物隔离封锁范围；26日史密斯在朱雀湖上空从直升机抢先跳机脱身。",
    },
    {
        "id": "loc_xiayan_hq",
        "name": "下燕路临江停车场（美查联合临时指挥部）",
        "type": "military_base",
        "tier": "major",
        "lat": 32.1100,
        "lon": 118.7600,
        "alt_m": 20,
        "color": "#4f86c6",
        "scale": [0.38, 0.38, 0.38],
        "region": "查尼斯·建康市下关/燕子矶沿江",
        "summary": "美查联合行动临时指挥部；九龙、史密斯、迪亚哥、霍夫曼在此汇合。",
    },
    {
        "id": "loc_xiayan_red30",
        "name": "下燕路赭红色楼房30楼民居",
        "type": "facility",
        "tier": "minor",
        "lat": 32.1100,
        "lon": 118.7580,
        "alt_m": 105,
        "color": "#b34d7a",
        "scale": [0.26, 0.26, 0.26],
        "region": "查尼斯·建康市下燕路（指挥部7点钟方向）",
        "summary": "利普·范·温克尔在建康期间的隐蔽观察点，俯瞰下燕路美查联合临时指挥部。",
    },
    {
        "id": "loc_dashengguan_wh24",
        "name": "大胜关24号仓库",
        "type": "facility",
        "tier": "major",
        "lat": 31.9650,
        "lon": 118.6350,
        "alt_m": 15,
        "color": "#7c5cbf",
        "scale": [0.36, 0.36, 0.36],
        "region": "查尼斯·建康市西南部大胜关",
        "summary": "26日18:50艾佐斯SRT全员集结点，配发首批反生化装备，威斯克下达27日18:30撤退死线。",
    },
    {
        "id": "loc_jiankang_hilton",
        "name": "建康希尔顿酒店",
        "type": "facility",
        "tier": "minor",
        "lat": 32.0820,
        "lon": 118.8200,
        "alt_m": 40,
        "color": "#8ba8c4",
        "scale": [0.28, 0.28, 0.28],
        "region": "查尼斯·建康市紫金山西北面",
        "summary": "九龙25日休整并会见史密斯与迪亚哥、打飞史密斯半耳的场所。",
    },
    {
        "id": "loc_baotaqiao",
        "name": "宝塔桥公园",
        "type": "facility",
        "tier": "minor",
        "lat": 32.1050,
        "lon": 118.7510,
        "alt_m": 20,
        "color": "#a85a6a",
        "scale": [0.28, 0.28, 0.28],
        "region": "查尼斯·建康市鼓楼区西北部",
        "summary": "26日13:20公开电锯斩首九龙替罪羊现场；九龙目击SEERS寄生鼠并8秒反杀“伯希莱之剑”8人伏击。",
    },
    {
        "id": "loc_yangtze_dam",
        "name": "长江建康段智能材料过滤坝",
        "type": "facility",
        "tier": "major",
        "lat": 32.1000,
        "lon": 118.7500,
        "alt_m": 10,
        "color": "#2ea3b8",
        "scale": [0.34, 0.34, 0.34],
        "region": "查尼斯·长江建康段",
        "summary": "24日20时前美方空运智能材料架设的4层（25日增至8层）水体过滤坝，试图拦截SEERS沿长江入海。",
    },
    {
        "id": "loc_baohuashan",
        "name": "宝华山森林公园",
        "type": "facility",
        "tier": "minor",
        "lat": 32.1250,
        "lon": 119.0920,
        "alt_m": 180,
        "color": "#5f8c68",
        "scale": [0.28, 0.28, 0.28],
        "region": "查尼斯·建康东郊/句容交界",
        "summary": "25日九龙在此击杀袭扰者并割肉胁迫伯希莱撤销通缉。",
    },
    # --- 4 Additional Capsule Search Sites (from Rip's 5-site list) ---
    {
        "id": "loc_haibeiping_dock",
        "name": "海北坪码头（储运囊排查点#2）",
        "type": "facility",
        "tier": "minor",
        "lat": 32.0900,
        "lon": 118.7400,
        "alt_m": 12,
        "color": "#6c879e",
        "scale": [0.24, 0.24, 0.24],
        "region": "查尼斯·建康市沿江",
        "summary": "利普提供的5处SEERS储运囊重点排查点之一。",
    },
    {
        "id": "loc_zijinshan_transfer",
        "name": "紫金山垃圾中转站（储运囊排查点#3）",
        "type": "facility",
        "tier": "minor",
        "lat": 32.0600,
        "lon": 118.8600,
        "alt_m": 45,
        "color": "#6c879e",
        "scale": [0.24, 0.24, 0.24],
        "region": "查尼斯·建康市紫金山周边",
        "summary": "利普提供的5处SEERS储运囊重点排查点之一。",
    },
    {
        "id": "loc_yanjiang_dump",
        "name": "沿江镇垃圾场（储运囊排查点#4）",
        "type": "facility",
        "tier": "minor",
        "lat": 32.1500,
        "lon": 118.7100,
        "alt_m": 18,
        "color": "#6c879e",
        "scale": [0.24, 0.24, 0.24],
        "region": "查尼斯·建康市江北沿江镇",
        "summary": "利普提供的5处SEERS储运囊重点排查点之一。",
    },
    {
        "id": "loc_piku_dump",
        "name": "皮库垃圾场（储运囊排查点#5）",
        "type": "facility",
        "tier": "minor",
        "lat": 32.0000,
        "lon": 118.8800,
        "alt_m": 24,
        "color": "#6c879e",
        "scale": [0.24, 0.24, 0.24],
        "region": "查尼斯·建康市南郊",
        "summary": "利普提供的5处SEERS储运囊重点排查点之一。",
    },
    # --- East China Perimeter & Capital (Chines) ---
    {
        "id": "loc_yangzhou",
        "name": "扬州市（SRT外围部署点）",
        "type": "city",
        "tier": "minor",
        "lat": 32.3900,
        "lon": 119.4100,
        "alt_m": 15,
        "color": "#9478a8",
        "scale": [0.30, 0.30, 0.30],
        "region": "查尼斯·江苏",
        "summary": "24日晨夏玉兰、夏玉芳驻守的外围拦截点，7:59奉命向建康收网。",
    },
    {
        "id": "loc_changzhou",
        "name": "常州市（SRT外围部署点）",
        "type": "city",
        "tier": "minor",
        "lat": 31.8100,
        "lon": 119.9700,
        "alt_m": 15,
        "color": "#9478a8",
        "scale": [0.30, 0.30, 0.30],
        "region": "查尼斯·江苏",
        "summary": "24日晨达尼甘驻守的外围拦截点，7:59奉命向建康收网。",
    },
    {
        "id": "loc_zhenjiang",
        "name": "镇江市丹徒区（SRT外围部署点）",
        "type": "city",
        "tier": "minor",
        "lat": 32.1900,
        "lon": 119.4300,
        "alt_m": 18,
        "color": "#9478a8",
        "scale": [0.30, 0.30, 0.30],
        "region": "查尼斯·江苏",
        "summary": "24日晨关边保驻守点，纳入建康—镇江15000平方公里联合搜索圈。",
    },
    {
        "id": "loc_taihu",
        "name": "太湖水体隔离区",
        "type": "facility",
        "tier": "minor",
        "lat": 31.2000,
        "lon": 120.2000,
        "alt_m": 5,
        "color": "#2ea3b8",
        "scale": [0.30, 0.30, 0.30],
        "region": "查尼斯·华东",
        "summary": "25日纳入美查水体生物封锁体系的华东大型湖泊防线。",
    },
    {
        "id": "loc_puhu",
        "name": "浦沪市（浦东机场/美领馆/NICS节点）",
        "type": "city",
        "tier": "major",
        "lat": 31.2304,
        "lon": 121.4737,
        "alt_m": 15,
        "color": "#e08c45",
        "scale": [0.46, 0.46, 0.46],
        "region": "查尼斯·华东",
        "summary": "伍德23日12:15抵查尼斯入境点，亦为伯希莱主政地、艾佐斯空运中转及乔比侵入NICS的节点。",
    },
    {
        "id": "loc_yanjing",
        "name": "燕京·金龙阁",
        "type": "city",
        "tier": "major",
        "lat": 39.9042,
        "lon": 116.4074,
        "alt_m": 50,
        "color": "#d64545",
        "scale": [0.48, 0.48, 0.48],
        "region": "查尼斯·华北",
        "summary": "查尼斯最高权力中枢（十常委所在地），与华盛顿达成互开空头支票的秘密联合清剿协议。",
    },
    # --- Pacific & US Military / Political / Corporate Hubs ---
    {
        "id": "loc_yokohama_base",
        "name": "横滨美军基地（东亚前进中转站）",
        "type": "military_base",
        "tier": "minor",
        "lat": 35.4437,
        "lon": 139.6380,
        "alt_m": 20,
        "color": "#4f72a8",
        "scale": [0.34, 0.34, 0.34],
        "region": "日本·横滨",
        "summary": "美军驻日基地与艾佐斯反生化装备自阿贝尔基地空运至浦沪/建康的中转枢纽。",
    },
    {
        "id": "loc_philippines_tf38",
        "name": "菲律宾·第38航母战斗群驻地",
        "type": "military_base",
        "tier": "minor",
        "lat": 14.6000,
        "lon": 120.9800,
        "alt_m": 10,
        "color": "#3d5e91",
        "scale": [0.34, 0.34, 0.34],
        "region": "菲律宾·西太平洋",
        "summary": "美军第38航母战斗群部署点，对华东局势保持战略威慑。",
    },
    {
        "id": "loc_ny_alberstein",
        "name": "阿尔伯斯汀纽约研究所（天网事件零号点）",
        "type": "facility",
        "tier": "protagonist",
        "lat": 40.7128,
        "lon": -74.0060,
        "alt_m": 30,
        "color": "#ff6b35",
        "scale": [0.48, 0.48, 0.48],
        "region": "美国·纽约",
        "summary": "SEERS诞生地；2072年12月22日10:02发生“天网事件”，SEERS接管全美48座导弹基地并借伍德携带本体出逃。",
    },
    {
        "id": "loc_ny_jfk",
        "name": "纽约国际机场（原型JFK）",
        "type": "facility",
        "tier": "minor",
        "lat": 40.6413,
        "lon": -73.7781,
        "alt_m": 10,
        "color": "#c97a49",
        "scale": [0.28, 0.28, 0.28],
        "region": "美国·纽约",
        "summary": "伍德于天网事件后携带SEERS本体储运囊登机飞往查尼斯浦沪的出发枢纽。",
    },
    {
        "id": "loc_hudson_bay",
        "name": "哈德逊河与上纽约湾",
        "type": "facility",
        "tier": "minor",
        "lat": 40.7000,
        "lon": -74.0200,
        "alt_m": 5,
        "color": "#4c7ea8",
        "scale": [0.26, 0.26, 0.26],
        "region": "美国·纽约/新泽西",
        "summary": "天网事件爆发后纽约市紧急戒严与水空封锁走廊。",
    },
    {
        "id": "loc_lmg_maryland",
        "name": "洛克希德-马丁-格鲁曼马里兰州实验室",
        "type": "facility",
        "tier": "minor",
        "lat": 39.0458,
        "lon": -76.6413,
        "alt_m": 60,
        "color": "#7b8eb8",
        "scale": [0.30, 0.30, 0.30],
        "region": "美国·马里兰州",
        "summary": "莱昂纳德旗下核心防务研发基地，负责微型浮游侦察器与“劲弩”反物质附件研制。",
    },
    {
        "id": "loc_washington_dc",
        "name": "华盛顿特区（白宫/五角大楼/NSA）",
        "type": "city",
        "tier": "major",
        "lat": 38.9072,
        "lon": -77.0369,
        "alt_m": 25,
        "color": "#3c6eb4",
        "scale": [0.46, 0.46, 0.46],
        "region": "美国·哥伦比亚特区",
        "summary": "美国联邦政府与情报中枢；下达“拷问伍德后就地处决/见之即杀”总统密令，否决36小时核洗地提议。",
    },
    {
        "id": "loc_los_angeles",
        "name": "洛杉矶（莱昂纳德别墅/剑与血之殿/阿贝尔基地）",
        "type": "city",
        "tier": "major",
        "lat": 34.0522,
        "lon": -118.2437,
        "alt_m": 85,
        "color": "#c98b3e",
        "scale": [0.46, 0.46, 0.46],
        "region": "美国·加利福尼亚州",
        "summary": "艾佐斯幕后指挥中心、平安夜劳伦斯夫人/国王宴闹剧现场，以及“劲弩”“猛毒”重装发运地。",
    },
    {
        "id": "loc_montana_farm",
        "name": "蒙大拿州拉法利郡农场",
        "type": "facility",
        "tier": "major",
        "lat": 46.0800,
        "lon": -114.1200,
        "alt_m": 1100,
        "color": "#7b62a8",
        "scale": [0.40, 0.40, 0.40],
        "region": "美国·蒙大拿州",
        "summary": "26日山地时间08:16顶层峰会现场；VJ宣告无法阻止SEERS扩散，亮出13家竞品MAD计划并承认已偷运“暴君”入查尼斯。",
    },
    {
        "id": "loc_toybox3",
        "name": "TOY-BOX-3 军事基地（奇瓦瓦沙漠）",
        "type": "military_base",
        "tier": "minor",
        "lat": 30.3000,
        "lon": -104.0000,
        "alt_m": 1150,
        "color": "#6f7d8c",
        "scale": [0.34, 0.34, 0.34],
        "region": "美国·德克萨斯州",
        "summary": "天网事件后美军紧急响应与特种部署基地。",
    },
    {
        "id": "loc_siberia",
        "name": "西伯利亚无人区（天网核爆威慑点）",
        "type": "facility",
        "tier": "minor",
        "lat": 62.0000,
        "lon": 105.0000,
        "alt_m": 300,
        "color": "#8aa4b8",
        "scale": [0.34, 0.34, 0.34],
        "region": "俄罗斯·西伯利亚",
        "summary": "2072年12月22日天网事件中SEERS展示核控制威慑力的靶区。",
    },
]

# ---------------------------------------------------------------------------
# 2. Factions & Organizations (10 entities)
# ---------------------------------------------------------------------------
FACTIONS: list[dict[str, Any]] = [
    {"id": "fac_seers_gaia", "name": "SEERS-盖娅生态共同体", "color": "#ff4d88", "summary": "以人工生命SEERS（洞悉者）为核心，依托生物死灵术与8粒种子向全球扩散的新生智慧生态。"},
    {"id": "fac_azoth", "name": "艾佐斯公司（Azoth LLC）", "color": "#4f86c6", "summary": "由莱昂纳德、VJ、小比尔·盖茨、约翰·肯尼迪、九龙五巨头掌控的私营特种武装与“新年行动”执行主体。"},
    {"id": "fac_azoth_srt", "name": "艾佐斯SRT特种快速反应部队", "color": "#5e97d1", "summary": "由ALPHA/BRAVO/CHARLIE/DELTA四支小队共20人（含九龙）组成的职业雇佣兵前线突击集群。"},
    {"id": "fac_chimera", "name": "奇美拉公司（Chimera · VJ系）", "color": "#8e54c4", "summary": "VJ与威斯克父子掌控的尖端生化巨头，暗中收购全美13家人工生命企业筹备MAD计划并偷运“暴君”。"},
    {"id": "fac_lmg", "name": "洛克希德-马丁-格鲁曼公司（LMG）", "color": "#c99449", "summary": "莱昂纳德执掌的美国顶级防务巨头，负责微型浮游侦察器、反物质武器与“劲弩”强化附件。"},
    {"id": "fac_microsoft", "name": "微软公司（小比尔·盖茨系）", "color": "#3d94c7", "summary": "16岁掌权的世界第二富豪小比尔·盖茨麾下科技帝国，派驻顶级黑客乔比介入华东网络战。"},
    {"id": "fac_chines_gov", "name": "查尼斯政府与国安/军方（金龙阁）", "color": "#d64545", "summary": "燕京十常委、国安局、建康军区及地方实权派（含伯希莱），在建康封锁与中美博弈中维持平衡。"},
    {"id": "fac_us_gov", "name": "美国联邦政府与情报体系（白宫/NSA/FBI/IRS）", "color": "#3b6eb5", "summary": "下达对伍德“见之即杀”总统密令，否决核洗地，派遣FBI迪亚哥与霍夫曼介入建康前线。"},
    {"id": "fac_alberstein", "name": "阿尔伯斯汀高技术公司（AHT）", "color": "#d98b32", "summary": "纽约研究所运营方，SEERS原研发机构；贝克与马丁兄弟事发后反悔拒交技术资料企图观望翻盘。"},
    {"id": "fac_mars_ai", "name": "MARS（独立战略AI）", "color": "#2cb5a0", "summary": "莱昂纳德拥有产权、算力达天网100倍的脑镜像级独立高阶AI，负责全局推演与预警。"},
]

# ---------------------------------------------------------------------------
# 3. Core & Secondary Characters + AI Entities (28 entities)
# ---------------------------------------------------------------------------
CHARACTERS: list[dict[str, Any]] = [
    {"id": "char_seers", "name": "SEERS（洞悉者）", "type": "ai_entity", "tier": "protagonist", "faction": "fac_seers_gaia", "color": "#ff4d88", "summary": "Self-Enginable and Evolvable and Reproducible Synquantanoids；6碱基DNA单细胞量子计算机群落，借伍德潜入建康。"},
    {"id": "char_suigintou", "name": "水银灯（伍德个人AI助手）", "type": "ai_entity", "tier": "minor", "faction": "fac_alberstein", "color": "#b48ce0", "summary": "存储在伍德主存储芯片中的个人AI助手，前期协助伍德逃亡与信息检索。"},
    {"id": "char_gaia_girl", "name": "无名畸形少女（SEERS的盖娅）", "type": "character", "tier": "major", "faction": "fac_seers_gaia", "color": "#f285b3", "summary": "《救赎》分支主角，16—20岁先天严重畸形少女，被SEERS同化并升华为全球生物操作系统“盖娅”。"},
    {"id": "char_wood", "name": "伍德（Wood）", "type": "character", "tier": "protagonist", "faction": "fac_alberstein", "color": "#f0c850", "summary": "原阿尔伯斯汀II级研究员，受SEERS诱导携带储运囊与8粒种子逃至建康，误以为拖延投诚可待价而沽。"},
    {"id": "char_jiulong", "name": "九龙（胡枭龙 · ALPHA队长）", "type": "character", "tier": "protagonist", "faction": "fac_azoth", "color": "#d94a38", "summary": "查尼斯十常委之一之子、心理年龄14岁的改良者杀人狂，艾佐斯五巨头之一与SRT领队，怀抱“求死战”私心。"},
    {"id": "char_wesker", "name": "阿尔伯特·威斯克（Albert Wesker）", "type": "character", "tier": "protagonist", "faction": "fac_chimera", "color": "#5c7ee6", "summary": "VJ长子（新智人计划26克隆体之一）、新年行动前线总指挥，率先发现花生壳自毁单元与SEERS寄生鼠。"},
    {"id": "char_leonard", "name": "莱昂纳德·泰斯塔洛斯（Leonard Testarossa）", "type": "character", "tier": "major", "faction": "fac_lmg", "color": "#c99449", "summary": "28岁改良者、洛马-格鲁曼董事长/CEO、艾佐斯五巨头之一、入赘洛克菲勒家族；主张36小时核洗地被否决。"},
    {"id": "char_vj", "name": "VJ（威斯克博士之子）", "type": "character", "tier": "major", "faction": "fac_chimera", "color": "#8e54c4", "summary": "奇美拉掌舵人、世界首富、“21世纪的弗兰肯斯坦”；26日蒙大拿峰会摊牌13家竞品MAD计划并承认偷运“暴君”。"},
    {"id": "char_gates_jr", "name": "小比尔·盖茨（Bill Gates Jr.）", "type": "character", "tier": "major", "faction": "fac_microsoft", "color": "#3d94c7", "summary": "微软董事长、世界第二富豪、艾佐斯五巨头之一；派驻黑客乔比，平安夜宴会暴打班克斯与莫丁诺。"},
    {"id": "char_john_kennedy", "name": "约翰·肯尼迪（John Kennedy）", "type": "character", "tier": "minor", "faction": "fac_azoth", "color": "#6e88b5", "summary": "24岁明星律师/艺术评论家、“活僵尸”，艾佐斯五巨头之一，引荐神秘人物利普加入新年行动。"},
    {"id": "char_leon_kennedy", "name": "里昂·肯尼迪（Leon Kennedy）", "type": "character", "tier": "minor", "faction": "fac_azoth", "color": "#8fa6cc", "summary": "7岁童星、肯尼迪家族社交老油条，随约翰现身洛杉矶平安夜顶层社交场。"},
    {"id": "char_gilvie", "name": "吉尔薇·洛克菲勒（Gilvie Rockefeller）", "type": "character", "tier": "minor", "faction": "fac_us_gov", "color": "#dfc282", "summary": "老奥兹最宠爱的曾孙女、莱昂纳德之妻，连接洛克菲勒家族与泰斯塔洛斯的核心纽带。"},
    {"id": "char_rip", "name": "利普·范·温克尔（Rip Van Winkle）", "type": "character", "tier": "major", "faction": "fac_azoth", "color": "#b34d7a", "summary": "由约翰·肯尼迪引荐的神秘非人/古人类存在，掌握5个储运囊排查点与293号暗码库。"},
    {"id": "char_jobe", "name": "乔比·史密斯（Jobe Smith）", "type": "character", "tier": "major", "faction": "fac_microsoft", "color": "#4db8d9", "summary": "小比尔·盖茨派驻的世界最强脑植入黑客，潜伏浦沪侵入华东NICS监控网，与威斯克平级。"},
    {"id": "char_smith_cn", "name": "史密斯（查尼斯国安）", "type": "character", "tier": "major", "faction": "fac_chines_gov", "color": "#cc5252", "summary": "查尼斯国安局官员（汉族黑人，疑龙组出身），代表九龙父亲与国安系，26日在朱雀湖上空抢先跳机。"},
    {"id": "char_boxilai", "name": "伯希莱（浦沪市委书记）", "type": "character", "tier": "minor", "faction": "fac_chines_gov", "color": "#b53f3f", "summary": "浦沪市委书记、政治局委员，25日因家人遭九龙胁迫被迫撤回通缉，26日派“伯希莱之剑”8人伏击九龙失败。"},
    {"id": "char_diego", "name": "迪亚哥（FBI第三执行副局长）", "type": "character", "tier": "minor", "faction": "fac_us_gov", "color": "#4f7ec4", "summary": "美国FBI前线官方代表（墨西哥裔白人），负责美查联合联络，26日在直升机上被九龙打飞。"},
    {"id": "char_hoffman", "name": "霍夫曼（Hoffman · 甲壳虫小子）", "type": "character", "tier": "major", "faction": "fac_alberstein", "color": "#78a68e", "summary": "阿尔伯斯汀II级研究员、洞悉者项目接任者，被美方强征至建康前线，揭破SEERS的“生物死灵术”逃逸真相。"},
    {"id": "char_xavier", "name": "沙维尔修女（Frau Xavier）", "type": "character", "tier": "minor", "faction": "fac_chines_gov", "color": "#dfd1a7", "summary": "显赫贵族出身、佩戴无外露电源尖端HUD眼镜，“羔羊庇护所”创办者，24—25日无意救治了发烧的伍德。"},
    {"id": "char_oz", "name": "老奥兹·洛克菲勒（Oz J. Rockefeller）", "type": "character", "tier": "minor", "faction": "fac_us_gov", "color": "#a8925e", "summary": "130岁、洛克菲勒家族当家人、“美利坚合众国的影子国王”，26日主持蒙大拿农场峰会。"},
    {"id": "char_jerry_banks", "name": "杰瑞·班克斯（美国国税局执行主席）", "type": "character", "tier": "minor", "faction": "fac_us_gov", "color": "#5e79a3", "summary": "老奥兹老友，承诺协助莱昂纳德调拨反物质，平安夜宴会上被小比尔·盖茨打晕。"},
    {"id": "char_lady_lawrence", "name": "劳伦斯夫人（IBM总裁）", "type": "character", "tier": "minor", "faction": "fac_us_gov", "color": "#9e7aa8", "summary": "66岁刚完成基因翻新的IBM总裁，洛杉矶平安夜顶层宴会女主人。"},
    {"id": "char_modino", "name": "安东尼奥·莫丁诺", "type": "character", "tier": "minor", "faction": "fac_us_gov", "color": "#8f7560", "summary": "墨西哥毒贩出身、劳伦斯夫人新夫，平安夜宴会上拼死护妻挨了盖茨暴打。"},
    {"id": "char_king_richard", "name": "理查德·贝纳多特（瑞典国王）", "type": "character", "tier": "minor", "faction": "fac_us_gov", "color": "#c4ad5a", "summary": "收购派拉蒙试图用真人电影给穷人提供就业的瑞典国王，出席洛杉矶平安夜宴会。"},
    {"id": "char_steven_mellon", "name": "史蒂文·梅隆（IBM大股东）", "type": "character", "tier": "minor", "faction": "fac_us_gov", "color": "#7d6887", "summary": "梅隆家族继承人、莱昂纳德死对头，席间揭发九龙绑架伯希莱家人，疑为幕后泄密破坏者。"},
    {"id": "char_baker_alberstein", "name": "贝克·阿尔伯斯汀（AHT董事长）", "type": "character", "tier": "minor", "faction": "fac_alberstein", "color": "#c77b38", "summary": "阿尔伯斯汀董事长，遭8个反AI组织威胁却于25日凌晨反悔拒交SEERS完整资料。"},
    {"id": "char_martin_alberstein", "name": "马丁·阿尔伯斯汀（AHT总经理）", "type": "character", "tier": "minor", "faction": "fac_alberstein", "color": "#b56c2d", "summary": "阿尔伯斯汀总经理，与兄贝克共同封锁SEERS核心技术档案企图借危机翻盘。"},
    {"id": "char_mars", "name": "MARS", "type": "ai_entity", "tier": "major", "faction": "fac_mars_ai", "color": "#2cb5a0", "summary": "莱昂纳德脑镜像衍生的独立高阶AI，算力达天网100倍，同步宣告SEERS投放并预警重装延误与124家网站泄密。"},
]

# ---------------------------------------------------------------------------
# 4. All 19 Azoth SRT Mercenary Squad Members (ALPHA/BRAVO/CHARLIE/DELTA)
#    (Jiulong leads ALPHA and is already in CHARACTERS above → 20 total SRT)
# ---------------------------------------------------------------------------
SRT_MEMBERS: list[dict[str, Any]] = [
    # ALPHA (4 + Jiulong)
    {"id": "srt_xia_yulan", "name": "夏玉兰（SRT ALPHA）", "squad": "ALPHA", "init_loc": "loc_yangzhou"},
    {"id": "srt_xia_yufang", "name": "夏玉芳（SRT ALPHA）", "squad": "ALPHA", "init_loc": "loc_yangzhou"},
    {"id": "srt_danigan", "name": "达尼甘（SRT ALPHA）", "squad": "ALPHA", "init_loc": "loc_changzhou"},
    {"id": "srt_guan_bianbao", "name": "关边保（SRT ALPHA）", "squad": "ALPHA", "init_loc": "loc_zhenjiang"},
    # BRAVO (5)
    {"id": "srt_karenin", "name": "卡列宁（SRT BRAVO）", "squad": "BRAVO", "init_loc": "loc_jiankang"},
    {"id": "srt_sena", "name": "塞娜（SRT BRAVO）", "squad": "BRAVO", "init_loc": "loc_jiankang"},
    {"id": "srt_kugayama_takuma", "name": "九我山琢磨（SRT BRAVO）", "squad": "BRAVO", "init_loc": "loc_jiankang"},
    {"id": "srt_zaid", "name": "扎伊德（SRT BRAVO）", "squad": "BRAVO", "init_loc": "loc_jiankang"},
    {"id": "srt_qasim", "name": "卡西姆（SRT BRAVO）", "squad": "BRAVO", "init_loc": "loc_jiankang"},
    # CHARLIE (5)
    {"id": "srt_kramadi", "name": "克拉玛迪（SRT CHARLIE）", "squad": "CHARLIE", "init_loc": "loc_jiankang"},
    {"id": "srt_wilhelm", "name": "威尔海姆（SRT CHARLIE）", "squad": "CHARLIE", "init_loc": "loc_jiankang"},
    {"id": "srt_harris", "name": "哈里斯（SRT CHARLIE）", "squad": "CHARLIE", "init_loc": "loc_jiankang"},
    {"id": "srt_fowler", "name": "福勒（SRT CHARLIE）", "squad": "CHARLIE", "init_loc": "loc_jiankang"},
    {"id": "srt_sabina", "name": "莎比娜（SRT CHARLIE）", "squad": "CHARLIE", "init_loc": "loc_jiankang"},
    # DELTA (5)
    {"id": "srt_brian", "name": "布莱恩（SRT DELTA）", "squad": "DELTA", "init_loc": "loc_jiankang"},
    {"id": "srt_andy", "name": "安迪（SRT DELTA）", "squad": "DELTA", "init_loc": "loc_jiankang"},
    {"id": "srt_jackson", "name": "杰克逊（SRT DELTA）", "squad": "DELTA", "init_loc": "loc_jiankang"},
    {"id": "srt_baptiste", "name": "巴蒂斯特（SRT DELTA）", "squad": "DELTA", "init_loc": "loc_jiankang"},
    {"id": "srt_gray", "name": "格蕾（SRT DELTA）", "squad": "DELTA", "init_loc": "loc_jiankang"},
]

# ---------------------------------------------------------------------------
# 5. Weapons, Tech Systems & Bioweapons (16 entities)
# ---------------------------------------------------------------------------
EQUIPMENT_AND_BIO: list[dict[str, Any]] = [
    {"id": "eq_seers_capsule", "name": "SEERS本体储运囊", "type": "equipment", "owner": "char_seers", "loc": "loc_qilin_landfill", "color": "#ff4d88", "summary": "玻璃钢材质密封储运囊，24日被伍德弃置后流入麒麟镇垃圾场，19时前被SEERS蚀穿。"},
    {"id": "eq_seers_8_seeds", "name": "SEERS 8粒备份种子", "type": "bioweapon", "owner": "char_seers", "loc": "loc_jiangning", "color": "#ff2a6d", "summary": "24日早至下午由伍德分散投放于建康阴沟、垃圾车、泔水桶、菜市场、下水道与小溪的8粒胶囊状备份种子。"},
    {"id": "eq_peanut_unit", "name": "花生壳状自毁单元", "type": "bioweapon", "owner": "char_seers", "loc": "loc_qilin_landfill", "color": "#e85d75", "summary": "26日上午被威斯克截获的SEERS外围生物构造体，具备触发自毁特性。"},
    {"id": "bio_infected_rats", "name": "SEERS寄生鼠群", "type": "bioweapon", "owner": "char_seers", "loc": "loc_qilin_landfill", "color": "#d93b5c", "summary": "26日凌晨起突破2公里隔离圈、由SEERS接管神经系统的老鼠载体群，在宝塔桥亦被九龙目击。"},
    {"id": "bio_lickers", "name": "舔食者（奇美拉嗅觉生物兵器×24）", "type": "bioweapon", "owner": "fac_chimera", "loc": "loc_jiankang", "color": "#8e54c4", "summary": "奇美拉辅助型嗅觉追踪生物兵器，共部署24只，嗜杀平民，至25日早已被查尼斯警方全歼。"},
    {"id": "bio_tyrant_smuggled", "name": "暴君（奇美拉偷运高级战术生物兵器）", "type": "bioweapon", "owner": "fac_chimera", "loc": "loc_yangtze_dam", "color": "#a832d9", "summary": "VJ未经合伙人同意、通过奇美拉水下生物兵器渠道沿长江秘密偷运入查尼斯的终极战术生物兵器。"},
    {"id": "eq_crossbow_am", "name": "“劲弩”座机与双1500mg反物质强化附件", "type": "equipment", "owner": "char_jiulong", "loc": "loc_los_angeles", "color": "#e69b38", "summary": "九龙专属机甲“劲弩”（反物质充能66%），莱昂纳德正为其加装双1500mg反物质反应堆与辐射能推进器。"},
    {"id": "eq_venom_as_8", "name": "第三代AS“猛毒”×8台（含3台电磁炮型）", "type": "equipment", "owner": "char_wesker", "loc": "loc_yokohama_base", "color": "#5c7ee6", "summary": "8台第三代突击装甲“猛毒”（其中3台加装通用动力速射电磁炮），控制权归威斯克与乔比，正经横滨空运建康。"},
    {"id": "eq_jobe_mech", "name": "乔比专用人操步行机甲", "type": "equipment", "owner": "char_jobe", "loc": "loc_dashengguan_wh24", "color": "#4db8d9", "summary": "集成EPR量子通讯器、顶级ECM/ECCM电子战与三防系统的定制人操步行机甲。"},
    {"id": "eq_postman_as", "name": "查尼斯“邮筒”轻型AS与氯气防暴武器", "type": "equipment", "owner": "fac_chines_gov", "loc": "loc_qilin_slum", "color": "#d64545", "summary": "1.8米/1.5吨四足液压+万向轮班级AS，内置法拉第护盾抗电子战，26日傍晚配合高压稀释氯气封锁贫民窟。"},
    {"id": "eq_antimatter_10g", "name": "10克反物质（反锂-6）战略调拨储备", "type": "equipment", "owner": "char_leonard", "loc": "loc_washington_dc", "color": "#f0c850", "summary": "美国全国累计储备不足50克；莱昂纳德通过班克斯申请调拨10克反物质以买通九龙并武装“劲弩”。"},
    {"id": "eq_yangtze_dams", "name": "长江4→8层智能材料水体过滤坝", "type": "equipment", "owner": "fac_us_gov", "loc": "loc_yangtze_dam", "color": "#2ea3b8", "summary": "由凝水树脂与反微生物过滤薄膜构成的4层（25日增至8层）水体隔离坝，封锁长江、朱雀湖与太湖。"},
    {"id": "eq_recon_drones", "name": "分子探测器与洛马微型浮游侦察器", "type": "equipment", "owner": "fac_azoth_srt", "loc": "loc_dashengguan_wh24", "color": "#6aa8d6", "summary": "棒球大小、监视3000㎡、续航超1小时的声光电嗅四合一浮游侦察器与高精度分子气味探测器。"},
    {"id": "eq_spy_spiders_50", "name": "间谍蛛×50", "type": "equipment", "owner": "fac_azoth_srt", "loc": "loc_dashengguan_wh24", "color": "#7b8fa6", "summary": "26日晚大胜关24号仓库配发的50台微型侦察蜘蛛，与浮游侦察器共用电池。"},
    {"id": "eq_nics_vrd_pit", "name": "NICS国家信息控制系统与VRD/PIT终端", "type": "equipment", "owner": "fac_chines_gov", "loc": "loc_puhu", "color": "#6b9e8a", "summary": "覆盖城市主干道的国家监控与人脸识别网（城乡结合部存在死角）及个人视觉增强/通信终端。"},
    {"id": "eq_epr_quantum_293", "name": "EPR量子通讯器与293号暗码指令库", "type": "equipment", "owner": "char_jobe", "loc": "loc_dashengguan_wh24", "color": "#2cb5a0", "summary": "反SEERS无线电破译专用加密通讯体系：EPR量子纠缠通信 + 293号指令库（22日18:40版）+ 纸质地图传话。"},
]

# ---------------------------------------------------------------------------
# 6. Timeline Events (15 main events + 3 redemption_apocalypse branch events)
#    Axis t: days since 2072-12-22 00:00 Beijing/Yanjing Time
# ---------------------------------------------------------------------------
MAIN_EVENTS: list[dict[str, Any]] = [
    {
        "id": "ev_skynet_ny",
        "label": "天网事件爆发（12/22 10:02 EST 纽约研究所→全美48导弹基地→西伯利亚核威慑）",
        "scope": "loc_ny_alberstein",
        "participants": ["char_seers", "char_wood", "loc_ny_alberstein", "loc_siberia"],
        "t0": 0.95,
        "t1": 1.15,
    },
    {
        "id": "ev_wood_flight",
        "label": "伍德携SEERS储运囊经纽约机场飞抵浦沪入境（12/22–23 12:15）",
        "scope": "loc_puhu",
        "participants": ["char_wood", "char_seers", "char_suigintou", "loc_ny_jfk", "loc_puhu"],
        "t0": 1.15,
        "t1": 1.65,
    },
    {
        "id": "ev_wood_jiankang_arrival",
        "label": "伍德潜入建康麒麟镇工业园区，艾佐斯专机抵浦沪并展开华东布网（12/23 晚）",
        "scope": "loc_qilin_industrial",
        "participants": ["char_wood", "char_wesker", "char_jiulong", "char_jobe", "loc_qilin_industrial", "loc_puhu"],
        "t0": 1.65,
        "t1": 2.0,
    },
    {
        "id": "ev_day_fall_seeds",
        "label": "DAY FALL：伍德投放8粒SEERS种子，江宁菜市场/长途站两换培养基，麒麟镇弃囊逃逸（12/24 07:00–18:00）",
        "scope": "loc_jiangning",
        "participants": ["char_wood", "char_seers", "char_jiulong", "char_wesker", "eq_seers_8_seeds", "loc_jiangning", "loc_qilin_landfill"],
        "t0": 2.29,
        "t1": 2.75,
    },
    {
        "id": "ev_seers_escape_landfill",
        "label": "SEERS以“生物死灵术”蚀穿储运囊逃逸；美方架设长江4层过滤坝（12/24 19:00–20:00）",
        "scope": "loc_qilin_landfill",
        "participants": ["char_seers", "char_hoffman", "eq_seers_capsule", "eq_yangtze_dams", "loc_qilin_landfill", "loc_yangtze_dam"],
        "t0": 2.79,
        "t1": 2.95,
    },
    {
        "id": "ev_la_christmas_eve_gala",
        "label": "洛杉矶平安夜顶层宴会闹剧（盖茨暴打班克斯与莫丁诺，核洗地被否决，梅隆发难）与江宁黑人暴动（12/24 晚）",
        "scope": "loc_los_angeles",
        "participants": ["char_leonard", "char_gates_jr", "char_jerry_banks", "char_lady_lawrence", "char_modino", "char_king_richard", "char_steven_mellon", "char_mars", "loc_los_angeles", "loc_jiangning"],
        "t0": 2.85,
        "t1": 3.05,
    },
    {
        "id": "ev_lickers_wiped_out",
        "label": "24只舔食者被查尼斯警方全歼；阿尔伯斯汀兄弟凌晨反悔拒交技术档案（12/25 凌晨）",
        "scope": "loc_jiankang",
        "participants": ["bio_lickers", "char_baker_alberstein", "char_martin_alberstein", "loc_jiankang", "loc_ny_alberstein"],
        "t0": 3.05,
        "t1": 3.25,
    },
    {
        "id": "ev_day_rest_kill_order",
        "label": "DAY REST：NSA下达“见之即杀”密令；紫金山贵人警车惊走教堂伍德，躲入麒麟镇贫民窟（12/25 早–午）",
        "scope": "loc_lamb_shelter",
        "participants": ["char_wood", "char_xavier", "loc_washington_dc", "loc_zijinshan", "loc_lamb_shelter", "loc_qilin_slum"],
        "t0": 3.25,
        "t1": 3.55,
    },
    {
        "id": "ev_baohuashan_coercion",
        "label": "宝华山胁迫：九龙击杀袭扰者并割肉迫使伯希莱撤销通缉，长江过滤坝增至8层（12/25 下午）",
        "scope": "loc_baohuashan",
        "participants": ["char_jiulong", "char_boxilai", "eq_yangtze_dams", "loc_baohuashan", "loc_puhu"],
        "t0": 3.55,
        "t1": 3.80,
    },
    {
        "id": "ev_hilton_meeting",
        "label": "建康希尔顿会面：九龙打飞史密斯半耳并进驻下燕路临时指挥部（12/25 20:00）",
        "scope": "loc_jiankang_hilton",
        "participants": ["char_jiulong", "char_smith_cn", "char_diego", "char_hoffman", "loc_jiankang_hilton", "loc_xiayan_hq"],
        "t0": 3.83,
        "t1": 3.98,
    },
    {
        "id": "ev_day_set_rats_ambush",
        "label": "DAY SET：威斯克截获花生壳自毁单元与寄生鼠；宝塔桥公开电锯行刑与九龙8秒反杀8人伏击（12/26 上午–13:20）",
        "scope": "loc_baotaqiao",
        "participants": ["char_wesker", "char_jiulong", "char_rip", "eq_peanut_unit", "bio_infected_rats", "loc_baotaqiao", "loc_xiayan_hq"],
        "t0": 4.28,
        "t1": 4.60,
    },
    {
        "id": "ev_capsule_found_wanted_exposed",
        "label": "麒麟镇寻获空储运囊；FBI识破通缉令被SEERS篡改72小时盲区；朱雀湖上空九龙劫机史密斯跳机（12/26 16:59–17:40）",
        "scope": "loc_qilin_landfill",
        "participants": ["char_jiulong", "char_hoffman", "char_smith_cn", "char_diego", "eq_seers_capsule", "loc_qilin_landfill", "loc_zhuque_lake"],
        "t0": 4.70,
        "t1": 4.75,
    },
    {
        "id": "ev_slum_chlorine_lockdown",
        "label": "查尼斯军警与“邮筒”以登革热名义封锁麒麟镇贫民窟并喷射高压氯气，高烧伍德受困（12/26 17:40–18:30）",
        "scope": "loc_qilin_slum",
        "participants": ["char_wood", "eq_postman_as", "loc_qilin_slum"],
        "t0": 4.75,
        "t1": 4.78,
    },
    {
        "id": "ev_wh24_assembly",
        "label": "大胜关24号仓库SRT全员20人完好集结配装，启用293号暗码库，威斯克定下27日18:30撤退死线（12/26 18:50）",
        "scope": "loc_dashengguan_wh24",
        "participants": ["char_wesker", "char_jiulong", "char_hoffman", "char_jobe", "char_rip", "eq_epr_quantum_293", "eq_spy_spiders_50", "loc_dashengguan_wh24"],
        "t0": 4.78,
        "t1": 4.92,
    },
    {
        "id": "ev_montana_summit",
        "label": "蒙大拿农场峰会：VJ宣告无法消灭SEERS，摊牌13家竞品MAD计划并承认偷运“暴君”入查尼斯（12/26 23:16 燕京时间）",
        "scope": "loc_montana_farm",
        "participants": ["char_vj", "char_leonard", "char_oz", "bio_tyrant_smuggled", "loc_montana_farm", "loc_los_angeles"],
        "t0": 4.95,
        "t1": 5.05,
    },
]

# ---------------------------------------------------------------------------
# 7. Chapter Manuscripts Manifest (5 full volumes + 1 DAY BREAK placeholder)
# ---------------------------------------------------------------------------
CHAPTER_SPECS: list[dict[str, Any]] = [
    {
        "chapter_id": "ch_00_redemption",
        "filename": "引子与新年：救赎.txt",
        "title": "引子与新年：救赎（粉红色地球7日终局分支）",
        "order_key": 0,
        "world_time": 0.0,
        "branch_id": "redemption_apocalypse",
        "summary": "平行终局分支：2072年12月24日至2073年1月1日，SEERS与无名畸形少女（盖娅）完成生态演化并重塑全球为“粉红色地球”。",
        "entity_ids": ["char_seers", "char_gaia_girl", "char_wood", "loc_qilin_landfill", "loc_jiankang"],
        "event_ids": ["ev_apoc_underground", "ev_apoc_east_china_pacific", "ev_apoc_pink_earth"],
    },
    {
        "chapter_id": "ch_01_day_open",
        "filename": "新年：福音——DAY OPEN.txt",
        "title": "新年：福音 —— DAY OPEN（12/22–23 天网事件与潜入华东）",
        "order_key": 1,
        "world_time": 1.0,
        "branch_id": "main",
        "summary": "纽约研究所天网事件爆发，SEERS接管全美48座导弹基地并借伍德携储运囊逃亡浦沪与建康，艾佐斯五巨头启动“新年行动”。",
        "entity_ids": ["char_seers", "char_wood", "char_suigintou", "char_leonard", "char_jiulong", "char_wesker", "char_gates_jr", "char_mars", "loc_ny_alberstein", "loc_puhu", "loc_qilin_industrial"],
        "event_ids": ["ev_skynet_ny", "ev_wood_flight", "ev_wood_jiankang_arrival"],
    },
    {
        "chapter_id": "ch_02_day_fall",
        "filename": "新年：福音——DAY FALL.txt",
        "title": "新年：福音 —— DAY FALL（12/24 8粒种子投放与破囊逃逸）",
        "order_key": 2,
        "world_time": 2.3,
        "branch_id": "main",
        "summary": "伍德于建康市区与江宁投放8粒SEERS种子并弃置储运囊，SEERS于麒麟镇垃圾场破囊逃逸，美方架设长江4层过滤坝，江宁爆发黑人暴动。",
        "entity_ids": ["char_wood", "char_seers", "char_jiulong", "char_wesker", "eq_seers_8_seeds", "eq_seers_capsule", "eq_yangtze_dams", "loc_jiangning", "loc_qilin_landfill", "loc_lamb_shelter"],
        "event_ids": ["ev_day_fall_seeds", "ev_seers_escape_landfill", "ev_la_christmas_eve_gala"],
    },
    {
        "chapter_id": "ch_03_day_rest",
        "filename": "新年：福音——DAY REST.txt",
        "title": "新年：福音 —— DAY REST（12/25 见之即杀令、宝华山胁迫与希尔顿会面）",
        "order_key": 3,
        "world_time": 3.3,
        "branch_id": "main",
        "summary": "舔食者全灭，NSA下达见之即杀密令，伍德因教堂警车误判惊逃躲入麒麟镇贫民窟；九龙宝华山胁迫伯希莱并于希尔顿打飞史密斯半耳。",
        "entity_ids": ["char_wood", "char_xavier", "char_jiulong", "char_boxilai", "char_smith_cn", "char_diego", "char_hoffman", "bio_lickers", "loc_lamb_shelter", "loc_baohuashan", "loc_jiankang_hilton"],
        "event_ids": ["ev_lickers_wiped_out", "ev_day_rest_kill_order", "ev_baohuashan_coercion", "ev_hilton_meeting"],
    },
    {
        "chapter_id": "ch_04_day_set",
        "filename": "新年：福音——DAY SET.txt",
        "title": "新年：福音 —— DAY SET（12/26 寄生鼠扩散、大胜关集结与蒙大拿摊牌）",
        "order_key": 4,
        "world_time": 4.3,
        "branch_id": "main",
        "summary": "威斯克截获花生壳单元与寄生鼠；宝塔桥九龙8秒反杀伏击；空储运囊寻获与通缉令篡改曝光；SRT全员大胜关集结；VJ于蒙大拿摊牌MAD与偷运暴君。",
        "entity_ids": ["char_wesker", "char_jiulong", "char_rip", "char_jobe", "char_vj", "char_leonard", "char_oz", "bio_infected_rats", "bio_tyrant_smuggled", "eq_postman_as", "loc_baotaqiao", "loc_dashengguan_wh24", "loc_montana_farm"],
        "event_ids": ["ev_day_set_rats_ambush", "ev_capsule_found_wanted_exposed", "ev_slum_chlorine_lockdown", "ev_wh24_assembly", "ev_montana_summit"],
    },
    {
        "chapter_id": "ch_05_day_break_p1",
        "filename": "新年：福音——DAY BREAK-phase1.txt",
        "title": "新年：福音 —— DAY BREAK (phase1 · 待续篇占位)",
        "order_key": 5,
        "world_time": 5.0,
        "branch_id": "main",
        "summary": "原归档中为0字节空文件，作为2072年12月27日总决战（威斯克18:30撤退死线前）的推演与续写占位章节。",
        "entity_ids": ["char_seers", "char_jiulong", "char_wesker", "char_wood", "bio_tyrant_smuggled", "loc_dashengguan_wh24", "loc_qilin_slum"],
        "event_ids": [],
    },
]


def load_asp_plugin_manifest() -> dict[str, Any]:
    """Load the standalone declarative Clingo ASP plugin manifest and inline rules.lp."""
    manifest = json.loads((PLUGIN_DIR / "plugin.json").read_text(encoding="utf-8"))
    rules_lp = (PLUGIN_DIR / "rules.lp").read_text(encoding="utf-8")
    manifest["asp_rules"] = [rules_lp]
    manifest.pop("asp_files", None)
    return manifest


def build_zetianji_2072(db_path: Path = DB_PATH) -> dict[str, Any]:
    sdk = WorldSandboxSDK(db_path=str(db_path))
    try:
        sdk.create_sandbox(
            SANDBOX_ID,
            title="泽天记 · 2072 未来地球沙盒 (Zetianji 2072)",
            description=(
                "基于《泽天记》（引子：救赎 + 新年：福音 DAY OPEN/FALL/REST/SET/BREAK）构建的 2072 年未来地球沙盒："
                "采用真实地球经纬度底图（无抽象宇宙学），覆盖建康主战场38处WGS84坐标点、10大势力、28名核心/政商人物与AI、"
                "艾佐斯SRT全员19名雇佣兵、16项尖端装备与生化兵器、全8组Belnap认知信息差、5+1卷原文与持久化Clingo ASP规则插件。"
            ),
            metadata={
                "architecture": "real_earth_geospatial_sandbox",
                "setting_year": 2072,
                "time_unit": "days_since_2072_12_22_bj",
                "orrery_shell": {"enabled": False},
                "default_branch": "main",
                "camera_presets": [
                    {
                        "id": "preset_jiankang_theater",
                        "label": "建康主战场 · 麒麟镇至大胜关",
                        "lat": 32.05,
                        "lon": 118.82,
                        "height_m": 42000,
                    },
                    {
                        "id": "preset_east_china",
                        "label": "华东战区 · 建康—浦沪—燕京",
                        "lat": 34.5,
                        "lon": 119.5,
                        "height_m": 1600000,
                    },
                    {
                        "id": "preset_transpacific",
                        "label": "跨太平洋全局 · 查尼斯与北美",
                        "lat": 34.0,
                        "lon": 165.0,
                        "height_m": 15500000,
                    },
                    {
                        "id": "preset_us_command",
                        "label": "北美中枢 · 纽约/华盛顿/洛杉矶/蒙大拿",
                        "lat": 39.5,
                        "lon": -98.0,
                        "height_m": 5800000,
                    },
                ],
            },
            exist_ok=True,
        )

        commands: list[dict[str, Any]] = [
            # Registries
            {"command_type": "register_entity_type", "payload": {"key": "city", "spec": {"label": "城市/权力中枢"}}},
            {"command_type": "register_entity_type", "payload": {"key": "facility", "spec": {"label": "关键设施/地点"}}},
            {"command_type": "register_entity_type", "payload": {"key": "military_base", "spec": {"label": "军事基地/指挥部"}}},
            {"command_type": "register_entity_type", "payload": {"key": "faction", "spec": {"label": "组织/势力"}}},
            {"command_type": "register_entity_type", "payload": {"key": "character", "spec": {"label": "核心/政商人物"}}},
            {"command_type": "register_entity_type", "payload": {"key": "squad_member", "spec": {"label": "SRT小队成员"}}},
            {"command_type": "register_entity_type", "payload": {"key": "ai_entity", "spec": {"label": "人工生命/高阶AI"}}},
            {"command_type": "register_entity_type", "payload": {"key": "equipment", "spec": {"label": "尖端装备/系统"}}},
            {"command_type": "register_entity_type", "payload": {"key": "bioweapon", "spec": {"label": "生化兵器/载体"}}},
            {
                "command_type": "register_state_machine",
                "payload": {
                    "key": "seers_containment",
                    "spec": {"states": ["contained_ny", "in_transit", "escaped_spreading", "pink_earth_global"]},
                },
            },
            {
                "command_type": "register_state_machine",
                "payload": {
                    "key": "deployment_status",
                    "spec": {"states": ["standby", "deployed", "destroyed", "smuggled_active"]},
                },
            },
            {
                "command_type": "register_state_machine",
                "payload": {
                    "key": "actor_status",
                    "spec": {"states": ["active", "hiding_ill", "pursuing", "compromised", "mobilizing"]},
                },
            },
            {
                "command_type": "register_scale_ladder",
                "payload": {
                    "key": "earth_2072_scales",
                    "spec": {
                        "frames": {
                            "sf_global_earth": {"label": "2072 全球地缘", "unit_label": "km", "scale_order": 5},
                            "sf_east_china": {"label": "华东长三角战区", "unit_label": "km", "scale_order": 3},
                            "sf_jiankang_city": {"label": "建康市核心战场", "unit_label": "m", "scale_order": 1},
                        }
                    },
                },
            },
            {
                "command_type": "add_scale_frame",
                "payload": {
                    "frame_id": "sf_global_earth",
                    "domain_id": "default",
                    "label": "2072 全球地缘",
                    "scale_order": 5,
                    "unit_label": "km",
                    "meters_equivalent": 1000.0,
                },
            },
            {
                "command_type": "add_scale_frame",
                "payload": {
                    "frame_id": "sf_east_china",
                    "domain_id": "default",
                    "label": "华东长三角战区",
                    "parent_frame_id": "sf_global_earth",
                    "scale_order": 3,
                    "unit_label": "km",
                    "meters_equivalent": 1000.0,
                },
            },
            {
                "command_type": "add_scale_frame",
                "payload": {
                    "frame_id": "sf_jiankang_city",
                    "domain_id": "default",
                    "label": "建康市核心战场",
                    "parent_frame_id": "sf_east_china",
                    "scale_order": 1,
                    "unit_label": "m",
                    "meters_equivalent": 1.0,
                },
            },
            # Real Earth backdrop (cesium_earth, no abstract cosmology)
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
                            "sites": [
                                {
                                    "entity_id": s["id"],
                                    "name": s["name"],
                                    "lat": s["lat"],
                                    "lon": s["lon"],
                                    "alt_m": s["alt_m"],
                                }
                                for s in SITES
                            ],
                        },
                    },
                },
            },
        ]

        # 1. Geographic sites & facilities
        for s in SITES:
            xyz = geo_to_xyz(s["lat"], s["lon"], s["alt_m"] / 1000.0)
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": s["id"],
                        "name": s["name"],
                        "entity_type": s["type"],
                        "focus_tier": s["tier"],
                        "attrs": {
                            "region": s["region"],
                            "summary": s["summary"],
                            "geo": {"lat": s["lat"], "lon": s["lon"], "alt_m": s["alt_m"]},
                        },
                    },
                }
            )
            commands.append(
                {
                    "command_type": "set_anchor",
                    "payload": {
                        "anchor_id": f"anc_{s['id']}",
                        "entity_id": s["id"],
                        "manifold_id": "mf_earth_2072",
                        "scale_frame_id": "sf_jiankang_city" if "建康" in s["region"] else "sf_global_earth",
                        "coords": xyz,
                        "valid_from": 0.0,
                        "valid_to": 12.0,
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_visual_binding",
                    "payload": {
                        "binding_id": f"vb_{s['id']}",
                        "entity_id": s["id"],
                        "shape": "octahedron" if s["type"] == "military_base" else ("cylinder" if s["type"] == "city" else "box"),
                        "color": s["color"],
                        "scale": s["scale"],
                    },
                }
            )

        # 2. Factions
        for f in FACTIONS:
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": f["id"],
                        "name": f["name"],
                        "entity_type": "faction",
                        "focus_tier": "major",
                        "attrs": {"summary": f["summary"]},
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_capability",
                    "payload": {
                        "capability_id": f"cap_{f['id']}_dist",
                        "entity_id": f["id"],
                        "capability_type": "Distributed",
                        "params": {"scope": "global_2072"},
                    },
                }
            )

        # 3. Core & secondary characters + AI entities
        for c in CHARACTERS:
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": c["id"],
                        "name": c["name"],
                        "entity_type": c["type"],
                        "focus_tier": c["tier"],
                        "attrs": {"faction_id": c["faction"], "summary": c["summary"]},
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_edge",
                    "payload": {
                        "edge_id": f"edge_mem_{c['id']}",
                        "contract_id": "membership",
                        "source_id": c["id"],
                        "target_id": c["faction"],
                        "projection": "faction",
                        "valid_from": 0.0,
                        "valid_to": 12.0,
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_visual_binding",
                    "payload": {
                        "binding_id": f"vb_{c['id']}",
                        "entity_id": c["id"],
                        "shape": "sphere" if c["type"] == "ai_entity" else "prism",
                        "color": c["color"],
                        "scale": [0.30, 0.30, 0.30],
                    },
                }
            )

        # 4. All 19 Azoth SRT Squad Members
        squad_colors = {"ALPHA": "#e05a3f", "BRAVO": "#4f86c6", "CHARLIE": "#67a875", "DELTA": "#b58245"}
        site_map = {s["id"]: s for s in SITES}
        for m in SRT_MEMBERS:
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": m["id"],
                        "name": m["name"],
                        "entity_type": "squad_member",
                        "focus_tier": "minor",
                        "attrs": {
                            "faction_id": "fac_azoth_srt",
                            "squad": m["squad"],
                            "summary": f"艾佐斯SRT {m['squad']}小队职业雇佣兵；24日获50万美元奖金，26日18:50完好集结于大胜关24号仓库。",
                        },
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_edge",
                    "payload": {
                        "edge_id": f"edge_srt_{m['id']}",
                        "contract_id": "membership",
                        "source_id": m["id"],
                        "target_id": "fac_azoth_srt",
                        "projection": "faction",
                        "valid_from": 0.0,
                        "valid_to": 12.0,
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_edge",
                    "payload": {
                        "edge_id": f"edge_cmd_{m['id']}",
                        "contract_id": "commanded_by",
                        "source_id": m["id"],
                        "target_id": "char_jiulong",
                        "projection": "command",
                        "valid_from": 0.0,
                        "valid_to": 12.0,
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_visual_binding",
                    "payload": {
                        "binding_id": f"vb_{m['id']}",
                        "entity_id": m["id"],
                        "shape": "prism",
                        "color": squad_colors[m["squad"]],
                        "scale": [0.22, 0.22, 0.22],
                    },
                }
            )

        # 5. Weapons, Tech & Bioweapons
        for eq in EQUIPMENT_AND_BIO:
            s = site_map[eq["loc"]]
            commands.append(
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": eq["id"],
                        "name": eq["name"],
                        "entity_type": eq["type"],
                        "focus_tier": "major" if eq["type"] == "bioweapon" else "minor",
                        "attrs": {"owner_id": eq["owner"], "summary": eq["summary"]},
                    },
                }
            )
            commands.append(
                {
                    "command_type": "set_anchor",
                    "payload": {
                        "anchor_id": f"anc_{eq['id']}",
                        "entity_id": eq["id"],
                        "container_id": eq["loc"],
                        "manifold_id": "mf_earth_2072",
                        "coords": geo_to_xyz(s["lat"], s["lon"], s["alt_m"] / 1000.0 + 0.15),
                        "valid_from": 0.0,
                        "valid_to": 10.0,
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_edge",
                    "payload": {
                        "edge_id": f"edge_own_{eq['id']}",
                        "contract_id": "operates",
                        "source_id": eq["owner"],
                        "target_id": eq["id"],
                        "projection": "logistics",
                        "valid_from": 0.0,
                        "valid_to": 12.0,
                    },
                }
            )
            commands.append(
                {
                    "command_type": "add_visual_binding",
                    "payload": {
                        "binding_id": f"vb_{eq['id']}",
                        "entity_id": eq["id"],
                        "shape": "octahedron" if eq["type"] == "bioweapon" else "box",
                        "color": eq["color"],
                        "scale": [0.24, 0.24, 0.24],
                    },
                }
            )

        # 6. Extra Richer Relation Edges (command, rivalry, kinship, alliance)
        extra_edges: list[tuple[str, str, str, str, str]] = [
            ("edge_rel_vj_wesker", "kinship", "char_vj", "char_wesker", "family"),
            ("edge_rel_oz_gilvie", "kinship", "char_oz", "char_gilvie", "family"),
            ("edge_rel_leonard_gilvie", "marriage", "char_leonard", "char_gilvie", "family"),
            ("edge_rel_john_leon_k", "kinship", "char_john_kennedy", "char_leon_kennedy", "family"),
            ("edge_rel_john_rip", "recommended", "char_john_kennedy", "char_rip", "command"),
            ("edge_rel_gates_jobe", "dispatched", "char_gates_jr", "char_jobe", "command"),
            ("edge_rel_leonard_mars", "owns_ai", "char_leonard", "char_mars", "logistics"),
            ("edge_rel_wesker_jiulong", "command_tension", "char_wesker", "char_jiulong", "command"),
            ("edge_rel_leonard_mellon", "rivalry", "char_leonard", "char_steven_mellon", "politics"),
            ("edge_rel_jiulong_boxilai", "hostile", "char_jiulong", "char_boxilai", "politics"),
            ("edge_rel_seers_gaia", "symbiosis", "char_seers", "char_gaia_girl", "biology"),
            ("edge_rel_srt_azoth", "sub_unit", "fac_azoth_srt", "fac_azoth", "faction"),
            ("edge_rel_baker_martin", "kinship", "char_baker_alberstein", "char_martin_alberstein", "family"),
        ]
        for eid, cid, src, dst, proj in extra_edges:
            commands.append(
                {
                    "command_type": "add_edge",
                    "payload": {
                        "edge_id": eid,
                        "contract_id": cid,
                        "source_id": src,
                        "target_id": dst,
                        "projection": proj,
                        "valid_from": 0.0,
                        "valid_to": 12.0,
                    },
                }
            )

        # 7. Time-sequenced physical trajectories (strictly non-overlapping intervals!)
        trajectories: list[tuple[str, str, float, float]] = [
            # SEERS & AI
            ("char_seers", "loc_ny_alberstein", 0.0, 1.15),
            ("char_seers", "loc_puhu", 1.15, 1.65),
            ("char_seers", "loc_qilin_industrial", 1.65, 2.52),
            ("char_seers", "loc_qilin_landfill", 2.52, 10.0),
            ("char_suigintou", "loc_ny_alberstein", 0.0, 1.15),
            ("char_suigintou", "loc_puhu", 1.15, 1.65),
            ("char_suigintou", "loc_qilin_slum", 1.65, 10.0),
            ("char_gaia_girl", "loc_qilin_landfill", 0.0, 10.0),
            ("char_mars", "loc_los_angeles", 0.0, 10.0),
            # Wood
            ("char_wood", "loc_ny_alberstein", 0.0, 1.15),
            ("char_wood", "loc_puhu", 1.15, 1.65),
            ("char_wood", "loc_qilin_industrial", 1.65, 2.70),
            ("char_wood", "loc_lamb_shelter", 2.70, 3.40),
            ("char_wood", "loc_qilin_slum", 3.40, 10.0),
            # Jiulong
            ("char_jiulong", "loc_puhu", 0.0, 2.20),
            ("char_jiulong", "loc_jiankang", 2.20, 3.45),
            ("char_jiulong", "loc_baohuashan", 3.45, 3.75),
            ("char_jiulong", "loc_jiankang_hilton", 3.75, 3.95),
            ("char_jiulong", "loc_xiayan_hq", 3.95, 4.50),
            ("char_jiulong", "loc_baotaqiao", 4.50, 4.68),
            ("char_jiulong", "loc_qilin_landfill", 4.68, 4.77),
            ("char_jiulong", "loc_dashengguan_wh24", 4.77, 10.0),
            # Wesker
            ("char_wesker", "loc_puhu", 0.0, 2.25),
            ("char_wesker", "loc_jiankang", 2.25, 4.75),
            ("char_wesker", "loc_dashengguan_wh24", 4.75, 10.0),
            # Azoth US Execs & Aristocrats
            ("char_leonard", "loc_los_angeles", 0.0, 4.90),
            ("char_leonard", "loc_montana_farm", 4.90, 10.0),
            ("char_vj", "loc_los_angeles", 0.0, 4.90),
            ("char_vj", "loc_montana_farm", 4.90, 10.0),
            ("char_oz", "loc_montana_farm", 0.0, 10.0),
            ("char_gates_jr", "loc_los_angeles", 0.0, 10.0),
            ("char_john_kennedy", "loc_los_angeles", 0.0, 10.0),
            ("char_leon_kennedy", "loc_los_angeles", 0.0, 10.0),
            ("char_gilvie", "loc_los_angeles", 0.0, 10.0),
            ("char_jerry_banks", "loc_los_angeles", 0.0, 10.0),
            ("char_lady_lawrence", "loc_los_angeles", 0.0, 10.0),
            ("char_modino", "loc_los_angeles", 0.0, 10.0),
            ("char_king_richard", "loc_los_angeles", 0.0, 10.0),
            ("char_steven_mellon", "loc_los_angeles", 0.0, 10.0),
            ("char_baker_alberstein", "loc_ny_alberstein", 0.0, 10.0),
            ("char_martin_alberstein", "loc_ny_alberstein", 0.0, 10.0),
            # Frontline specialists & officials
            ("char_rip", "loc_xiayan_red30", 0.0, 4.75),
            ("char_rip", "loc_dashengguan_wh24", 4.75, 10.0),
            ("char_jobe", "loc_puhu", 0.0, 4.75),
            ("char_jobe", "loc_dashengguan_wh24", 4.75, 10.0),
            ("char_smith_cn", "loc_yanjing", 0.0, 3.75),
            ("char_smith_cn", "loc_xiayan_hq", 3.75, 10.0),
            ("char_boxilai", "loc_puhu", 0.0, 10.0),
            ("char_diego", "loc_washington_dc", 0.0, 3.75),
            ("char_diego", "loc_xiayan_hq", 3.75, 10.0),
            ("char_hoffman", "loc_ny_alberstein", 0.0, 3.70),
            ("char_hoffman", "loc_xiayan_hq", 3.70, 4.77),
            ("char_hoffman", "loc_dashengguan_wh24", 4.77, 10.0),
            ("char_xavier", "loc_lamb_shelter", 0.0, 10.0),
        ]

        # Add clean non-overlapping trajectories for all 19 SRT members
        for m in SRT_MEMBERS:
            if m["init_loc"] != "loc_jiankang":
                trajectories.append((m["id"], m["init_loc"], 0.0, 2.33))
                trajectories.append((m["id"], "loc_jiankang", 2.33, 4.76))
            else:
                trajectories.append((m["id"], "loc_jiankang", 0.0, 4.76))
            trajectories.append((m["id"], "loc_dashengguan_wh24", 4.76, 10.0))

        # Supersede legacy v1 anchor id `anc_traj_char_rip_25` so Rip has a single clean interval
        s_red30 = site_map["loc_xiayan_red30"]
        commands.append(
            {
                "command_type": "set_anchor",
                "payload": {
                    "anchor_id": "anc_traj_char_rip_25",
                    "entity_id": "char_rip",
                    "container_id": "loc_xiayan_red30",
                    "manifold_id": "mf_earth_2072",
                    "coords": geo_to_xyz(s_red30["lat"], s_red30["lon"], s_red30["alt_m"] / 1000.0 + 0.2),
                    "valid_from": 0.0,
                    "valid_to": 4.75,
                },
            }
        )
        for idx, (ent_id, loc_id, t0, t1) in enumerate(trajectories):
            s = site_map[loc_id]
            commands.append(
                {
                    "command_type": "set_anchor",
                    "payload": {
                        "anchor_id": f"anc_traj_{ent_id}_{loc_id}",
                        "entity_id": ent_id,
                        "container_id": loc_id,
                        "manifold_id": "mf_earth_2072",
                        "coords": geo_to_xyz(s["lat"], s["lon"], s["alt_m"] / 1000.0 + 0.2),
                        "valid_from": t0,
                        "valid_to": t1,
                    },
                }
            )

        # 8. State transitions (SEERS containment + bioweapon deployment states)
        commands.extend(
            [
                {
                    "command_type": "set_state",
                    "payload": {
                        "state_id": "st_seers_0",
                        "entity_id": "char_seers",
                        "machine_id": "seers_containment",
                        "value": "contained_ny",
                        "valid_from": 0.0,
                        "valid_to": 1.15,
                    },
                },
                {
                    "command_type": "set_state",
                    "payload": {
                        "state_id": "st_seers_1",
                        "entity_id": "char_seers",
                        "machine_id": "seers_containment",
                        "value": "in_transit",
                        "valid_from": 1.15,
                        "valid_to": 2.79,
                    },
                },
                {
                    "command_type": "set_state",
                    "payload": {
                        "state_id": "st_seers_2",
                        "entity_id": "char_seers",
                        "machine_id": "seers_containment",
                        "value": "escaped_spreading",
                        "valid_from": 2.79,
                        "valid_to": 10.0,
                    },
                },
                {
                    "command_type": "set_state",
                    "payload": {
                        "state_id": "st_lickers_deployed",
                        "entity_id": "bio_lickers",
                        "machine_id": "deployment_status",
                        "value": "deployed",
                        "valid_from": 2.0,
                        "valid_to": 3.15,
                    },
                },
                {
                    "command_type": "set_state",
                    "payload": {
                        "state_id": "st_lickers_destroyed",
                        "entity_id": "bio_lickers",
                        "machine_id": "deployment_status",
                        "value": "destroyed",
                        "valid_from": 3.15,
                        "valid_to": 10.0,
                    },
                },
                {
                    "command_type": "set_state",
                    "payload": {
                        "state_id": "st_tyrant_smuggled",
                        "entity_id": "bio_tyrant_smuggled",
                        "machine_id": "deployment_status",
                        "value": "smuggled_active",
                        "valid_from": 4.0,
                        "valid_to": 10.0,
                    },
                },
            ]
        )

        # 9. Main timeline events
        for ev in MAIN_EVENTS:
            commands.append(
                {
                    "command_type": "add_event",
                    "payload": {
                        "event_id": ev["id"],
                        "label": ev["label"],
                        "scope_entity_id": ev["scope"],
                        "participant_ids": ev["participants"],
                        "occurred_at": ev["t0"],
                        "occurred_end": ev["t1"],
                    },
                }
            )

        # 10. All 8 Belnap epistemic asymmetries (16 paired conflicting claims)
        claims = [
            # Asymmetry 1: Wood's surrender delusion vs NSA shoot-on-sight
            ("clm_wood_bounty_self", "char_wood", "surrender_outcome", "protected_high_value_asset", "char_wood", 2.60, 10.0),
            ("clm_nsa_kill_order", "char_wood", "surrender_outcome", "interrogate_then_execute_shoot_on_sight", "fac_us_gov", 3.25, 10.0),
            # Asymmetry 2: Lamb Shelter police cordon cause (Wood thinks manhunt vs VIP escort)
            ("clm_church_police_wood", "loc_lamb_shelter", "police_cordon_cause", "targeted_manhunt_for_wood", "char_wood", 3.30, 10.0),
            ("clm_church_police_truth", "loc_lamb_shelter", "police_cordon_cause", "zijinshan_vip_escort_after_riot", "char_smith_cn", 3.85, 10.0),
            # Asymmetry 3: SEERS 8 distributed seeds & rats vs official 2km landfill perimeter
            ("clm_official_containment", "char_seers", "containment_status", "localized_near_qilin_landfill_2km", "fac_chines_gov", 4.70, 5.5),
            ("clm_seers_8_seeds", "char_seers", "containment_status", "escaped_with_8_distributed_seeds_and_rat_hosts", "char_wesker", 4.30, 10.0),
            # Asymmetry 4: Wanted poster tampered face (72h official blindspot)
            ("clm_wanted_photo_tampered_wood", "char_wood", "wanted_poster_face", "tampered_by_seers", "char_wood", 2.58, 10.0),
            ("clm_wanted_photo_official_blind", "char_wood", "wanted_poster_face", "assumed_authentic", "fac_us_gov", 2.00, 4.85),
            # Asymmetry 5: Extinction-level singularity threat vs bureaucratic bioweapon framing
            ("clm_threat_extinction_azoth", "char_seers", "threat_classification", "singularity_extinction_before_dec28_1800", "char_mars", 2.20, 10.0),
            ("clm_threat_bioweapon_gov", "char_seers", "threat_classification", "manageable_nsds_bioweapon_political_chip", "fac_us_gov", 2.20, 10.0),
            # Asymmetry 6: Jiulong's death-wish private agenda vs alliance cooperation expectation
            ("clm_jiulong_motive_coop", "char_jiulong", "operational_loyalty", "bought_by_10g_antimatter_to_capture_wood", "char_leonard", 2.80, 10.0),
            ("clm_jiulong_motive_true", "char_jiulong", "operational_loyalty", "seeks_death_duel_with_singularity_will_kill_wood", "char_jiulong", 3.50, 10.0),
            # Asymmetry 7: VJ's secret MAD + smuggled Tyrant vs partners' delayed realization
            ("clm_vj_mad_plan", "fac_chimera", "strategic_objective", "mad_13_competitors_and_tyrant_smuggled", "char_vj", 4.50, 10.0),
            ("clm_leonard_expected_coop", "fac_chimera", "strategic_objective", "joint_containment_only", "char_leonard", 2.00, 4.95),
            # Asymmetry 8: Jiulong's wiretap suspicion vs Wesker/MARS behavioral modeling
            ("clm_jiulong_wiretap_fear", "char_jiulong", "mind_read_source", "suspected_vrd_ai_wiretap_by_azoth", "char_jiulong", 3.90, 10.0),
            ("clm_wesker_mars_modeling", "char_jiulong", "mind_read_source", "new_sapiens_and_mars_behavioral_prediction", "char_wesker", 3.90, 10.0),
        ]
        for cid, subj, pred, val, src, t0, t1 in claims:
            commands.append(
                {
                    "command_type": "add_claim",
                    "payload": {
                        "claim_id": cid,
                        "subject_id": subj,
                        "predicate": pred,
                        "value": val,
                        "source_id": src,
                        "valid_from": t0,
                        "valid_to": t1,
                    },
                }
            )

        res = sdk.commit(SANDBOX_ID, commands)
        if not res.get("committed"):
            raise RuntimeError(f"Failed to commit {SANDBOX_ID}: {res.get('diagnostics')}")

        # Parallel branch: prologue "Redemption" 7-day Pink Earth apocalypse
        sdk.fork_branch(SANDBOX_ID, branch_id="redemption_apocalypse", parent_branch_id="main")
        apoc_events = [
            {
                "command_type": "add_event",
                "branch_id": "redemption_apocalypse",
                "payload": {
                    "event_id": "ev_apoc_underground",
                    "label": "救赎支线：SEERS与畸形少女在垃圾场及建康地下完成生态演化（12/24–28）",
                    "scope_entity_id": "loc_qilin_landfill",
                    "participant_ids": ["char_seers", "char_gaia_girl", "loc_qilin_landfill", "loc_jiankang"],
                    "occurred_at": 2.8,
                    "occurred_end": 6.8,
                },
            },
            {
                "command_type": "add_event",
                "branch_id": "redemption_apocalypse",
                "payload": {
                    "event_id": "ev_apoc_east_china_pacific",
                    "label": "救赎支线：SEERS席卷华东、长江与太平洋并改写全球大气与地壳（12/29–31）",
                    "scope_entity_id": "loc_jiankang",
                    "participant_ids": ["char_seers", "char_gaia_girl", "loc_jiankang", "loc_puhu", "loc_yanjing"],
                    "occurred_at": 7.0,
                    "occurred_end": 9.9,
                },
            },
            {
                "command_type": "add_event",
                "branch_id": "redemption_apocalypse",
                "payload": {
                    "event_id": "ev_apoc_pink_earth",
                    "label": "救赎支线：2073年1月1日“粉红色地球”成型并向月球与太阳系扩散",
                    "scope_entity_id": "loc_jiankang",
                    "participant_ids": ["char_seers", "char_gaia_girl"],
                    "occurred_at": 10.0,
                    "occurred_end": 10.5,
                },
            },
        ]
        sdk.commit(SANDBOX_ID, apoc_events)

        # 11. Ingest all 5+1 novel chapter manuscripts
        ingested_chapters: list[dict[str, Any]] = []
        for ch in CHAPTER_SPECS:
            src_path = NOVEL_SRC_DIR / ch["filename"]
            if src_path.exists():
                content = src_path.read_text(encoding="utf-8-sig")
            else:
                content = ""
            sdk.upsert_chapter(
                SANDBOX_ID,
                ch["chapter_id"],
                title=ch["title"],
                summary=ch["summary"],
                order_key=ch["order_key"],
                world_time=ch["world_time"],
                branch_id=ch["branch_id"],
                entity_ids=ch["entity_ids"],
                event_ids=ch["event_ids"],
                content=content,
                metadata={"source_filename": ch["filename"], "char_count": len(content)},
            )
            ingested_chapters.append(
                {
                    "chapter_id": ch["chapter_id"],
                    "branch_id": ch["branch_id"],
                    "char_count": len(content),
                }
            )

        # 12. Mount the persistent declarative Clingo ASP plugin
        asp_manifest = load_asp_plugin_manifest()
        mount_res = sdk.mount_plugin(SANDBOX_ID, asp_manifest)
        if not mount_res.get("committed"):
            raise RuntimeError(f"Failed to mount ASP plugin: {mount_res.get('diagnostics')}")
    finally:
        sdk.close()

    # 13. Fresh-SDK cross-session verification (positive + negative rehearse)
    verify_sdk = WorldSandboxSDK(db_path=str(db_path))
    try:
        mounted_plugins = verify_sdk.list_plugins(SANDBOX_ID).get("mounted", [])
        chapters_list = verify_sdk.list_chapters(SANDBOX_ID)

        # Positive rehearse at t=4.8 (DAY SET evening): expect 0 errors
        pos_res = verify_sdk.rehearse(SANDBOX_ID, [], t=4.8, branch_id="main")
        pos_diags = pos_res.get("diagnostics") or []
        pos_errors = [d for d in pos_diags if d.get("severity") == "error"]
        pos_warnings = [d for d in pos_diags if d.get("severity") == "warning"]
        pos_infos = [d for d in pos_diags if d.get("severity") == "info"]

        # Negative rehearse at t=4.8: try placing char_wood simultaneously in NY while in Qilin slum
        neg_res = verify_sdk.rehearse(
            SANDBOX_ID,
            [
                {
                    "command_type": "set_anchor",
                    "payload": {
                        "anchor_id": "anc_illegal_wood_dual_test",
                        "entity_id": "char_wood",
                        "container_id": "loc_ny_alberstein",
                        "manifold_id": "mf_earth_2072",
                        "coords": geo_to_xyz(40.7128, -74.0060, 0.2),
                        "valid_from": 4.0,
                        "valid_to": 6.0,
                    },
                }
            ],
            t=4.8,
            branch_id="main",
        )
        neg_diags = neg_res.get("diagnostics") or []
        neg_errors = [d for d in neg_diags if d.get("severity") == "error"]

        return {
            "sandbox_id": SANDBOX_ID,
            "committed_commands": len(commands) + len(apoc_events),
            "counts": {
                "sites": len(SITES),
                "factions": len(FACTIONS),
                "core_and_secondary_characters_ai": len(CHARACTERS),
                "srt_squad_members": len(SRT_MEMBERS),
                "equipment_and_bioweapons": len(EQUIPMENT_AND_BIO),
                "main_events": len(MAIN_EVENTS),
                "apocalypse_branch_events": len(apoc_events),
                "belnap_claims": len(claims),
                "chapters": len(chapters_list),
                "chapters_total_chars": sum(c["char_count"] for c in ingested_chapters),
            },
            "mounted_plugins": [
                {"plugin_id": p.get("plugin_id"), "status": p.get("status"), "asp_rule_count": p.get("asp_rule_count")}
                for p in mounted_plugins
            ],
            "positive_rehearse_t4_8": {
                "errors": len(pos_errors),
                "warnings": len(pos_warnings),
                "infos": len(pos_infos),
                "warning_codes": [d.get("code") for d in pos_warnings],
                "info_summary": [f"{d.get('code')}:{d.get('message')}" for d in pos_infos],
            },
            "negative_rehearse_dual_location": {
                "blocked": len(neg_errors) > 0,
                "error_count": len(neg_errors),
                "error_details": [
                    {"code": d.get("code"), "rule_id": d.get("rule_id"), "message": d.get("message")}
                    for d in neg_errors
                ],
            },
        }
    finally:
        verify_sdk.close()


if __name__ == "__main__":
    from scripts.audit_zetianji_2072 import run_audit
    from scripts.finalize_zetianji_2072 import finalize_zetianji
    from scripts.merge_zetianji_audit import merge_audit

    base = build_zetianji_2072()
    merged = merge_audit()
    finalized = finalize_zetianji()
    audit = run_audit()
    print(json.dumps({"base": base, "merged": merged, "finalized": finalized, "audit": audit}, ensure_ascii=False, indent=2))
