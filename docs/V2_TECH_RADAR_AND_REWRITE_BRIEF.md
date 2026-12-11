# V2 推翻重写：技术选型轮子清单与核心架构需求书

> **分支与归档状态**
> - 当前全新重写分支：`v2/clean-slate`
> - 全部旧代码（V3.4–V12，`15/15` 测试通过）已完整归档至：
>   - 磁盘参考目录：`_legacy_v12_reference/`（仅作逻辑、测试样例、前端样式参考，**严禁背负旧接口或旧 Schema 兼容包袱**）
>   - Git 永久归档分支：`legacy/v11-v12-archive` / `master`
>   - Git 永久标签：`backup/v11.6-pre-rewrite`、`archive/v12-legacy-final`
> - 目标运行环境：**Windows + Python 3.13**（本地单机优先、低运维、高性能）。

---

## 一、现成图谱与推理引擎轮子清单（2025–2026 实查评估）

### A. 推荐优先评估的 Top 3 现成底座

| 轮子 | 安装/形态 | 继承的核心优势 | 最契合我们需求的点 | 代价 / 约束 |
| :--- | :--- | :--- | :--- | :--- |
| **1. `SurrealDB` (Embedded)** | `pip install "surrealdb[embedded]"`<br>纯 Rust 进程内单文件 (`surrealkv://` / `mem://`) | **最像 CozoDB 的全能嵌入式单进程引擎**，高度活跃 | 原生一体化支持：**多跳图边 (`->`/`<-`) + 关系表 + 嵌套文档 + 原生 HNSW 语义向量 + 全文检索 + ACID 事务**；一条 SurrealQL 可做“时空/分支/现实层符号硬过滤 + HNSW 语义召回” | 无内置 Datalog 自动规则推导，业务推理规则需在 Python 层通过图查询表达 |
| **2. `TypeDB 3.0`** | `pip install typedb-driver` + 本地 Rust 服务 (`localhost:1729`) | **CozoDB 逻辑推理思想的“真超图终极进化版”**，Rust 全新重写 | 全球极少数**原生真超图（N 元多元关系，不用手搓中间节点）+ 强类型多态继承 + Schema 内置自动逻辑推理**；空间传递、克隆记忆截断、无授权复活报错可直接写成数据库级推理规则 | ① 需运行本地轻量服务进程（非纯进程内嵌入式）；<br>② **无内置向量索引**，需外挂轻量本地向量层（NumPy / `lancedb` / `sqlite-vec`）；<br>③ TypeQL 语法学习成本略高 |
| **3. `DuckDB` + `DuckPGQ` + `VSS`** | `pip install duckdb`<br>社区扩展 `duckpgq` + `vss` + `fts` | **最强递归 SQL + SQL:2023 标准图匹配 + 原生 HNSW 向量** | Windows + Python 3.13 预编译轮子最稳；单文件 `.duckdb` 零运维；`DuckPGQ` 支持图模式匹配与最短路 + 原生 `WITH RECURSIVE`（Datalog 级递归）+ 向量 + 全文检索 | 偏分析型引擎（OLAP），极高频单行碎写略重，但小说按章/按场批量事务提交完全够用 |

### B. 备选与可借鉴组件

| 轮子 | 定位 | 真实价值与定位 |
| :--- | :--- | :--- |
| **SQLite + 进程内内存超图 (`rustworkx` / Python 邻接投影) + NumPy `float16` 矩阵** | 零编译依赖的黄金稳健基线 | Python 3.13 标准库内置、25 年工业级 ACID 单文件回滚；百万字 `float16` 精确余弦检索仅 1–2ms；内存图多跳遍历 `<0.05ms`。若任何外部引擎在 Windows/Python 3.13 实测踩坑，可无缝兜底。 |
| **`ArcadeDB Embedded`** (`pip install arcadedb-embedded`) | 多模嵌入式图+文档+向量库 | 通过 JPype 内嵌轻量 JRE，支持 Cypher/SQL/向量与 $O(1)$ 内存指针遍历，Python 3.13 兼容；代价是引入 JVM 内存占用。 |
| **`Zep Graphiti`** (`graphiti-core`) | 开源双时态 AI Agent 记忆图谱 | 极佳的**设计参考**：`valid_at / invalid_at` 永不覆盖旧事实、混合检索（向量+BM25+图）、MCP 集成；但不适合直接套壳（装不下复活门/克隆截断/幻觉帧/书信双时间）。 |
| **`CogDB`** | 纯 Python 轻量三元组图+SIMD 向量 | 零二进制依赖，适合极简脚本原型，复杂多维图谱与事务隔离能力偏弱。 |

### C. 明确避坑清单（实查已停更或不匹配）

| 轮子 | 避坑实锤原因（截至 2026） |
| :--- | :--- |
| **`CozoDB` (`pycozo` / `cozo-embedded`)** | PyPI 最新版停在 `0.7.6`（**2023 年 12 月**），社区反馈核心维护几乎停滞；**无 Python 3.13 (`cp313`) Windows 预编译轮子**，嵌入式安装强依赖老版本 PyO3 本地 Rust 编译。**只吸收其 Datalog 范式（EDB/IDB 分离、分层否定、半朴素 Δ 增量推导、双时态 Validity 一等键），不直接押注其停更驱动。** |
| **`KùzuDB`** | 已于 **2025 年 10 月被 Apple 收购并正式归档（read-only）停更**（社区延续 fork 为 `LadybugDB`，尚在演进期）。 |
| **`Neo4j` / `FalkorDB`（独立服务版）** | 独立服务/Docker 运维重，且与本地文本账本分离易导致双库分布式事务撕裂与回滚困难。 |
| **`Microsoft GraphRAG` / `LightRAG`** | 社区摘要检索框架，无确定性状态机、无双时态、无因果帧隔离与回滚；仅借鉴其“分层摘要”思想用于 Tier 0 全局背景压缩。 |

---

## 二、轻量本地语义模型轮子清单（可插拔增强层）

原则：**小模型（100M–500M，本地毫秒级、零 API 费）专攻“正则太死板、大模型太慢太贵”的中间层**，且保持 Graceful Degradation（无模型时降级纯确定性模式）：

1. **关系蕴含与否定极性判别（升级 G06/G07，告别死板正则词表）**
   - 候选：`mDeBERTa-v3-xnli` / 中文 `Erlangshen-DeBERTa-v2-NLI` / `bge-reranker-v2-m3`（经 `onnxruntime` 或本地轻量守护进程运行）
   - 作用：输入 `(原文引文, 假设陈述)` 输出 `Entailment / Contradiction / Neutral`，真正理解文艺隐喻与复杂否定作用域。
2. **伏笔语义去重、自动核销初筛与跨章实体消歧**
   - 候选：`BAAI/bge-small-zh-v1.5`（~95MB）或 `BAAI/bge-m3`（多语+稠密/稀疏一体）
   - 作用：入库前语义合并近义伏笔（余弦 > 0.82）、章末召回 Top-K 待核销伏笔、消除“无名畸形女性 vs 垃圾场畸形女孩”类实体分裂。
3. **神经符号混合上下文编译**
   - 先用符号层做**硬过滤**（`branch_id`、`story_time_rank <= t`、`reality_layer`、`scope_tier`，绝不泄漏未来与幻觉），再用语义向量在合法集合内做**软排序召回**。

---

## 三、V2 新架构必须原生满足的 6 大立体叙事需求

1. **立体多维关系图谱（拒绝平面二元覆盖）**：关系自带 `visibility_layer ∈ {PUBLIC, SECRET, PERCEIVED}`、`holder_pov_id`、`(branch_id, valid_from, valid_to)`、`caused_by`；公开同盟 + 暗面敌对 + 第三方误判三层共存。
2. **非死板生死与实体派生体系**：
   - `AGENT`（兼容人/AI/共生体/神明）身份核与物理实例分离：`CLONE_OF` / `AVATAR_OF` / `HOST_BODY_OF` / `DISGUISED_AS` / `RECORDING_OF`，带 **`memory_cutoff_rank`**（克隆体自动继承截断点前记忆、不受本体死亡阻断）；
   - **合法状态逆转门（`reversal_cause` + `WORLD_RULE`）**：有合法复活/备份重启/假死揭露因果就放行不报错，无因诈尸必报。
3. **章与章、场与场的专属连通性（Scene Transition Graph）**：
   - `SEAMLESS_NEXT`（Δt=0，强检位置/伤势/道具接缝 100% 连续）、`TIME_SKIP(delta)`（推进/核销倒计时）、`PARALLEL_SYNC`（同刻互斥防分身）、`CAUSAL_TRIGGER`、`OBLIGATION_BRIDGE`、`EPISTOLARY_DISCLOSURE`（书信/档案的**内容时间**与**读信披露时间**分离）。
4. **局部背景 vs 全体背景清晰分层**：`scope_tier ∈ {GLOBAL, REGIONAL, LOCAL}`，局部微环境仅在当前场与无缝衔接场有效，跨 `TIME_SKIP` 自动归档衰减，绝不污染全局账本。
5. **幻觉与现实双粒度隔离 + 事后翻转**：场景级 `reality_layer` + **断言级 `HALLUCINATION_OVERLAY`**（现实场景夹杂单句幻觉不污染正史）；事后揭露前 N 场为幻觉时，状态转为 `DOWNGRADED_TO_BELIEF`（从客观正史撤回，但保留在当事人主观经历记忆中）。
6. **全叙事模式原生兼容**：倒叙、插叙、平行剪辑、时间循环分支、多 POV 认知差、书信体，由前置 **Scene Director Pass** 先钉死立体场景骨架，再并发抽取原子事实。

---

## 四、绝不能再重犯的工程铁律（从 V12 继承并升级）

1. **唯一写入网关（Single Write Gateway）**：CLI、MCP、抽取管线、Workbench 手工操作全部强制通过唯一网关提交事务，物理杜绝任何门禁绕过（彻底消灭旧版 Workbench 绕过 G02/G03 的顽疾）。
2. **EDB/IDB 分离 + 单一事务日志（`tx_log`）**：所有衍生状态与冲突可由基础事实增量重算；任意回滚/实体合并/幻觉揭露严格零孤儿、遥测 100% 幂等。
3. **全部 12 道硬门禁内建于网关与 CI**：DAG 无上限禁环、退休保护与级联清边、场景跨度闭合隔离、时空与分支严隔离、否定先于恢复极性判别、关系文本蕴含校验、置信度真实校准、零特定小说专名污染、性能红线压测。

---

## 五、Compact 后的第一步动作

1. 在当前 **Windows + Python 3.13** 环境下，对最终选定的现成底座（`SurrealDB Embedded` / `TypeDB 3.0` / `DuckDB + DuckPGQ` 三选一）做 **10 分钟实装连通性与能力微验证（POC）**；
2. 顺手探测本地已有轻量语义模型缓存；
3. 验证通过后直接启动 **V2 Sprint 1**（核心超图 Schema + 唯一写入网关 + 6 大复杂叙事对抗测试 + 百万字压测 + Codex 审查）。
