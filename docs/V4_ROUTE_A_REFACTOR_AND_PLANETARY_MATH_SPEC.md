# WorldSandbox V4 — 路线 A 架构重构蓝图与全维度宇宙学数学总规范

> **定位**：本文档为 WorldSandbox 前端渲染架构（路线 A：WebGL2 Render Graph + 微着色器懒编译 + `DataArrayTexture` + 半分辨率非欧缓冲）与真实非欧宇宙学（Part 1 宏观三层 + Part 2 行星级三大超现实子系统）的唯一合并执行主规范。
>
> **最高约束**：严格服从仓库根目录 `AGENTS.md` 五大铁律——① 权威资料与开源优先；② 单一连续世界空间与原位交互；③ 观察者视角真实性与零 IP 硬编码（`world_sandbox/` 源码、Shader、注释、资源名 0 专有名词）；④ 美学一票否决黑名单与克制光学表达；⑤ 实机肉眼审图与全量门禁闭环（`node --check` + `pytest` 100% 通过）。

## 第一部分：路线 A 前端渲染架构重构蓝图

### 1.1 重构边界
* **100% 保留不动**：Python 后端、SQLite WAL/FTS5 账本、`world_sandbox.db`（21 MB）、`.world_sandbox_assets/` 下 221 个已清洗运行时资产、以及全部 150 个后端/纯度/架构门禁测试。
* **重构范围**：`world_sandbox/web/static/` 前端渲染层，目标是解决四大架构瓶颈：
  1. 首屏冷启动 76~103 秒（159 KB 单体 `surface.js` + 116 个程序在 ANGLE/D3D11 下同步 `fxc` 编译）；
  2. `scene_engine.js`（5,300+ 行）上帝类在 Bloom 合成 Pass 里堆叠互斥 `if/else` 全屏 Raymarching；
  3. 各渲染壳每帧互相覆写 `mesh.visible` 导致遮挡冲突；
  4. 主地表片元采样器顶死 WebGL2 16 槽位上限。

### 1.2 核心目录结构（`world_sandbox/web/static/core/` 与 `passes/`）

1. **`core/observation_state.js` — 单一观测状态机**
   * 统一持有并广播观测条件：`cameraAlt`、`wPhase`、`perspectiveMode`（`mortal_filtered` / `unfiltered_manifold`）、`inversion (radius, center, amount)`、`so4Angles[6]`、`holonomyPhase`、`focusLatLon`、`cutawayActive`、`nonEuclideanMix`（按本体论场 $\phi(x)$ 连续混合，取代硬互斥）。
   * 一切模式切换均通过原位光学仪器、边缘标尺或底部轨道驱动，禁止后台式顶栏多标签页。
2. **`core/shader_registry.js` — 微着色器与按需懒编译注册表**
   * 首屏 `W = 0` 硬预算：最多编译 **≤ 12** 个短小着色器（单文件目标 **12~25 KB**），将冷启动压进 **5~8 秒**（热启动 **≤ 2 秒**）。
   * 仅当某观测态激活时才编译对应 Pass 的着色器；支持 `?shaderDebug=1` / `localStorage.ws.shaderDebug=1` 强制打开 `checkShaderErrors`。
3. **`core/render_graph.js` — 声明式 WebGL2 Render Graph**
   * 每个 Pass 显式声明：`id`、`order`、`resolutionScale`（`1.0` 全分辨或 `0.5` 半分辨）、`inputs`、`outputs`、`isActive(obsState)`、`compile(renderer, registry)`、`execute(ctx)`、`dispose()`。
   * 未激活 Pass **0 DrawCall、0 Uniform 上传、不触发编译**，彻底根除不同壳之间互相篡改 `visible` 的混乱。
4. **`core/texture_atlas_array.js` — WebGL2 `DataArrayTexture` 采样器压缩层**
   * 利用 WebGL2 原生 `THREE.DataArrayTexture`（`sampler2DArray`），将多省 4K 生态/道路/高度补丁、历史沉积海岸线切片、阴影候选分支图打包进 2D 纹理数组，把主地表片元采样器从 **16 个压回 ≤ 8 个**。
5. **`passes/` 七段独立渲染管线（严格合成顺序）**
   * **Pass 1 `BasePlanetPass`（1.0×，≤ 20 KB）**：纯净 `W = 0` 4K CDLOD 地表、近景高频岩粒反照率、城邦角径 LOD。`W = 0` 默认态仅运行 Pass 1 + Pass 6。
   * **Pass 2 `TemporalOceanPass`（1.0×，≤ 22 KB，懒编译）**：仅海面与聚焦深潜孔径运行，承载连续四分量时间场 $T(\mathbf{p})$、水下 3–5 层沉积几何、相干波前与冻结波面。
   * **Pass 3 `ShadowResidualPass`（1.0×，≤ 16 KB，懒编译）**：基于冲突残差场 $C(x)$ 与单主导分支投影差 $\Delta S$，在分歧处渲染银尖笔双轮廓与暗银焦散，无冲突处 100% 干净。
   * **Pass 4 `LygGeometryPass`（1.0×，≤ 20 KB，懒加载）**：`wPhase < -0.02` 激活，运行 ≥ 16k 面正则同伦球面外翻、三维反射矩阵与大型厚壁地质板片。
   * **Pass 5 `NonEuclideanVoidPass`（0.5× 半分辨率 RT + 深度感知双边上采样）**：像素计算量直降 **75%**，承载所有真数学光线步进（Poincaré 双曲、SDF 无限齿轮柱廊、Nil/Sol、Apollonian、Kleinian、Čech $H^1$），按本体论场 $\phi(x)$ 平滑空间融合。
   * **Pass 6 `AtmosphereLensCompositePass`（1.0×）**：硬性合成顺序：`地表/海洋/阴影残差 → 半分辨率非欧虚空（深度遮罩） → 大气散射与云层 → 独立颜色/深度缓冲黄铜光学透镜 → 屏幕空间引力透镜与双图册球面反演`。
   * **Pass 7 `InteriorNebulaPass`（1.0×，懒加载）**：仅在穿透/剖切态（`dist < 3.4R` 或剖切开启）运行，挂载幽灵齿轮系、竖瞳追踪、棘轮步进与 0.32 透光率数学方程星云。

## 第二部分：宏观宇宙学重建与数学体系（梦达斯、神星位面与湮灭）

### 2.1 原典分级锚点
* **神星位面**：*General:Cosmology* (`[L-OOG]`) 指出神星是无限质量、无限尺寸的神圣位面，凡人因心智压力将其视觉紧化为球体；*The Lunar Lorkhan* (`[L-Game]`) 指出双月为死神腐朽残骸；*Aurbic Enigma 4* (`[L-Game]`) 指出高塔与圣灵辐条支撑线性时间叙事。
* **梦达斯**：有限物质舞台，由地骨牺牲自我成为物理常数；*36 Lessons / Sotha Sil* (`[L-Game]`) 指出正视车轮 `O`、90° 绝对侧视坍缩为塔 `I`；发条城体现内外尺度解耦；*C0DA* 第四幕《卢尔之轮》 (`[L-OOG]`) 描绘碎壳之下为半透明幽灵轮系、带竖瞳的女性之眼、棘轮卡顿（clicking）运转及数学方程星云。
* **湮灭与魔神领域**：*Artorius Ponticus* (`[L-Game]`) 提出梦达斯与湮灭互含悖论；*Lord Fa-Nuit-Hen* (`[L-Game]`) 指出 37,000+ 混沌位面与阈限屏障；*Lyranth* (`[L-Game]`) 指出凡人大脑对高维魔神域做强制三维降维编译；*Evergloam / Coldharbour / Apocrypha* (`[L-Game]`) 确立三类非欧形态（阈限曲率边界、全域紧邻暗影叶层、递归嵌套无限体）。

### 2.2 核心与发散数学方程（落地于 Pass 5 / 6 / 7）
1. **本体论梯度与纤维丛解耦**：
   $$\phi: M \to \mathbb{R}, \qquad \pi: E \to M$$
   $\phi(x)$ 独立于第四空间维度，逐点控制多重现实流形的融合权重；发散引入 **Čech 上同调 $H^1$ 阻碍**（绕塔累积永不回正的图册奇偶漂移，实现局部欧氏、全局无法闭合）。
2. **双图册共形球面反演与单点紧化**：
   $$I_R(\mathbf{p}) = \mathbf{c} + \frac{R^2}{\|\mathbf{p}-\mathbf{c}\|^2}(\mathbf{p}-\mathbf{c})$$
   配平滑过渡权重 $w_+(\mathbf{p}) = \sigma(3\ln(\|\mathbf{p}\|/R))$ 与 $C^\infty$ 奇点限幅 $4\tanh(m/4)$；神星滤镜剥离采用球极单点紧化 $S^3 \setminus \{\infty\} \cong \mathbb{R}^3$。
3. **稠密邻接、分支覆盖与分形极限集**：
   * 稠密邻接：$\forall x \in M,\ \forall \epsilon > 0,\ B_\epsilon(x) \cap O \neq \varnothing$；
   * 三维分支覆盖：绕高塔累积方位角每满 $2\pi$ 切换叶层，分支割线处用 $\sin(\text{frac}\cdot 2\pi)$ 保证 $C^0$ 无缝；
   * 发散方向：**Apollonian 球填充**（7 次立方体折叠 + 球面反演，自然生成泡中泡混沌微域）与 **Kleinian 极限集**（9 次 `abs` 折叠 + 反演，生成无内部的分形尘埃边界）。
4. **Hopf 纤维丛、$SO(4)$ 六平面旋转、Jacobi 偏离与 Holonomy**：
   * Hopf 映射 $(z_1, z_2) \in S^3 \mapsto (2\operatorname{Re}(z_1\bar{z}_2), 2\operatorname{Im}(z_1\bar{z}_2), |z_1|^2 - |z_2|^2) \in S^2$，渲染为相机朝向带状金属纤维（NormalBlending + 饱和黄铜/冷钢色阶）；
   * Jacobi 偏离 $\frac{D^2 J}{dt^2} + R(J,\dot{\gamma})\dot{\gamma} = 0$ 与平行移动和乐 $\Delta\theta = \iint_D K\,dA$；
   * 绝对赤道侧视严格收束为垂直光柱 **`I`**。
5. **Thurston 非欧几何光线步进（$\mathbb{H}^3$ / $\text{Nil}$ / $\text{Sol}$）**：
   * Poincaré Ball 度规 $ds^2 = \frac{4\|dx\|^2}{(1-\|x\|^2)^2}$，球心直线即精确双曲测地线，欧氏步长按 $\frac{1-r^2}{2}$ 缩放，环状母题向圆形无穷远视界指数压缩；
   * $\text{Nil}$ 几何按高度施加螺旋剪切，步长缩至 `0.52` 保证非 Lipschitz-1 场不穿模。
6. **高塔三场、卡森手柄、棘轮步进与方程星云**：
   * 高塔驱动张力 $\mathcal{T}$、曲率 $\mathcal{K}$、渗透率 $\mathcal{P}$ 三场；失活塔按 $T_{n+1} = \operatorname{Attach}(T_n, K_n)$ 生长 3–4 层带自交结点的递归卡森手柄；
   * 棘轮曲线 $\theta(t) = \Delta\theta(\lfloor ft\rfloor + \operatorname{smoothstep}(0, 0.22, \operatorname{fract}(ft))) + \epsilon\sin(35\,\operatorname{fract}(ft))e^{-9\,\operatorname{fract}(ft)}$；
   * 星云结合 Hopf/Aizawa 吸引子 + 全纯复函数等势体积云（$\operatorname{Re}(f)=c,\ \operatorname{Im}(f)=c$）+ 现实解码波。

## 第三部分：行星级三大超现实子系统（落地于 Pass 2 / 3 / 4）

### 3.1 海洋与大陆时间（`Pass 2: TemporalOceanPass`）
* **原典**：ESO *Mistress of the Lake* (`[L-Game]`)“水即记忆”；Kirkbride 四向时间地理 (`[L-OOG]` + `[I]`)。
* **统一四分量时间场**：$T(\mathbf{p}) = [\Delta\tau(\mathbf{p}),\ r(\mathbf{p}),\ H(\mathbf{p}),\ M(\mathbf{p})]^T$。
* **四向独立视觉语法（远海保持纯净，Nyquist `fwidth` 限带零噪点，禁用霉斑圆环与泳池 Voronoi）**：
  1. **西方（过去 / Memory Strata）**：水面下 3–5 层真实沉没海岸线与古代遗址地层，按 $I_{\text{strata}} = \sum_k w_k C_k e^{-\sigma_a d_k}$ 显影；
  2. **东方（未来 / Uncollapsed Futures）**：双源相干波前 $\psi = A_1 e^{i(\mathbf{k}_1\cdot\mathbf{p}+\phi_1(\mathbf{V}))} + A_2 e^{i(\mathbf{k}_2\cdot\mathbf{p}+\phi_2(\mathbf{V}))}$ 驱动 2–3 条未坍缩分歧海岸线随视角切换，不投射稳定实体阴影；
  3. **北方（冻结 / Frozen Stasis）**：时间流速 $r \to 0$，波面法线与水下微粒 $\partial_t = 0$ 彻底静止，但镜面高光仍随相机视线正常滑动；
  4. **南方（时间之外 / Timeless Mirage）**：非透视渐近投影的雪花石膏海市蜃楼（`NdotV < 0.42` 渐显），靠近时不放大、不收敛、永不可抵达；
  5. **局部聚焦深潜 + 发散 Monge-Ampère 焦散**：仅在焦点半径内开启 12–16 步深潜，并用折射雅可比行列式倒数 $1/\max(|J|,\epsilon)$ 向沉没遗址投射真实水下晃动焦散。

### 3.2 影子魔法的无穷可能性（`Pass 3: ShadowResidualPass`）
* **原典**：*Shadowkey*《暗影之钥卷轴》 (`[L-Game]`)——影子是力量冲突在现实结构上留下的可能世界模式。
* **核心数学**：放弃四图叠加；基于单份主世界 $X_0$ 与候选分支纹理数组，计算冲突残差场与单主导分支投影差：
  $$C(x) = \sum_{i=0}^{m} w_i \|X_i(x) - \bar{X}(x)\|^2, \qquad \Delta S(x) = S_{k^*}(x) - S_0(x)$$
  主导分支 $k^*$ 由观测路径规范势相位 $\Phi(\gamma) = \oint_\gamma \mathbf{A}\cdot d\mathbf{x}$ 决定（顺/逆时针绕城一周返回后显现不同历史双影）。无冲突区 100% 干净；分歧处呈银尖笔双轮廓；焦点处呈极淡暗银干涉焦散。

### 3.3 毗邻之地 Lyg（`Pass 4: LygGeometryPass`）
* **原典**：*Mythic Dawn Commentaries Book Four* (`[L-Game]`) 旧秩序被击碎；Kirkbride AMA (`[L-OOG]`) 仍存的毗邻镜像现实。
* **三机制严格解耦**：
  1. **高精度正则同伦球面外翻**：网格升级至 **≥ 16,384 三角形**，处处满足浸入条件 $\|\partial_u f_t \times \partial_v f_t\| > \epsilon > 0$，实时解析法线叉积重算，真实呈现自交双曲线与三重点；
  2. **三维反射矩阵**：$M = I - 2\mathbf{n}\mathbf{n}^T,\ \mathbf{P}_{\text{Lyg}} = M\mathbf{P}$，先反射再采样 4K 贴图，保留 ≥ 70% 冷调真实地貌色阶，零经度折痕；
  3. **大型厚壁地质板片破碎场**：严格锁定在 $t \in [0.85, 1.0]$ 显影（阶段 C 保持纯净镜像球），生成 8~14 块带厚壁与内部断层辉光的细分弧板（每块 ≥ 1,200 面）；所有主世界城邦与地名标签按分支归属严格卸载，零穿帮；
  4. **发散方向**：用平均曲率 $H = \frac{1}{2}\nabla\cdot\mathbf{N}$ 为外翻脊线与自交处着以暗金/冷银 Willmore 应力辉光。

## 第四部分：分阶段施工与硬验收门禁

1. **Stage A1（底座与首屏提速）**：落地 `core/{observation_state,shader_registry,render_graph,texture_atlas_array}.js`，拆出纯净 `BasePlanetPass`（≤ 20 KB、采样器 ≤ 8），冷启目标 ≤ 8s，150/150 pytest 全绿。
2. **Stage A2（半分辨率非欧解放）**：迁出 `NonEuclideanVoidPass` 至 `0.5×` RT + 双边上采样 + $\phi(x)$ 连续混合，降低像素开销 75%。
3. **Stage A3（行星三 Pass 落位与肉眼审图）**：依次落地 `ShadowResidualPass`、`TemporalOceanPass`、`LygGeometryPass`，全机位实机截图肉眼验收。
4. **Stage A4（旧代码退役）**：清理旧 `scene_engine.js` 与 159 KB `surface.js` 冗余路径，全量 `node --check` + `pytest` + 审图闭环。
