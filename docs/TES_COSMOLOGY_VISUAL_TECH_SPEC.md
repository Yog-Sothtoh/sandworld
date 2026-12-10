# 上古卷轴宇宙学 × WorldSandbox V3 图形学渲染技术匹配蓝图

> **架构红线**：本技术规范中所有 3D 渲染与 Shader 方案均为 **100% 零硬编码的通用图形学组件**（通过 `backdrop_spec`、`visual_binding`、`ScaleFrame`、`Morphism` 与 `Observer` 滤镜参数驱动），不包含任何固定作品或地理硬编码。本文件作为《上古卷轴》项目层的视觉映射与工程落地指南。

---

## 一、全宇宙层级 × GPU 渲染技术 1-to-1 映射总表

| 宇宙学层级（VSB / Quora / UESP 考据） | 核心空间/时间/本体特征 | 推荐通用渲染技术（WebGL / Three.js） | 显存与帧率策略 | 当前落地状态 |
| :--- | :--- | :--- | :--- | :--- |
| **L5 · 圣物微距**（帝王护符、上古卷轴、洛克汗之心、卡格雷纳克双圣器） | `1u = 0.1 m`，持有权追踪、状态机（封印/展开/碎裂）、塔基石绑定 | 多材质 PBR 微距 `.glb` + 博物馆胡桃木展台 + 程序化 PMREM 摄影棚反射 | 单件 `< 220 KB`，4k–11k 面，60 FPS | **已完工**（4 件 `.glb` + spec） |
| **L4 · 建筑剖面 / 室内**（白金塔长老议会厅、帝国藏书库、龙火祭坛） | `1u = 1 m` 真实 1:1 比例，人物走位、多步仪式事件脉冲 | 顶部敞开式剖面 `.glb`（Cutaway）+ 微缩人物棋子 + 容器边框呼吸脉冲 | 单厅 `~330 KB`，支持屋顶自动剖切 | **已完工**（议会厅 + 4 棋子 + 3 阶段时间轴） |
| **L3 · 城邦 / 湖心岛**（鲁马尔湖与帝都六大城区、奥术大学、塔洛斯桥） | `1u = 200 m`，真实城区规划、城门、桥梁、港口 | 2048px 专属 PBR 地形水系 + 模块化古典建筑 `.glb` + **可选 3D Gaussian Splatting (`.splat/.spz`) 实景底景** | 6 城区共用模板克隆，3DGS 按需懒加载 | **帝都已完工**；3DGS 插件待接入 |
| **L2 · 行省战区**（赛洛迪尔、天际、瓦登费尔） | `1u = 20 km`，8 郡边界、帝国大道、军团行军与补给 | 4.55× 超采样 PBR 地形 + A* 避水路网 + 30+ 城邦要塞精确坐标 | 2048px 烘焙纹理 + 模板复用 | **赛洛迪尔已完工**（30 地标） |
| **L1 · 泰姆瑞尔大陆桌** | `1u = 100 km`（《竞技场》实测对齐，净陆地 `633 万 km²`），85 城邦、9 省国界、6 圣塔 | 4K PBR 浮雕（Albedo + Tangent Normal + Roughness）+ 6 圣塔独模 + 10 套九大文化 `.glb` 克隆复用 + 156 处微缩松林 + 三级相机距离 LOD + 同心测距圈 | 94+ 实例仅加载 16 个模板，60 FPS | **已精修完工** |
| **L1 隐微层 · 圣塔现实张力网 & 记忆之水时空梯度** | 凡人肉眼不可见：圣塔与基石锚定凡世法则；西=过去（尤库达）、东=未来（阿卡维尔）、北=冻结（阿特莫拉）、南=迷雾 | **观测者认知滤镜（Observer / Epistemic Lens）**：默认「凡人肉眼」隐藏，切「铜版烫金透视镜」叠加古铜测地张力网 + 海面等时线波纹 + `coupled_travel_deltas` 发光航线 | 轻量 `LineSegments` + 铜版着色，零光污染 | 数据与后端已就绪，前端透视镜待联动 |
| **L1 侧向层 · Lyg 镜像大陆 & 暗影可能世界** | 同坐标重叠（彻底混融 `krasis`）、需“侧向移动（Walkabout）”抵达 | **4D W 轴切片滑块** + `polygonOffset` 防闪烁同坐标叠印（20% 半透明反色铜版蚀刻镜像大陆） | 按需开启，仅渲染差异层 | 后端与 W 轴滑块已就绪 |
| **L0 · 奈恩星球与双月浑天仪** | 奈恩浮雕球、腐朽月骸（玛瑟尔/塞昆达，暗斑透星）、六大洲下钻 | `textured_globe.js` 无字羊皮纸浮雕地球仪 + 哑光古铜浑天仪环与刻度 + 真实昼夜晨昏线 | 单球体 + 铜环，60 FPS | **基础版已完工** |
| **孟德斯 · 八圣灵无限质量位面 & 凡人心智压力投影** | 本体为无限质量/尺寸位面，凡人心智压力迫使其呈现为有限球体 | **Observer-Relative Morphism 切换**：凡人视角显示古铜浑天仪球体；神明/全知视角展开为 **庞加莱双曲球/莫比乌斯着色器**（边缘指数级涌现无限空间）+ 符号化基数标尺 | GPU 片段/顶点着色器 O(1) 显存 | 后端 `Morphism` 与双曲度规已就绪，GLSL 着色器待实装 |
| **发条城（Clockwork City）& 水晶塔跨无限平行现实** | 轮中之轮、机械微缩嵌套宇宙；单座圣塔同时嵌入无穷平行现实（`omnipresent_sync`） | **GLSL Raymarching 域折叠重复（`q = p - s * round(p / s)`）** + **递归传送门（Recursive Portal RenderTarget）** + 垂直贯穿可见切片并向外延伸的象征纵轴 | 全屏单四边形 Shader，O(1) 显存 60 FPS | 技术方案已定型，待写 `infinite_lattice_raymarch.js` |
| **湮灭之海（Oblivion, `High 1-B`）与 16 魔神领域** | 无限空间维度、非欧超角几何（Hyperagonal Morphology）、无时态（Untime） | **非欧双曲 / 瑟斯顿几何光线步进 Shader** + 16 扇区暗流粒子场（`conceptual_warp.js` 升级版） | GPU 程序化 SDF，零多边形爆炸 | 后端无限维/非欧度规已就绪 |
| **以太界（Aetherius, `Low 1-A`）与星辰/太阳裂孔** | 太阳（Magnus）与星辰不是发光球体，而是撕裂湮灭球壳内壁的等距光孔 | **等距球壳穿孔 Shader（Celestial Aperture Vault）**：深色天幕上的锐利针孔光隙透出外层微光 | 单球壳 Shader，零开销 | 已在 `textured_globe.js` 雏形实现 |
| **奥比斯“轮（`O`）→ 塔（`I`）”与阿努伊尔望远镜** | 8 轮辐 + 16 辐隙 + 外环以太界；侧转 90° 整个圆轮坍缩为垂直之塔 `I` | **相机姿态联动变形 + GLSL 无限嵌套轮系望远镜**（平视侧转 90° 自动收敛为贯穿天地的古铜金纵轴 `I`） | 相机仰角驱动 uniform 平滑插值 | 几何构图已明确，待实装运镜 |
| **龙破（Dragon Break）& 平行分支 & CHIM / Amaranth** | 互斥分支客观双真合流（`paraconsistent_union`）、未坍缩潜能云、`Tier 0` 非二元梦境 | **三透镜无缝切换**：单线主视图 15% 淡紫次协调重影 + 「多元宇宙」并列玻璃层与跨层光桥 + 「时空切片 `X-Y-T`」虚实分支丝带 + 符号化边界环 `[其余 ∞ 平行现实]` | 有限分支实景 + 无穷集合符号化/Shader 折叠 | 后端全量就绪，前端三透镜与幽灵对比已就位 |

---

## 二、攻克“无穷平行现实与非欧空间”的 4 大核心 WebGL / GPU 技术参考

1. **GLSL Raymarching + 无限域折叠（Domain Repetition）**
   - **原理**：在 Three.js 场景中挂载全屏/盒内 `ShaderMaterial`，利用 Inigo Quilez 经典域折叠算子 `vec3 q = p - s * round(p / s);` 将单一几何 SDF（如一座圣塔、一轮星轨或一个立方体大厅）在三维空间中**真·无限平铺**，显存占用恒定为 $O(1)$，配合三维格点哈希函数为每一格赋予独立颜色、倾角与时间相位。
   - **适用场景**：《星际穿越》五维超立方体式时间库、发条城无限机械齿轮空间、水晶塔横跨无穷平行现实的长廊、阿努伊尔无限嵌套轮系望远镜。
   - **参考来源**：
     - [SDFs in the scene - raymarching (Three.js Forum / Inigo Quilez Domain Repetition)](https://discourse.threejs.org/t/sdfs-in-the-scene-raymarching/78355)
     - [Raymarching Material 101 in Three.js - Adam Naili](https://blog.anaili.fr/articles/raymarching-material)
     - [An Introduction to Ray Marching - Michael Crum](https://michael-crum.com/raymarching/)

2. **非欧双曲 / 球面实时渲染（Hyperbolic & Elliptic Geometry Shaders）**
   - **原理**：将 3D 欧氏局部坐标提升至 4D 闵可夫斯基/球面嵌入空间，在顶点着色器或光线步进中用双曲测地线与莫比乌斯变换（Möbius Transformation）替代标准 MVP 矩阵。观察者沿任意方向移动时，远方地平线会按双曲指数级持续涌现新空间。
   - **适用场景**：湮灭 16 魔神领域的超角几何与无尽迷宫、八圣灵行星打破“凡人心智压力”后的真实无限位面展开。
   - **参考来源**：
     - [HackerPoet/HyperEngine — Non-Euclidean Backend for Hyperbolica (GitHub)](https://github.com/HackerPoet/HyperEngine)
     - [mmagdics/noneuclideanunity — Curved 3D Elliptic & Hyperbolic Rendering (GitHub)](https://github.com/mmagdics/noneuclideanunity)
     - [zenzicubic/curvascope — Realtime WebGL Hyperbolic Tiling & Möbius Transformations (GitHub)](https://github.com/zenzicubic/curvascope)

3. **递归传送门渲染（Recursive Portal / Stencil RenderTarget）**
   - **原理**：在传送门平面（如白金塔/水晶塔裂隙门、非欧折叠走廊门框）处使用 `WebGLRenderTarget` 递归渲染 6–8 层虚拟相机视口，形成真正的德罗斯特（Droste）无限画中画纵深效果。
   - **适用场景**：里大外小折叠空间入口、非欧自连接房间（A 门进 B 门出）、跨平行世界传送门。

4. **3D Gaussian Splatting（3DGS 高斯泼溅）局部写实底景**
   - **原理**：通过 Three.js 生态现成插件（`gaussian-splats-3d` / `gsplat.js`）加载 `.splat / .ply / .spz`，专门承接 **L3 城邦 / L4 核心地标** 从游戏实机环绕录屏训练出的照片级写实 3D 场景，与外层 4K PBR 博物馆制图沙盘桌无缝混合。

---

## 三、核心考据来源索引
- **VS Battles Wiki 汇编**：[Liber Orbi](https://vsbattles.fandom.com/wiki/User_blog:ShivaShakti/The_Elder_Scrolls:_Liber_Orbi)、[Metaphysics & Philosophy](https://vsbattles.fandom.com/wiki/The_Elder_Scrolls:_Metaphysics_%26_Philosophy)、[Cosmology & Power](https://vsbattles.fandom.com/wiki/User_blog:Matthew_Schroeder/The_Elder_Scrolls:_Cosmology_%26_Power)
- **Quora 汇编**：[How big is the Elder Scrolls universe?](https://www.quora.com/How-big-is-the-Elder-Scrolls-universe-Can-someone-explain-the-cosmology-of-it-including-Mundus-Aetherius-Daedric-planes-Oblivion-etc)、[Overall Cosmology for The Elder Scrolls](https://korosenseisspaceofarguments.quora.com/Overall-Cosmology-for-The-Elder-Scrolls)、[What is the Towers theory?](https://www.quora.com/What-is-the-Towers-theory-in-the-Elder-Scrolls)
- **UESP & 开源地理/模型基准**：[Lore:Tamriel](https://en.uesp.net/wiki/Lore:Tamriel)、[UESP ESO Gamemap](https://gamemap.uesp.net/eso/?legacy=true)、[Elder Kings CK2 Map Data](https://github.com/jjsfw-jumbi/elder-kings-ck2)、[Kenney Castle Kit (CC0)](https://kenney.nl/assets/castle-kit)
