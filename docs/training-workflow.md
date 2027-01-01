# 训练流程

[实验与数据记录](training.md) · [模型接口](models.md) · [重构与回归记录](refactor-plan.md)

所有命令从仓库根目录执行。`pnpm ai` 按规则和任务创建独立资产。采集、整理、训练和导出分别启动。日常网页开发无需安装训练环境。

## 环境与任务

使用 Node.js 24、pnpm 12.3.4、Python 3.12 和支持 C++17 的 g++。先安装项目依赖，再按显卡环境在虚拟环境中安装 PyTorch。本机验证使用 PyTorch 2.9.1 和 CUDA 12.8。在 Windows 上执行 `.venv/Scripts/python -m pip install -r packages/core/training/requirements.txt` 补齐依赖。也可用 `UTTT_PYTHON` 指定解释器。教师和精确求解使用 CPU，正式网络训练使用 CUDA。小批自弈可设 `--set device=cpu`。

- `pnpm ai tasks` 列任务。`pnpm ai tasks --rule line-lead --json` 给出必填项、默认值、可接受字段、输出类别和暂停能力。教师、求解和自弈通过 `training/native.mjs` 共用 `packages/core/build/` 编译缓存。
- `plan 任务 规则` 与执行命令加 `--dry-run` 共用解析。查询只需 Node 和 Python 标准库，不分配编号，不写索引，不启动搜索。执行时再核验文件、保存源快照和启动作业。
- `--recipe` 读 `packages/core/training/recipes/规则/` 内的方案名或指定 JSON。`--set 键=值` 按次覆盖，数组和对象用 JSON。要设置多项数组，也可放入配方。`--title` 记录目的。`--id` 指定新目录名，`--name` 指定自动编号前缀。
- 完整编号为 `规则/类别/名称`。规则有 `standard`、`local-lines`、`cross-lines`、`line-lead`。旧跨规则对照在 `matches/`。编号只能使用一次。先读计划中的实际上游、分区、排除来源、角色、轮次、校准和预算。`name` 是候选前缀，完整编号以启动输出为准。

## 路径一　复用已有资产

下面需要已有的本机训练库。默认目录是 `data/`。若只下载了游戏或仓库源码，请走[路径二](#从新棋谱开始)。

```powershell
pnpm ai list --rule standard --kind runs
pnpm ai info standard/models/standard-dual-m11
pnpm ai trace standard/models/standard-dual-m11
pnpm ai tasks --rule standard
pnpm ai plan train standard --recipe routes-m11
pnpm ai plan evaluate standard --set dataset=standard/datasets/dense-002 --set model=standard/models/standard-dual-m11 --set split=val
pnpm ai plan prepare standard --set sampling=dense --set split=standard/datasets/dense-002
```

`routes-m11` 使用 `standard/datasets/dense-002` 及其配套实着、证明、分支和子局面。`siblingReference` 只筛同父难例。要按计划新训，另起 `pnpm ai train standard --recipe routes-m11 --name repeat-m11`。这一步会创建新实验并占用 GPU。

密集整理引用 `split` 时，继承该数据集登记的外部排除来源，再与本次 `exclude` 去重合并。计划中 `reuse` 列出原分区和新增来源。上例继承六项。审查旧计划只读原记录。复用划分不保证新版本提取的帧逐行相同，换数据集后要配套重做标签。

## 从新棋谱开始

路径二使用新的 PowerShell 窗口和独立目录，以连线数领先演练。正式数据与评测见[首批实验记录](training.md#正式采集)。这里的 1,000 局只用于核对流程。正式实验用另一工作区、独立种子和审定预算。**每行完成且核对成功后再执行下一行。** 目录已用过时换新目录，勿覆盖。

```powershell
$env:UTTT_DATA_DIR = Join-Path $env:TEMP ('uttt-study-' + [guid]::NewGuid())
$env:UTTT_WORKERS = '6'
pnpm ai plan collect line-lead --set games=1000 --set seed=910000000
pnpm ai collect line-lead --id teacher-001 --set games=1000 --set seed=910000000
pnpm ai replay line-lead/games/teacher-001
pnpm ai prepare line-lead --id dense-001 --set source=line-lead/games/teacher-001 --set sampling=dense
pnpm ai played line-lead --id played-001 --set dataset=line-lead/datasets/dense-001
pnpm ai solve line-lead --id solved-001 --set dataset=line-lead/datasets/dense-001 --set split=train --set remaining=10 --set cap=200000
pnpm ai plan train line-lead --recipe supervised
```

默认配方 `supervised` 明确读取刚生成的 `dense-001`、`played-001`、`solved-001`。如果上游改名，配方中的 `dataset`、`played` 和 `solved` 数组也要相应替换。核对计划后继续。

```powershell
pnpm ai train line-lead --recipe supervised --id supervised-001
pnpm ai evaluate line-lead --set model=line-lead/runs/supervised-001 --set dataset=line-lead/datasets/dense-001 --set split=val
pnpm ai export line-lead --id candidate-001 --set model=line-lead/runs/supervised-001 --set dataset=line-lead/datasets/dense-001 --set role=best --set calibration=temperature
pnpm ai parity line-lead --set model=line-lead/models/candidate-001
```

`parity` 启动后在浏览器打开输出的本机地址。冻结权重和校准后，才用 `pnpm ai evaluate line-lead --set model=line-lead/models/candidate-001 --set dataset=line-lead/datasets/dense-001 --set split=test` 做一次独立检验。关掉该窗口后，环境变量随会话结束。保留实验目录和源快照以便复核。

## 暂停、恢复与各阶段检查

长任务可加 `--background`，用返回的编号查看进度。以下以演练中的采集为例。只在任务仍运行时请求暂停，待安全点写完再恢复。

```powershell
pnpm ai status line-lead/games/teacher-001
pnpm ai pause line-lead/games/teacher-001
pnpm ai audit line-lead/games/teacher-001
pnpm ai resume line-lead/games/teacher-001 --background
```

| 任务 | 可恢复 | 核对项 |
| --- | --- | --- |
| `collect` → games | 是 | `pnpm games status --rule line-lead` 查看分层、起点与速度。`pnpm games verify --rule line-lead` 只读重放。不指定规则时默认标准。采集库绑定引擎、采样代码和预算 |
| `prepare`、`mix` → datasets | 否 | 核对父 ID、分区、排除集、逐帧摘要和标签朝向 |
| `played`、`successors` → labels | 否 | 实着合法、自对称平分。子局面只含价值，核对去重与留出 |
| `solve`、`label` → labels | 是 | 绑定分区和摘要。分片核验输入行范围、次序、数量及内容，不接用损坏片 |
| `train` → runs | 是 | 恢复最近完整轮的网络、优化器、学习率、随机状态及启用的 EMA。历史以已核验检查点为准。已达到早停或轮数上限时只完成收尾 |
| `selfplay` → games、`duel` → evaluations | 是 | 保存分层或固定起点、轮次、种子、预算与棋谱。按批同步后更新进度，重放核对采样和双方身份 |
| `openings`、`match`、`web-duel` → evaluations | 否 | 起点独立性、双方模型或搜索配置、换边完整组、实际加载后端 |
| `evaluate`、`forecast`、`calibrate`、`benchmark`、`parity` → evaluations | 否 | 记录分区、校准来源、评测单位、误差和设备。不同任务的数值分别解读 |
| `export` → models | 否 | 检查权重摘要、轮次、图接口、校准和 ONNX 数值 |

只恢复原配置。先确认原进程已停，再检查资产、父文件及当前相关源码。`requiredMatches=false` 时在独立目录恢复当时版本核验，或用新编号重跑。环境变化会记录，GPU 并行归约仍可能带来微小差异。无恢复能力的任务失败后保留原件，用新编号重做。完成、导入、归档的资产不能原地覆盖。

## 数据与监督

**分区**　关联开局和复弈成组切分。`train` 训练，`val` 选轮次，`cal` 拟合校准，`test` 检验冻结后的结果。六手开局按棋子、下一宫和大小棋盘同步旋转镜像识别。隔离留出组后合并训练等价帧，保留胜和负与实着计数。完整局面对称键还要保留行棋方、归属、指引和落点朝向。派生分支另作保守占位排除。

**帧和标签**　每帧 200 字节，根据规则模板、边表和动态位还原为图接口 v1。`*.i32` 记录胜和负计数、棋谱索引、手数、自由选宫、是否为主测帧及关联组。训练对频数封顶再取幂。`played` 汇总实着，`label` 在标准和宫内规则下用 MCTS 或双头网络重搜。`solve` 与网页共用 C++ 求解器，离线只求胜和负，所有合法着都已证明才保存。完全证明优先于重搜。

**补算与派生**　`solve` 的 `remaining` 与 `cap` 分别控制剩余空位和节点上限。标准规则只计仍可下的空位，其他三套默认从第 49 手起筛选。`extra` 为 0 到 255，只在训练集派生分支。`label.extra` 是分歧时追加的 MCTS 预算，范围为 0 到 8,000,000。补算时在 `solved` 数组指定同数据集和同分区的直接证明标签，已解帧跳过，未解帧继续尝试。训练时同时列入原标签与补算标签。

**来源**　`exclude` 指向外部棋谱或起点，起点可在子目录中。`solve`、`successors`、`selfplay`、`mix` 及独立 `openings` 继承基础集的排除项，`mix` 还继承各批自弈的排除项。旧自弈若没有 `sampling.json`，仅按已核过原件的登记表恢复。`pnpm ai plan mix standard --set 'batches=["standard/games/selfplay-001"]'` 在 `historical` 列出当时实际排除的父资产。仅原 M8 批次单独复建时沿用有序六手。另给 `exclude` 时合并现行排除，分组也改用局面。详见[复建结果](training.md#训练评测与自弈)。

宫间准备须保留 `cross-lines/evaluations/holdout-001`，未具备该资产时先重建对应隔离材料。

## 网络与训练

四套 `supervised` 配方用各自的双头指引网络，共用数据读取、目标混合、训练、导出与评测。规则网络在 `packages/core/training/networks` 注册。`arch=graph-v1` 还支持 `heads=value`。图接口、适用规则和后端见[模型](models.md)。

| 选项 | 作用 |
| --- | --- |
| `parent`、`role` | 从同尺寸主干的已有权重微调，默认取 best，可选 last。微调重新创建优化器 |
| `teachers`、`distill` | 以教师输出蒸馏。双头目标需要相应的策略头 |
| `played`、`solved`、`search`、`mix` | 分别接入实着、证明、重搜和自弈整理结果。切换数据集时同步换标签 |
| `optimalWeight` | 在有优劣之分的逐着全证训练帧上，提高最优着集合的概率之和。0 或省略沿用原损失 |
| `emaDecay` | 取值从 0 到小于 1，0 关闭。按批更新平均模型，用于验证、选轮和导出。`unaveraged` 另存原模型读数 |
| `mixPolicy`、`mixValue` | 自弈样本的策略和价值权重，默认 1 和 0.55 |
| `saveDrawWeight` | 只调整已证最多能和且存在败着时的策略权重，默认 1。和棋依旧按半分计 |

标准规则另有 `successors`。从逐着全证且能改变结果的训练父局面提取非终局子局面，以应手方视角保存胜和负。排除原棋谱、留出帧的所有一步延伸和对称形式。与分支一起训练时，生成前将分支标签列入 `exclude`。训练中 `successorSamples` 控制每轮无放回抽样量，`successorWeight` 控制价值权重，子局面不复制父策略。

- 省略 `siblingWeight` 时从子局面直接抽样。显式设置后，每个入选父局面从最好和次好两档各取一着，每轮至多一对。批大小和抽样量均取偶数。权重为 0 只改变抽样，大于 0 再比较应手方预计得分的对数几率。原落子方较好的走法应留给对手更低的得分。
- `siblingReference` 使用同一数据集的最佳原始检查点。在抽出的父局面中，一半仍随机配对，另一半在优档取参考网络最不看好的着法，在次优档取它最看好的着法。优劣由证明确定，不使用校准和检验结果。

## 评测与自弈

1. **先选轮次并校准。** `calibration` 可选 `temperature`、`draw`、`none`。`draw` 在温度外再校正和棋相对胜负的偏差。导出后轮次与校准已固定。混用训练和导出编号时，命令中的校准只对训练实验生效。核对计划中价值头、策略头和对手各自的绑定，以及导出清单、权重摘要和 `metrics.json` 的 `calibratedBy`。
2. **比较预测。** `evaluate` 的 `compare` 接受同规则对照编号。主测每局一帧，实着首选和前三覆盖只算有选择的局面。`paired` 按关联组配对重采样给出近似 95% 区间。`holdout` 只能用于最终检验，与原分区分开统计。
3. **复查选点。** `solved` 要与评测分区相同。`children=true` 逐着重放，终局取实际结果，非终局取应手方负率加一半和率。策略首选与逐着排序分别计，接受所有并列最优着。分别看可胜与最多能和的错选。差值用当前模型减对照，损失以百分制计。
4. **复查网页。** 标准规则和连线数领先的导出模型可用 `--set webVisits=[0,32] --set workers=4`，需同分区证明标签。0 为直接预测，其余是每个候选 4 到 16,384 次访问。实际网页线程固定随机源，关闭独立求解，主进程核对合法着。查看 `review-orders.json` 及 `metrics.json` 下的 `exact` 和 `paired`。标准和宫内的 `forecast` 按原分区顺序每局一帧，网络预算 1 表示直接预测，`preset=true` 限预设起点。`calibrate` 用 `cal` 拟合 MCTS。
5. **检查两端。** `export` 比较 PyTorch 与 ONNX。`parity` 对照原局、对称局面、合法着和误差。记录 `backend` 或 `backends`。候选专用内核的 `layout.json` 只用于对应评测进程，旧候选或未支持的架构走 ONNX Runtime。测速用 `benchmark`，临时查看用 `pnpm bench:model 模型目录`。

### 同起点换边

以下沿用路径二的工作区。例子只演示关联，样本量不足以决定推荐。换边至少留一组未参与选择的独立起点。

```powershell
pnpm ai openings line-lead --id starts-001 --set dataset=line-lead/datasets/dense-001 --set count=64 --set seed=814520
pnpm ai match line-lead --set openings=line-lead/evaluations/starts-001 --set games=128
pnpm ai duel line-lead --set model=line-lead/models/candidate-001 --set openings=line-lead/evaluations/starts-001 --set opponent=mcts --set iterations=16384 --set visits=64 --set games=128
pnpm ai web-duel line-lead --set model=line-lead/models/candidate-001 --set openings=line-lead/evaluations/starts-001 --set opponent=mcts --set ms=120 --set games=128
```

`openings` 的常规起点至少留三种合法着法，避开已有开局族和留出局面。连线数领先要求双方归属差至多一宫，其他规则按总分差至多一分。离线生成与对战使用教师登记的策略，宫间为 `cross`、连线数领先为 `line`。网页引擎对战计划中的 `models` 会列出策略。游戏内的自动匹配仍按验证范围执行。

`match` 对比传统搜索，engine 0 为 Minimax，1 为 MCTS。不指定固定引擎时可按概率混用。`duel` 对比网络或传统搜索，MCTS 用 `iterations`，Minimax 用 `depth`。`web-duel` 的 `ms` 与 `level` 二选一。两局一组，胜 1 分，和半分。报告含先后手拆分、起点偏移、种子和区间。等工作量与等时分别标注。

诊断空盘与首步可设 `--set plies=[0,1] --set count=16`，只看 15 个首步类用 `[1]` 与 `15`。此时放开首步，不排除训练开局。诊断与已解残局都不能累入独立对战。

### 自弈与整理

`selfplay` 指定 `model`、`dataset`、`games` 和 `visits`。`exclude` 中列入留给独立复核的起点和棋谱。每批创建时冻结 `sampling.json`，恢复时核对摘要和配置。按局号、层、种子和重试次数验证，不套用今天的首步预设。标准按自然、宽探索、按对称类平衡的开局分为 2∶2∶6，默认温度 1、1.35、1.1，前 12、6、9 手采样。其他规则按预设和全盘 6∶4，全盘轮换 15 类。采样结束后停用温度与探索噪声。

限制同一六手开局的次数，拒收整局对称重复。`mix` 显式指定基础 `dataset` 和自弈编号数组 `batches`，重新核对每手，剔除留出局面。与基础集重合的帧只抽一次，有证明时保留原帧，否则采用自弈分布。另起训练并指定 `mix`。

`pnpm ai report cross-lines/datasets/routes-combined-002` 的 `frames` 列出含重试的已搜索步数 `searched`、入库帧 `recorded`、剔除留出后的原始帧 `retained` 和对称合并后的训练局面 `positions`。`perSecond` 分母为各批累计生成秒数，包含搜索预热与重试，不含后续整理。指定单批 `games` 只看搜索与入库。缺计时、计时中断或总数不符时不推算吞吐。

## 审查依赖与历史模型

```powershell
pnpm ai list --kind models --all
pnpm ai audit --kind models
pnpm ai audit cross-lines/evaluations/sealed-v64-002
pnpm ai report standard/evaluations/m11-test-comparison-001
pnpm ai report standard/evaluations/m11-test-duel-16-002
pnpm ai verify --quick
pnpm ai verify
pnpm ai replay local-lines/games/selfplay-003
```

`info` 查参数和使用者，`trace` 沿来源回溯，`audit` 审查依赖和恢复条件，`report` 只整理已有结果。全量查询可加 `--json`。`audit` 和 `report` 的 `--output` 只在库外新建文件。`pnpm ai index` 重建库内 Markdown 和 JSON 索引。`--all` 包含已归档模型，按资产编号和 ONNX 摘要识别。相同内容的不同实验保留各自身份。

`verify --quick` 核对清单和大小，`verify` 加查文件 SHA-256。`replay` 按正式规则重放并核对已有标签。字节统计包含失败或暂停任务的局部输出，排除清单、临时文件与 SQLite 旁路文件。共享源快照另存。新任务保留 Git 提交、含未提交修改的核心与训练源码、运行环境、父清单及文件指纹。数据、权重、报告与快照一起备份，不进 Git。活动目录不要移动。早期导入用 `files.*.origin` 查来源。

## 复现到哪一步

| 规则与配方 | 训练实验 | 选取与用途 |
| --- | --- | --- |
| 标准 `routes-m11` | `standard/runs/routes-fullhard-001` | 导出选 best。M10 的 `routes-main-001` 仅作同局面难例筛选 |
| 宫间 `supervised` | `cross-lines/runs/routes-main-001` | 基础网络取 best，供首轮微调和教师对照 |
| 宫间 `routes-focus15` | `cross-lines/runs/routes-focus15-001` | 读取基础网络 best 以及 `routes-play-001`，产出的 last 供下一轮使用 |
| 宫间 `routes-next` | `cross-lines/runs/routes-next-001` | 读取上一轮 last 和 `routes-play-002`，正式 002 导出选 last |
| 宫内 M6 完整、轻量 | `local-lines/runs/routes-play3`、`local-lines/runs/routes-tiny-play` | 旧导入，仅可追溯，分别固定 last 第 7、8 轮 |

宫间两轮配方均引用冻结的原始上游。要用自己重建的前序实验继续微调，显式传入 `--set parent=完整编号`，先检查计划中 role 和 mix。宫内 `supervised` 只提供基础监督训练，尚未复现两个 M6 的旧训练链。

审查中的「训练配方匹配」只表示训练配置与当前配方逐项一致，模型沿其 checkpoint 追溯。它不保证源码、环境和数值逐位相同。「已记录配置」表示有任务配置及源快照，未匹配训练配方。「仅可追溯」用于历史导入。「未完成」和「需复核」不能据此发布结果。

随包更新另作审核。`pnpm ai promote 编号` 会写入源码中的随包目录，只增加可试用项，不替换同名文件或改变自动选择。独立检验、换边和两端推理通过后再考虑执行。
