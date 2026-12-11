# 材质 / 资源挂载审计（nirn_unified）

审计时间：2026-12-10。方法：`world_sandbox.db` 事实库 ↔ 磁盘资产 ↔ 无头 Edge 真实 GPU 运行期探针（`scripts/perf_probe.py --dump-js`）。

## 一句话结论

资产侧没有"做了没存"：磁盘 221 个资产文件，数据库声明的 221 个 URL，一一对得上，0 缺失、0 冗余。真正的问题在**接线**：有 6 个贴图每次运行都 404、12 个实体级模型从来没被任何代码读取、13 张省界蒙版和 2 张河道/边界底图属于"声明了但没人读"，另有 9 个渲染插件模块从未被 import。

## 复现命令

```powershell
python scripts\perf_probe.py --views orrery_hall,planet,continent,closeup --samples 1 --settle 4 `
  --warmup 22 --drive off --dump-js "@scripts/audit_bindings.js" --out out.json
python scripts\perf_probe.py --views skyrim --samples 8 --settle 12 --warmup 22 --drive off `
  --dump-js "@scripts/audit_bindings.js" --out out_skyrim.json
```

`--dump-js` 是本次给探针加的能力：每个机位采样结束后执行一段 JS，结果落在 report 的 `views/<id>/dump` 里。`scripts/audit_census.js` 做材质/贴图普查，`scripts/audit_bindings.js` 抓实际请求、404 和面材质贴图槽。

## 1. 材质现状：不是"没用上"，是"按视角挂载"

场景内 **1086 个唯一材质 / 150 个贴图对象 / 0 个空 image 贴图槽**（声明了贴图槽但图片没加载的那种，一条都没有）。

单个机位真正参与可见渲染的材质数量（同一次运行内按机位取样）：

- 行星轨道（离球心 2.25R）84
- 大陆全景 617
- 帝都近景 624
- 奥比斯高空 103

差额都是按视角切换的整套外壳（`conceptual_root`、`poincare_ball_auxiliary_shell` 等）被 `visible=false` 挂起，不是漏挂，但确实占着 scene 常驻内存：**同一时刻有 460–1000 个材质挂在不可见节点上**。

面材质实绑（近景实测）：albedo/normal/roughness 各 4096×2048、biome mask 4096×2048、splat 三张 4096×4096、三个 `uRegionAlbedo/Normal` 槽 2048×1408 按省域流式换图——贴图管线是通的。

## 2. 真的没挂上（按严重度）

**A. 6 个贴图每次都 404，帝都巨城的塔身/雕饰 PBR 全降级**（已于 2026-12-11 处理，见第 6 节）

- `megacity_textures/hero_tower_albedo.webp` / `_normal` / `_roughness`
- `megacity_textures/trim_albedo.webp` / `_normal` / `_roughness`

URL 不是数据库给的，是 `planetary_cdlod.js:3140` 用 hero tower 的目录拼出来的约定路径（`${heroTowerDir}/megacity_textures/...`），而 `.world_sandbox_assets/nirn_unified/` 下根本没有 `megacity_textures` 这个组（14 个组里没有它）。结果就是这 6 张图静默失败，堆叠城市的 PBR 走程序化兜底。

> 更正（2026-12-11）：本节初版还怀疑 `orrery_cathedral` 资产包（3 张）也 404，实测**是误判**。该包走的是另一条路径 `/assets/orrery_cathedral/`（服务端把 `/assets/<x>` 优先解析到 `world_sandbox/web/static/assets/<x>`），22 张贴图全部存在且全部加载成功（`assetStatus = {total:22, loaded:22, failed:0}`）。当时审计脚本按字面量 `/assets/` 过滤，漏掉了代码里转义成 `/%61ssets/` 的那批 URL，才把它们误算进缺失。

**B. 12 个实体级模型从来没被渲染过**

实体 `attrs.model_url` 字段在全前端 0 处读取（只有 `surface_models` / `instanced_scatter` 里的 `model_url` 会被挂）。受影响的正是那批"博物馆级"资产：

- `models_l5/amulet_of_kings.glb`（众王护符）
- `models_l5/elder_scroll.glb`（上古卷轴）
- `models_l5/heart_of_lorkhan.glb`（洛克汗之心）
- `models_l5/kagrenac_tools.glb`（卡格瑞纳克工具）
- `models_l3/ic_outer_ring_wall.glb`（帝都外环城墙）
- `models_l4/council_chamber_cutaway.glb`（议事厅剖切）
- `models_l1/` 下 6 座塔的同源高模（adamantine_tower、white_gold_tower、red_mountain_caldera、snow_throat_monastery、green_sap_graht、crystal_like_law）

这 12 个 URL 只出现在 entity 的 `attrs` 里，不在任何会被挂载的清单里，所以一次都没请求过。

**C. 9 张省界蒙版 + 1 张省界底图 + 1 张河道图，属于"写了没人读"**

- `provincial_4k/*/border_mask.png` ×9、`tamriel_textures/tamriel_albedo_4k_borders.png`：只在 `detail_regions[]` 里声明，而加载器只读顶层 `params.border_mask_url`（`planetary_cdlod.js:697`），这个顶层字段在本卡带里是 `null`。实际省界线是拿道路 SDF 的 B 通道画的（`surface.js:743`，`borderFocusMask = focusSample.b`），所以这 10 张图一次都没请求。
- `tamriel_textures/tamriel_rivers_4k.png`：唯一的读取点在 `heightmap_terrain.js:773`，而该模块从未被 import，河道大图同样从未请求（运行时河道走的是 `road_sdf_*.png` 的 G 通道）。
- `params.bump_url` 与 `heightmap_url` 指向同一张 `planet/nirn_height_refined_4k.png`，这个键本身没人读（只有 `textured_globe.js:891` 读），好在图仍然通过 `heightmap_url` 加载，不产生额外浪费。

**D. 9 个渲染插件模块 + 注册表从未被加载（约 373 KB）**

`planar_grid`、`vortex_fractal`、`world_tree_pulse`、`quantum_foam`、`fractured_body`、`mathematical_nebula_layer`（36 KB）、`heightmap_terrain`（104 KB）、`planetary_interior_shell`（54 KB）、`textured_globe`（147 KB，只剩遗留命名引用），以及 `render_plugin_registry.js` 本身。

注意这是"能力闲置"而不是"坏掉"：backdrop 是按数据库里的 `renderer_url` 动态 import 的（`scene_engine.js:1741`），而库里 17 个流形全部指向 `planetary_cdlod.js`，所以这些插件没有任何世界卡带会选中它们。

## 3. 数据库声明了、引擎从不读的字段

在 `backdrop_spec.params` 里被写入、但全前端 0 处引用的键：

`wheel_spokes`、`outer_planes`、`satellite_count`、`oblivion_void_count`、`oblivion_voids`、`magnus_aperture`、`cathedral_armillary`、`tamriel_bounds`、`cdlod_levels`、`cdlod_patch_segments`、`fade_start_altitude`、`fade_end_altitude`、`cultural_observers`、`coord_mode`、`default_medium`。

其中前 7 个是"同一件事的旧命名"：外壳实际读的是 `satellites`、`void_windows`、`orrery_rings`、`outer_ring_radius`、`solar_aperture_angle`。也就是说天文结构是数据驱动的，但这批平行别名是死的——数据库里那套 8 轮辐 / 10 卫星 / 16 湮灭虚空 / 玛格努斯光圈坐标（例如 `magnus_aperture.position = [0, 23.5, -28.5]`）不会影响任何画面。`cdlod_levels` / `cdlod_patch_segments` 同理：几何细分实际走 `max_depth` / `chunk_segments`。

## 4. 数据本身的一处隐患：省域包围盒大面积重叠

16 个省域里 **39 对包围盒互相重叠**，其中 `cyrodiil` 与 `prov_cyrodiil` 完全重合（100%×100%），`skyrim` 与 `prov_skyrim` 100%×72%，`prov_morrowind` 与 `prov_skyrim` 各覆盖 48%。

实测后果：把相机放到 lat 35 / lon -45（天际省范围内）时，`activeSlots` 是 `["tamriel", "prov_morrowind", "skyrim"]`，生物群系和道路蒙版取的是**晨风省的 4K 图**，只有无缝补丁取到了天际省。就画面而言能看（有雪线、苔原、诺德建筑、省界线），但省域贴图在重叠区是错的。

## 5. 建议的修复顺序

1. 补 `megacity_textures` 六张图，或改成"存在才挂"（先把 `render_plugin_registry.CartridgeAssetManifestClient.hasAsset` 接进加载路径，别让 6 个 404 每次都白打）。
2. 决定 `attrs.model_url` 这批圣物/城墙/剖切模型怎么挂：进实体拾取面板、或作为桌面圣物陈列、或明确删掉字段。现在是最典型的"做了没进门"。
3. 省界蒙版二选一：要么删掉 `detail_regions[].border_mask_url`（承认省界线由道路 SDF 的 B 通道画），要么在区域流式里真的加载它。
4. 清理 15 个死键，把旧命名从写入端收敛掉，避免以后有人以为改它有用。
5. 清点 9 个未挂载插件：能进卡带能力的留（并补一条最小冒烟测试证明可挂），纯遗留的删，避免下次审计还要重新判断。

## 6. 已补齐（2026-12-11）

### 6.1 资源请求加"卡带存在性门控"，6 个 404 归零

接线方式（`planetary_cdlod.js` 顶部新增 24 行）：

- import `CartridgeAssetManifestClient`（`render_plugin_registry.js`，此前是全库死代码）。
- `createBackdrop` 里解析一次 `/api/cartridges/<sandbox>/manifest`，得到该卡带真实存在的文件集合；`hasCartridgeAsset(url)` 接受 `/assets/<sandbox>/<rel>` 与转义形式 `/%61ssets/...` 两种写法，剥出相对路径后查集合。
- 帝都巨城：`trimTextureUrls` / `heroTowerTextureUrls` 只在 `megacity_textures/trim_albedo.webp`、`hero_tower_albedo.webp` 真实存在时才注入，否则完全不注入，直接用程序化石材（带 bumpMap）——不再是"先请求、失败了再静默兜底"。
- 大教堂：`createCathedralOrreryShell` 新增 `assetPackExists` 入参，`loadCathedralAssetTex` 在请求前先查，缺失则 `assetStatus.skipped += 1` 并返回 `null`（所有调用点都是 `onLoad` 回调式，返回 null 安全）。

验证（`perf_probe.py --dump-js @scripts/audit_bindings.js`）：`orrery_hall` 与 `closeup` 两个机位 `failed = 0`，`megacity_textures` 请求数 0；`cats` 状态 `{total:22, loaded:22, failed:0, skipped:0}`，说明该包本来就全在，门控没有误伤。画面无变化（近景城市仍为程序化石材，观感与原状一致）。

### 6.2 12 个实体级模型：已按你的要求删除（方案作废）

先测量，再定方案。解析 12 个 GLB 的 POSITION 包围盒（`scripts/glb_bbox_report.py`）：

| 模型 | 作者尺度 (x×y×z) | 三角面 |
|---|---|---|
| 6 座 `models_l1` 塔 | 约 1.8–2.4 × 1.85–2.75 | 2.7k–8.4k |
| `ic_outer_ring_wall` | 16.44 × 2.01 × 16.88 | 1.35k |
| `council_chamber_cutaway` | 20.0 × 6.57 × 20.0 | 18k |
| 4 件圣物 | 1.4–2.5 × 0.96–1.57 | 4.7k–11k |

它们确实是"桌面/展柜尺度"的模型，所以我先做了一版"尺度阶梯展柜"（`render_plugins/museum_vitrine.js`，教堂内弧线展台阵列）。**随后你明确表示这批是不用的老模型、直接删掉**，因此：

- 展柜模块、`planetary_cdlod.js` 里的挂载/更新/销毁钩子、`scene_engine` 的 `_exhibitEntries` 通路、`app.js` 的 `_syncExhibitEntries`、`cathedral_orrery_shell` 的 `getHallMetrics` 全部撤销，代码回到原状。
- 12 个 GLB 已删除（`models_l1` 的 6 座塔、`models_l3/ic_outer_ring_wall`、`models_l4/council_chamber_cutaway`、`models_l5` 的 4 件圣物），空目录 `models_l3`/`models_l4`/`models_l5` 一并删除；资产总数 221 → 209。删除前已打包到项目根 `_archive_removed_models_old_12_20261211.zip`（项目无 `.git`，这是唯一回滚手段）。
- 数据库里这 12 个实体的 `attrs.model_url` 仍指向已删文件，属悬空声明。前端已无任何读取点，不产生请求；未做 DB 改写（事实库为追加式、无版本控制）。

### 6.3 仍未动（需要你定方向）

- 省界蒙版 10 张、河道大图 1 张、15 个死 param 键、9 个未挂载插件：都还没接线，属于"要么删声明、要么真消费"，等你拍板。

## 7. 省级区域材质与生态图：接线修复与实测（2026-12-11）

这一节全部是实测数字，验证脚本：`scripts/audit_regions.js`、`scripts/audit_cache.js`、`scripts/audit_region_uniforms.js`，A/B 钩子：`scripts/ab_no_region_albedo.js`、`scripts/ab_no_provincial_biome.js`。

### 7.1 修掉的真 bug：天际省拿到的是晨风省的贴图

`selectActiveDetailRegions` 在"包含焦点的候选"里按**面积最小**排序，于是天际机位（lat 35, lon -45）把省级槽位给了晨风省窗口：

| | 修复前 | 修复后 |
|---|---|---|
| `activeSlots` | `["tamriel","prov_morrowind","skyrim"]` | `["tamriel","prov_skyrim","skyrim"]` |
| `uBiomeMaskBounds` | 晨风范围（天际位置权重≈0） | 天际范围 |
| 天际 `biome_4k` 是否进 shader | 否（回退到全球 4096×2048 蒙版） | 是 |

改法：排序键从面积改为**归一化中心距离** `|focus-center| / hypot(spanLat, spanLon*cosLat)`。复算结果：天际机位 `prov_skyrim`(0.082) > `skyrim`(0.117) > `tamriel`(0.169) > `prov_morrowind`(0.372)；帝国城机位仍是 `lake_rumare`(0.001) 优先、`tamriel` 兜底、`prov_cyrodiil` 进第三槽，无回归。

### 7.2 省级 albedo 确实在画面上（含 A/B 口径警告）

**先记口径**：同一份代码、同一机位、同一机位序列连跑两次，像素差 `mean=0.85 / >12 占 0.00%`，这是噪声地板。但如果两次运行的**机位序列不同**（例如一次只跑 `closeup`，另一次跑 `closeup,skyrim`），同样的代码会产出 `mean≈3.85 / >12 占 7.2%` 的差异——所以 A/B 必须保持完全相同的跑法，否则会把噪声当成效果。

按同口径测（两次都只跑 `closeup`）：把片区 albedo 从 shader 里摘掉（`ab_no_region_albedo.js` 在 `onBeforeRender` 里把 `uRegionCount` 与 `uRegionHasAlbedo*` 置 0；不能只置一次，因为引擎每帧会重写 uniform）→ `mean=4.81 / >12 占 9.63%`，是噪声地板的 5 倍以上，说明省图/图集确实在画。

解码上限原来钉在 2048（4096×2816 的省图只用到 1/4 像素）。放开到 4096：

| 方案 | 渲染 p50 | 稳态掉帧 |
|---|---|---|
| 全部 2048 | 9.8ms | 0% |
| 仅 albedo 4096 | 9.8–11.2ms | 0% |
| 全部 4096 | 15.8ms | 2% |

结论：albedo 走 4096，normal/road/biome 保持 2048（低频场，多给像素看不出差别）。同时给 LRU 加了**字节预算**（`REGION_TEX_BUDGET_MB = 640`）——原来只按 18 个区域计数量，albedo 上到 4K 后 18×4 张图能顶到近 2GB。实测 3 个区域 225MB、5 个区域 343MB；把预算临时压到 60MB 可验证驱逐生效（缓存稳定停在 3 个在用槽位，多余的按 LRU 释放）。

### 7.3 省级生态图的通道契约：只取 R/G，雪与冲积仍走全球图

shader 侧语义是 `r=forest / g=arid / b=snow / a=alluvial`。实测三省 `biome_4k.png`：R 与 albedo 绿度相关 +0.71~+0.76（合理），G 在晨风偏高 mean 99.6（合理），但 **B（snow）三省几乎全 0（mean 0.7–4.4）**，**A 与蓝度相关 −0.88、与亮度 +0.83**，更像"陆地/非水"掩码而不是冲积。

所以改成：`biomeMask.rg = mix(global.rg, focus.rg, w)`，B/A 一律用全球蒙版（雪线本来还有高程兜底 `altSnow`）。这一改在赛洛迪尔近景上几乎零像素变化（mean 1.01、`>12` 占 0.01%），因为那片没有雪；它修的是"以后到雪原会整片没雪"和"冲积语义错位"这两个隐患。

**数据侧仍待定**：`provincial_4k/*/biome_4k.png` 的 B 通道是空的、A 通道语义与契约不符。要么重新导出一版符合 rgba 契约的省图，要么在 region 声明里显式写通道契约，代码侧不再猜。

### 7.4 省级 4K 是"宏观色层"，不是近景清晰度来源

省图一张 4096×2816 覆盖的是整个省域窗口（天际那张里能同时看到海岸线、雪脊、湖泊，右缘还有红山火山口），换算约 **1.5 km/texel**。近景的清晰度来自 `splat_atlas`（米级平铺）+ 程序化细节，省图负责的是"这一片是什么颜色/什么植被"。想让近处更锐，杠杆不在省图分辨率，而在 splat 权重与更细一级的区域图。

### 7.5 一个没解决的观感问题：省图自带"雾光",低空斜视像盖了一层白纱

`closeup` 机位（350m，朝湖对岸斜看）做同口径 A/B，摘掉片区 albedo 后湖岸线变得清晰、水面是饱和蓝；带上省图时，湖岸到远岸被一层淡青色薄雾覆盖，水面的层次也被压平。

已排除的方向（都做了单变量 A/B，均无可见变化）：

- 不是 luma 匹配太弱——把 `blendRegionAlbedo` 的中心强度从 0.32 提到 0.78，画面无变化；
- 不是法线贴图——单独摘掉 `uRegionHasNormal*`，画面无变化；
- 不是"最粗一层图集"——单独摘掉 slot0 的 albedo，画面无变化。

剩下的解释：省图/湖区图（`rumare_integrated_albedo.webp` 缩略图上能直接看到湖周围一圈淡白晕染）在湖面外烘焙了雾光与水面高光，投影到斜视的真实地形上就成了白纱。这属于**数据/美术**问题，两条路需要你定：

1. 重新导出：只保留有效范围（湖区图只画湖+城岛，范围外透明或裁掉），去掉烘焙的雾光与高光；
2. 代码侧兜：省图贡献按"只取色相、压制低饱和亮部"处理，或降低低空时省图的权重（会同时牺牲省域的宏观色彩准确度）。


