# V2 普适可扩展架构总纲：Core Kernel × Capability Packs × Project Cartridge

> **文档状态**：已融合 21 组控制变量实测结论（[MATRIX_SUMMARY.md](../lab/runs/MATRIX_SUMMARY.md)）与 Codex (`gpt-6-luna`, `xhigh`) 独立架构研讨结论，作为 V2 新轮子 `narrative_os/` 的唯一正式架构宪法。
>
> **核心铁律一句话**：
> **Core Kernel 只定义身份、证据、时间坐标、图运算与执行契约；Capability Packs 定义可复用的领域语义与规则；Genre Presets 是能力包的薄组合预设；Project Cartridge 定义单部作品独有的词汇、本体、世界观公理与私有数据。全局框架永不对任何特定小说或单一题材做特调。**

---

## 1. 技术底座定案（由 21 组控制变量实验锁死）

基于 Windows + Python 3.13 严格单进程串行 21 组正交实测（Layer 1 16 题 + Layer 2 50 场耦合链与 Zipf 超级节点 + Layer 3 中文突变测试），V2 默认技术底座锁定为 **`S0_R1_M1` 融合形态**（仅 3 个轻量原生依赖：`clingo`、`rustworkx`、`numpy`，外加 Python 内置 `sqlite3` / `FTS5`）：

| 架构层 | 锁定实现 | 核心实测背书 |
| :--- | :--- | :--- |
| **持久化与图投影底座** | **`SQLite WAL + FTS5`** 单文件真相库 + **`rustworkx`** 纯 Rust 进程内立体超图 + 同库 `float16` 向量 BLOB | 200 章入库 `1.48 s`（快 DuckDB 50×、快 SurrealDB 10–45×）、单章提交 `2.6 ms`、峰值内存 `56–94 MB`（省 LadybugDB 6×）、零中文目录坑、25 年零破坏性升级 |
| **确定性逻辑裁决核** | **`Clingo 5.8.3 (ASP)`** 非单调逻辑求解器 + 热路径增量切片预筛 | L1/L2/L3 全满分零误报（淘汰了 L3 出 2–4 条误报的 `R2` 库内 SQL/Cypher/SurrealQL 规则）；单章增量审计 `14 ms`，超级节点 P95 `67 ms` |
| **防剧透多跳上下文编译** | 符号硬过滤 + **`HippoRAG 2`** 高频实体降权 PPR（`damping=0.5`）+ `LightRAG` 三层背景衰减 | L3 低词面重叠跨章多跳 `Recall@5=1.0`、`MRR=0.667`、`0` 剧透泄漏、`75 ms`；预留真 `bge` / `NLI` 本地模型可插拔接口（绝不混入粗糙统计向量拉低 MRR） |
| **立体数据与提取基因** | 缝合 **`Graphiti`**（双时态闭窗 + Episode 溯源）+ **`HyperGraphRAG`**（超边即节点）+ **`KAG`**（Schema 词典与原文双向互索引）+ **`LangExtract`**（`[start, end)` 原文字符偏移对齐） | 彻底消灭覆盖旧史、关系扁平化、别名分裂与 LLM 脑补编造 |

---

## 2. 四层单向依赖架构：把“普适性”变成物理隔离边界

依赖关系严格单向流动：**`Project Cartridge` → `Genre Presets` → `Capability Packs` → `Core Kernel`**。底层绝不可知晓或导入上层任何内容。

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Layer 3: Project Instance Cartridge (projects/<project_id>/)            │
│   单部作品独有：专名表/别名/自定义本体/自定义状态机/世界公理/自定义ASP   │
│   独立私有库 data/state.db + 编译产出 build/extraction_bundle.json       │
├─────────────────────────────────────────────────────────────────────────┤
│ Layer 2: Genre Presets (genre_presets/)                                 │
│   薄组合预设（如 hard_scifi / xianxia / mystery / time_loop / ensemble） │
│   只声明“推荐启用哪些 Capability Packs + 默认参数”，不含硬编码业务逻辑     │
├─────────────────────────────────────────────────────────────────────────┤
│ Layer 1: Capability Packs (capability_packs/)                           │
│   可插拔叙事能力包：lifecycle / dynamic_containers / epistemic_fog /     │
│   multi_arc / temporal_branches / conservation_laws / comm_delay ...    │
├─────────────────────────────────────────────────────────────────────────┤
│ Layer 0: Core Kernel (narrative_os/core/)  【100% 普适 · 零题材偏见】     │
│   EntityRef / EventRef / Assertion / Hyperedge / SourceSpan / TxLog /   │
│   多轴时间坐标 / 分支坐标 / 拓扑算子 / ASP规则编译器 / 唯一写入网关 / PPR  │
└─────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Core Kernel 保留边界（严禁越界）

- **必须死死留在 Core Kernel 的纯机制**：
  - 通用数据结构：`EntityRef`、`EventRef`、`Assertion`、`Hyperedge`（带命名角色参与者）、`SourceSpan([start, end))`、`Transaction`、`TxLog`；
  - 命名空间隔离机制（`<namespace>/<kind>/<name>`）；
  - 双时态闭窗存储（世界有效期 vs 系统修订期，永不覆盖旧史）与事务级幂等提交/回滚/撤回重算；
  - 通用多轴时间坐标、分支坐标、观察者/视角归属、作用层级（`GLOBAL`/`REGIONAL`/`LOCAL`）与证据引用；
  - 通用图投影算子（祖先/子树查询、带有效期路径、指定投影的 DAG 禁环检测、依赖闭包脏波纹传播）；
  - 规则包编译与 Clingo ASP 求解调度器、可解释冲突报告结构；
  - SQLite WAL + FTS5 + `rustworkx` + `float16` 向量存储适配，以及**符号硬过滤优先**的 PPR 混合检索管道；
  - **唯一写入网关（Single Write Gateway）**：写连接仅由网关独占持有，所有外部组件（CLI / MCP / Extractor / UI）只能拿到只读视图 + 网关提交接口。

- **严禁硬编码进 Core Kernel 的领域语义（全部下放至 Packs / Project）**：
  - 任何具体状态枚举（如写死 `ALIVE` / `DEAD`、`OPEN` / `SEALED`）；
  - 任何具体题材概念（如“修仙境界”“魔力”“储物戒”“蜂巢 AI”“克隆体”“刑侦不在场证明”）；
  - 任何具体历法（如公历、大周历、纪元历）；
  - 任何具体物理定律（如“不可瞬移”“容器毁灭必毁内部物品”“死人绝不能说话”）；
  - 任何特定小说专名、人物称谓或提示词样例。

### 2.2 统一扩展包契约（`ExtensionPack` SPI）

每个 `Capability Pack` 与 `Project Cartridge` 通过同一份声明式契约注册到内核（**MVP 阶段拒绝任意不可控 Python 回调与覆写核心谓词，全部采用声明式配置 + 受限表达式树 + ASP 规则片段**）：

```text
ExtensionPack:
  manifest:   id, version, api_version, dependencies, conflicts
  ontology:   entity_types, relation_types, attributes, state_machines, calendar_specs
  rules:      policy_class, rule_ids, asp_parts, override_contracts, guard_specs
  extraction: schema_fragments, prompt_fragments, review_policy
  retrieval:  optional feature descriptors / edge weight policies
```

---

## 3. 通用本体、多维状态机与多轴时间模型

### 3.1 按“状态维度”解耦的声明式状态机（告别写死 `ALIVE/DEAD`）

同一实体可以同时拥有多个正交状态维度（例如 `continuity` 存续性、`vessel` 物理躯体、`consciousness` 意识载体、`legal_status` 社会身份、`sanity` 理智状态）。状态名与转移规则全部由 Capability Pack 或 Project 在命名空间下声明：

```yaml
# 示例：某项目实例 projects/scifi_demo/ontology_ext.yaml 片段
state_machines:
  - id: proj.scifi/lifecycle
    applies_to: core.pack/entity/agent
    dimension: continuity
    states: [organic_alive, uploaded_digital, dormant_backup, terminated]
    default_blocking_states: [terminated]   # 哪些状态默认阻断物理/行动断言
    transitions:
      - id: proj.scifi/consciousness_upload
        from: [organic_alive]
        to: uploaded_digital
        requires:
          all:
            - event_type: mind_transfer
            - exists_fact: { predicate: device_online, same_branch: true }
        explain_as: proj.scifi/rule/authorized_upload
      - id: proj.scifi/backup_restore
        from: [terminated, dormant_backup]
        to: organic_alive
        requires:
          all:
            - event_type: backup_activation
            - evidence_type: world_rule_proof
        scope:
          branch: same_branch
        explain_as: proj.scifi/rule/authorized_backup_restore
```

- **有限条件表达式树**：支持 `all` / `any` / `not` / `event_type` / `exists_fact` / `same_branch` / `interval_overlaps` / `evidence_type`，由内核统一编译成校验逻辑与 Clingo 守卫事实。
- **当前状态是投影结果，不是暴力覆盖**：每次状态转移都作为带证据、来源、有效期的事件入库，历史状态永远可按时间点 `as_of` 回溯。

### 3.2 多轴时间模型（不把所有时间压成单一全局整数）

核心保留多个**有名时间轴**（可扩展注册），杜绝线性章节号污染因果：
1. **`world_time`（世界事件时间）**：支持项目自定义历法解析、精确时间区间 `[t_start, t_end]`、以及**相对偏序关系（Allen 区间关系：`BEFORE` / `OVERLAPS` / `DURING`）**；无法比较时诚实返回 `UNKNOWN / INCOMPARABLE`，绝不拿阅读顺序硬猜；
2. **`discourse_order`（叙述呈现序）**：文本阅读/章节顺序，仅用于呈现视图，绝不参与物理因果先后裁决；
3. **`epistemic_time`（书写 / 发送 / 接收 / 阅读 / 披露时间）**：原生支持书信、日记、审讯口供、加密档案的多时点延迟传递；
4. **热路径优化索引**：允许从合法时间拓扑投影出整数 `rank` 作为查询索引，但 `rank` 仅是缓存加速，不是事实真相来源。

---

## 4. Clingo ASP 规则分层组合、可审计例外与防冲突协议

绝不用“文件加载顺序谁后写谁覆盖”的脆弱模式，而是采用**三类规则策略 + 显式例外证明 + 装载期冲突检查**：

### 4.1 三类规则策略（Policy Classes）
1. **硬不变量（`HARD_INVARIANT`，永不可被项目豁免）**：
   - 来源跨度完整性、事务 ACID 一致性、命名空间隔离、唯一写入网关鉴权、基础投影无环约束。
2. **可豁免默认规则（`EXEMPTIBLE_DEFAULT`，领域包默认规则）**：
   - 如“终止态实体不得产生现实行动”“同一物理载体不得同刻两地出现”“派生体不得知晓截断点后本体秘密”“未披露密文不得提前获知”。
3. **建议规则（`ADVISORY`）**：
   - 仅产出 `WARN` 提示或上下文排序信号（如伏笔长期未回收提醒），不阻断提交。

### 4.2 标准化 ASP 裁决模板（候选冲突 → 例外证明 → 未解决冲突）

```prolog
% Core / Capability Pack 统一范式（永不让项目直接篡改核心谓词）
candidate_conflict(RuleId, ConflictKey, SceneId) :-
    conflict_condition(RuleId, ConflictKey, SceneId).

exception_applies(RuleId, ConflictKey, WorldRuleId, EvidenceId) :-
    world_rule_grant(WorldRuleId, RuleId, ConflictKey, GuardId, EvidenceId),
    allowlisted_exception(RuleId),      % 仅允许 EXEMPTIBLE_DEFAULT 类规则被豁免
    guard_holds(GuardId, ConflictKey),  % 守卫条件由已启用能力包严格求值
    accepted_evidence(EvidenceId).      % 必须锚定合法原文/已提交世界法则

unresolved_conflict(RuleId, ConflictKey, SceneId) :-
    candidate_conflict(RuleId, ConflictKey, SceneId),
    not exception_applied(RuleId, ConflictKey).

exception_applied(RuleId, ConflictKey) :-
    exception_applies(RuleId, ConflictKey, _, _).
```

### 4.3 严格安全护栏与可解释性
- **`WORLD_RULE` 是经网关校验的结构化事实，不是任意注入代码**：每条豁免必须显式指明目标 `RuleId`、作用实体/冲突键、分支与时间范围、守卫条件 `GuardId` 及证据来源 `EvidenceId`；**拒绝无范围通配符豁免**。
- **显式规则替换（`supersedes`）**：若项目确需替换某能力包的默认规则，必须在清单中声明精确 `supersedes: [pack.x/rule_y]`、作用范围与理由；装载期检验 `supersedes` 依赖图无环、无重复 `RuleId`、无不可比的双重覆盖冲突——冲突立即在启动装载期报错，绝不静默吞掉。
- **全链路可解释输出**：每次审计不仅输出 `unresolved_conflict`，也记录命中的 `exception_applies` 证明链，随时能回答“**为什么这里没报错（因为命中了哪条世界观法则与哪章证据）**”。
- **Clingo 默认否定定位**：`not p` 严格表达“当前证据下无 `p` 的合法证明”；弱约束仅用于偏好排序，严禁用于解除硬门禁。热路径维持增量切片求解并与全量语义保持严格一致。

---

## 5. 跨叙事维度与 `NarrativeArc` 泛化建模（三视图彻底解耦）

为普适兼容单线顺叙、多 POV 群像、**终局尾声后同背景倒拨前传新弧线（如 `ch10 -> ch11`）**、书信双时间、戏中戏/嵌套文本、时间循环多分支与不可靠叙述者，内核将叙事拆为**三个正交关联视图**：

1. **事件视图（Event View）**：客观世界发生的事件、状态断言、动态容器关系、因果依赖与原文证据；按 `world_time` + `branch_id` 组织。
2. **呈现视图（Presentation View）**：作品如何编排阅读顺序——由 `NarrativeArc`（叙事弧线/维度）、章节、场景及呈现关系边组成。
   - **`NarrativeArc` 是呈现图上的分组与排序投影，而非平行宇宙**（除非显式绑定不同 `branch_id`）；
   - 弧线节点可标注角色（如 `ARC_OPENING` / `ARC_TERMINUS` / `ARC_INTERSECTION`）：当第 10 节作为 Arc A 的 `ARC_TERMINUS`（例如世界时间 `T=2073-01-01`），第 11 节作为 Arc B 的 `ARC_OPENING`（倒拨回 `T=2072-12-22`），两者共享同一世界实体库与客观时间轴，但呈现边不是 `SEAMLESS_NEXT`，**查询与审计严格按当前场景的客观世界时间窗切片——彻底杜绝终局态倒灌进前传，同时在共享历史锚点与交汇点上强制咬合校验！**
3. **认知视图（Epistemic View）**：断言级视角与心智归属（不再把整场压死为一个单一 POV 字段）——支持：
   - 谁在何时目击（`WITNESSED`）、相信（`PERCEIVED`）、声称（`CLAIMED`）或二阶相信（`A knows B believes X`）；
   - **不可靠叙述者 & 事后幻觉翻转**：保留原始文本声称与归属，后续证据可反驳或将若干场景降级为 `DOWNGRADED_TO_BELIEF`（从客观事件视图撤回，保留在当事人认知视图中，不抹除历史）。

### 按投影施加结构约束（拒绝一刀切禁环）
- **派生依赖投影、容器包含投影、本体继承投影**：强制 DAG 无环；
- **时间循环 / 叙事回接投影**：循环迭代通过显式轮次 `iteration_id` / `branch_id` 展开，循环回接边（`LOOP_RESET` / `MEMORY_CARRY_OVER`）由时间循环能力包单独校验，不误撞核心 DAG 禁环门禁。

---

## 6. 动态容器、守恒定律与因果脏波纹的插件化分层

遵循 **“核心只提供图拓扑算子，能力包赋予世界物理/超凡含义”**：

| 维度 | Core Kernel 通用拓扑算子 | Capability Pack 可配置策略 |
| :--- | :--- | :--- |
| **动态空间与物品容器** | 带有效期的多关系图边、祖先/子树查询、父边有效区间更新（**移动父容器只改父边，不重写所有后代坐标**）、环检测 | 区分 `PHYSICAL_CONTAINED_IN`（随载具移动坐标继承）、`SPATIAL_IN`（静态地理包含）、`POCKET_DIM_IN`（折叠储物空间，坐标与容积解耦）；配置上位容器毁灭是否向后代传导及传导哪些关系 |
| **物理与超凡守恒** | 区间/计数账本原语、唯一实例基数统计、依赖边追踪 | 唯一物品防复制策略（`unique_singleton`）、物品拆分/融合/赝品派生（`SPLIT_FROM`/`COUNTERFEIT_OF`）、可消耗数值/冷却/寿元/魔力守恒插件 |
| **信息与旅行延迟** | 带权连通图最短路与时间下界运算 | 现实交通耗时、驿传/信鸽/光速通讯物理延迟、传送法则豁免 |
| **因果脏波纹（Ripple）** | 沿显式 `CAUSED_BY` / `DEPENDS_ON` 边求前向依赖闭包，输出带路径证据的 `RippleReport` | 决定哪些关系属于因果依赖边（**绝不默认沿任意边盲目扩散污染**）；支持改稿或幻觉降级后一键标出下游全部悬空剧情 |

---

## 7. 4 级语义提取管线与项目配置自动编译（`ExtractionBundle`）

全局抽取框架 `narrative_os/extraction/` **不含任何作品词汇或题材硬编码**。打开项目时，自动将项目配置编译为一份**不可变、带内容哈希的 `ExtractionBundle`**（写入 `projects/<id>/build/extraction_bundle.json`，保证 100% 可复现）：

1. **Pass 0（零 API 词典与候选装配）**：
   - 从项目 `glossary.yaml` + 当前库活跃实体/别名/容器树生成候选词典与歧义集（**词典仅做候选提示与归一化辅助，不替代事实判定**）。
2. **Pass 1（Scene Director — 强模型，每章 1 次，低 Token）**：
   - 自动注入项目已启用的 `Capability Packs`、叙事策略与历法规范，先钉死本章属于哪个 `NarrativeArc`（延续 / 尾声 / 新叙事维度开端）、客观时间锚点、现实/回忆/幻觉/书信层、容器位置与场间边。
3. **Pass 2（分场并发原子超边抽取 — 快模型如 `deepseek-v4.1-flash` 并行）**：
   - 自动根据 `ontology_ext.yaml` 编译严格 JSON Schema，强制输出类型化实体 ID、超边参与角色、作用范围与 **`LangExtract` 式原文半开字符偏移 `[start, end)`**（保留原文编码与规范化字符映射表，原文对齐失败直接拦截）。
4. **Pass 3（暂存区 Staging 门禁 + 高危定向二审）**：
   - 按项目 `extraction_policy.yaml` 校验置信度与高危触发条件（如关键状态维度变更、唯一实体易主、容器毁灭、或 Clingo ASP 报出 `unresolved_conflict`）；高危/冲突项才把对应 1–2 段原文交强模型或本地 NLI 定向二审；不确定项留在暂存区供人工在 Workbench 确认，严禁直污染正史。

---

## 8. 标准化项目目录规范与 CI 纯度铁律

### 8.1 仓库与项目实例目录规范

```text
narrative_os/                     # Layer 0: 100% 普适核心框架（可独立打包发布）
  core/                           # models, store(SQLite+FTS5), topology(rustworkx),
                                  # gateway, asp_compiler, retriever(PPR), ripple, bundle_compiler
  extraction/                     # 4级通用抽取引擎与 LLM 路由接口
capability_packs/                 # Layer 1: 可组合原子能力包
  lifecycle/                      # 通用多维状态机能力包
  dynamic_containers/             # 动态容器移动与毁灭传导包
  epistemic_fog/                  # 视角/秘密/谎言/不可靠叙述/幻觉降级包
  multi_arc/                      # 跨叙事维度 NarrativeArc 与双时间书信包
  temporal_branches/              # 时间分支/循环与记忆截断包
  conservation_laws/              # 唯一物品与数值资源守恒包
genre_presets/                    # Layer 2: 薄题材组合预设（YAML）
  hard_scifi.yaml
  xianxia_fantasy.yaml
  honkaku_mystery.yaml
  time_loop.yaml
  historical_ensemble.yaml
projects/                         # Layer 3: 具体小说实例化卡带（彼此严格隔离）
  <project_id>/
    manifest.yaml                 # 项目元数据、API版本、启用预设与能力包
    packs.lock.yaml               # 锁定能力包版本与配置哈希
    ontology_ext.yaml             # 本书自定义实体子类、关系、多维状态机、历法
    world_rules.yaml              # 本书结构化世界观公理与允许豁免范围
    glossary.yaml                 # 本书专名表、别名与歧义字典（零泄漏到 core）
    extraction_policy.yaml        # 路由模型配置、置信度门槛、高危二审策略
    narrative/arcs.yaml           # 本书叙事弧线/维度声明与锚点
    rules/custom_rules.lp         # 本书专属受限 ASP 规则片段
    examples/                     # 本书可选少样本抽取样例
    fixtures/ & tests/            # 本书专属回归与突变测试
    source/                       # 原始章节正文（默认 .gitignore）
    data/state.db                 # 本书专属 SQLite WAL 单文件库（默认 .gitignore）
    build/extraction_bundle.json  # 编译产物与哈希（默认 .gitignore）
```

### 8.2 6 道 CI 物理纯度门禁（用自动化防架构腐化）

1. **静态依赖方向检查**：CI 扫描 AST，`narrative_os/core` 严禁导入 `capability_packs`、`genre_presets` 或 `projects`。
2. **动态词表零泄漏扫描**：CI 自动读取所有 `projects/*/glossary.yaml` 中的专名，全量扫描 `narrative_os/`、`capability_packs/`、核心 `.lp` 与提示模板——出现任意 1 处命中即 CI 红灯。
3. **匿名化不变性测试（Anonymization Invariance）**：保留实体 ID 与图拓扑不变，将所有显示名与专名随机替换为无意义代号，核心状态机与 ASP 冲突判定结果必须 **100% 比特级一致**。
4. **Cartridge 契约测试套件**：至少准备 2 套风格截然相反的虚拟测试卡带（如“严格物理推理卡带” vs “允许分身与复活的科幻/奇幻卡带”）跑同一核心内核，验证内核零特判即可呈现完全不同的世界规则行为。
5. **唯一写入口物理锁检查**：写连接仅在 `TransactionGateway` 内部私有持有；所有无 `tx_context` 的写入尝试在连接层拒绝，CI 检查 CLI/MCP/Extractor/UI 均只通过网关写入。
6. **规则包装载冲突检查**：缺失依赖、重复 `RuleId`、未授权覆盖硬不变量、`supersedes` 成环或双重冲突覆盖必须在装载期直接报错拒绝启动。

---

## 9. 反过度设计红线与分阶段落地路线

为避免把“普适扩展性”做成臃肿空架子，严格划分三阶段边界：

| 阶段 | 明确交付范围 | 明确砍掉 / 推迟（反过度设计红线） |
| :--- | :--- | :--- |
| **MVP（V2.0 立即开干）** | ① 四层目录与 `manifest.yaml` / `ExtensionPack` 命名空间装载器；<br>② Core Kernel（通用实体/超边/双时态/SourceSpan/唯一网关/SQLite WAL+FTS5+`rustworkx`/PPR/因果脏波纹）；<br>③ 核心 5 个基础能力包（`lifecycle` 多维状态机、`dynamic_containers`、`epistemic_fog`、`multi_arc`、`temporal_branches`）+ ASP 三类策略与受限例外机制；<br>④ 4 级抽取配置编译器 `ExtractionBundle` + 2 套对照虚拟题材卡带 + 6 道 CI 纯度门禁 | ❌ 不写任意第三方可执行 Python 插件沙箱；<br>❌ 不写通用本体自动数据库迁移语言；<br>❌ 不做全量 13 种 Allen 区间代数求解器（先落地 `BEFORE` / `SAME_INSTANT` / `OVERLAPS` + 防环） |
| **V2.1（真实长篇打磨期）** | ① 在用户提供结构完整的新章节上实例化首个真实项目卡带，实跑 Stage 3B 端到端抽取对照（`E0` vs `E1` vs `E2`）；<br>② 补齐完整 Allen 区间关系、多历法适配器、`conservation_laws` 数值/冷却守恒包与通讯延迟包；<br>③ 按需接入本地轻量中文 `bge` / `NLI` 语义插件复测 `M2` | ❌ 不做远程多租户 SaaS 或规则市场 |
| **V2.2（生态成熟期）** | Workbench 可视化立体图谱/弧线视图/脏波纹高亮与人工微调回流唯一网关、MCP Server 暴露、跨项目卡带模板复用与迁移工具 | 按实际长篇创作痛点演进，拒绝纸面自嗨 |
