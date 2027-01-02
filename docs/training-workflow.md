# 离线训练

在仓库根目录使用 Node.js 24、pnpm 12、Python 3.12 和支持 C++17 的 g++。先安装项目依赖，按设备安装 PyTorch，再安装 `packages/core/training/requirements.txt` 中的依赖。可用 `UTTT_PYTHON` 指定解释器。

`train` 自动优先使用 CUDA。纯 CPU 时，给 `evaluate`、`export`、`benchmark`、`duel` 和 `selfplay` 加 `--set device=cpu`。教师与精确求解使用 CPU。

## 从新棋谱开始

下例用 PowerShell 和独立临时库演练连线争宫。逐条执行并确认上一步成功。正式实验改用持久目录。不要在现有库中复用这些编号。

```powershell
$env:UTTT_DATA_DIR = Join-Path $env:TEMP ('uttt-study-' + [guid]::NewGuid())
$env:UTTT_WORKERS = '6'
Write-Output $env:UTTT_DATA_DIR
pnpm ai plan collect line-lead --set games=1000 --set seed=910000000
pnpm ai collect line-lead --id teacher-001 --set games=1000 --set seed=910000000
pnpm ai replay line-lead/games/teacher-001
pnpm ai prepare line-lead --id dense-001 --set source=line-lead/games/teacher-001 --set sampling=dense
pnpm ai played line-lead --id played-001 --set dataset=line-lead/datasets/dense-001
pnpm ai solve line-lead --id solved-001 --set dataset=line-lead/datasets/dense-001 --set split=train --set remaining=10 --set cap=200000
pnpm ai plan train line-lead --recipe supervised
```

`supervised` 配方引用上面三个编号。若改名，需分别覆盖 `dataset`、`played` 和数组 `solved`。**开发评估显式指定 `split=val`，省略时会读最终检验集。**

```powershell
pnpm ai train line-lead --recipe supervised --id supervised-001
pnpm ai evaluate line-lead --set model=line-lead/runs/supervised-001 --set dataset=line-lead/datasets/dense-001 --set split=val
pnpm ai export line-lead --id candidate-001 --set model=line-lead/runs/supervised-001 --set dataset=line-lead/datasets/dense-001 --set role=best --set calibration=temperature
pnpm ai parity line-lead --set model=line-lead/models/candidate-001
```

`parity` 启动后在浏览器打开输出的本机地址。导入游戏时选择导出目录中的 `export/manifest.json` 和对应 ONNX。

## 审查依赖与历史模型

- `UTTT_DATA_DIR` 默认指向 `data/`。资产编号格式为 `规则/类别/名称`。用 `pnpm ai list --kind models --all` 查看本库模型，`pnpm ai info 编号` 查配置，`pnpm ai trace 编号` 追溯父资产，`pnpm ai report 编号` 读结果。
- `pnpm ai tasks --rule line-lead --json` 列出参数与暂停能力。新任务先用 `pnpm ai plan 任务 规则` 核对配方、上游和预算。配方放在 `packages/core/training/recipes/规则/`，`--set` 覆盖指定项。任务执行后以返回的完整编号为准。
- 长任务可加 `--background`。用 `pnpm ai status 编号` 查看进度。支持暂停的任务用 `pnpm ai pause 编号` 请求暂停。等进程在安全点停止，用 `pnpm ai audit 编号` 核对依赖后执行 `pnpm ai resume 编号 --background`。只恢复原配置。依赖变更时恢复对应源码，或另起新编号。
- `pnpm games status --rule line-lead` 查采集进度，`pnpm games verify --rule line-lead` 只读重放。用 `pnpm ai verify` 核查文件摘要。备份时保留棋谱、数据、权重、报告和源码快照。已完成的资产不可覆盖。

## 数据和评测

1. **划分。** 关联开局成组切分。`train` 训练，`val` 选轮次，`cal` 拟合校准，冻结后用 `test` 检验。用 `exclude` 保留外部留出棋谱与独立起点。宫间准备须保留 `cross-lines/evaluations/holdout-001`。重搜、派生分支和自弈都要排除留出帧的对称形式。
2. **标签。** `played` 汇总实着，`solve` 只保存所有合法着均已证明的帧，证明优先于重搜。`label` 同时给出 `model` 和原标签 `search` 时只重搜训练区的未证明分歧。更换数据集后重新生成对应标签。标准与宫间可用 `successors` 训练应手方价值，生成前将分支标签和混入的自弈批次加入排除集。
3. **续训。** `selfplay` 指定 `model`、`dataset`、`games` 和每步 `visits`。逐批重放后用 `mix` 指定基础集和 `batches` 数组。训练指定 `mix`、`parent` 和 `role`。微调重建优化器，断点恢复沿用已保存状态。
4. **独立检验。** `evaluate` 的 `compare` 指定同规则对照。分别看每局一帧的预测、已解残局的最优着命中和逐候选排序。证明标签须匹配评测分区。`webVisits=[0,32]` 对照直接预测与每候选 32 次访问。实际对战的每步预算由所有候选共享。
5. **换边。** 用 `openings` 生成独立起点，`duel` 比等搜索量，`web-duel` 比等时。同一起点互换先后手，两局一组，按组报告得分和区间。空盘与首步诊断另列。核对导出误差和浏览器、房间推理后再考虑[随包发布](models.md#随游戏提供模型)。

## 复现到哪一步

以下为随包权重的导出资产。完整参数以原实验清单、检查点和源码快照为准。前五项使用和棋校准，连线争宫使用温度校准。

| 现行模型 | 导出资产 | 训练来源 |
| --- | --- | --- |
| 标准 M11 | `standard/models/standard-dual-m11` | `standard/runs/routes-fullhard-001`，best 第 14 轮，配方 `routes-m11`。M10 仅用于筛难例 |
| 标准 M10 轻量 | `standard/models/standard-dual-m10-compact` | `standard/runs/routes-48-proved-001`，best 第 23 轮 |
| 宫内 M6 完整 | `local-lines/models/m6-next` | 从 `m6-ctrl` 第 3 轮续训，取第 2 轮 |
| 宫内 M6 轻量 | `local-lines/models/scoring-dual-m6-compact` | `local-lines/runs/routes-tiny-play`，旧导入，last 第 8 轮 |
| 宫间 joint5 | `cross-lines/models/jan2-joint5` | `cross-lines/runs/jan2-joint5`，继承 joint4，取 last 第 5 轮 |
| 连线争宫 C | `line-lead/models/january-half-value-001` | 从监督权重续训，取第 8 轮 EMA |

本机默认库未找到宫内 M6 新完整版和连线争宫 C 的导出记录。先将 `UTTT_DATA_DIR` 指向原实验库，再按表中编号查 `trace`。只有随包 ONNX 时可以复测推理，不能恢复训练。

- **宫内**　加入第五批 1,920 局自弈和 6,144 帧中盘复查。以下命令保留现行模型相对 `m6-mix` 的覆盖项。
- **宫间**　从 `jan2-joint4` 末轮继续 5 轮，种子 106100210，使用第五批前缀、中盘重搜、50 万个追加子局面和 0.25 的同父比较权重。
- **连线争宫**　从 `supervised-001` 最佳第 11 轮续训，加入 7,050 局自弈。种子 105304001，批量 384，峰值学习率 0.00019 与 0.000065，`mixPolicy=10`、`mixValue=0.325`。

```powershell
pnpm ai plan train local-lines --recipe m6-mix --set parent=local-lines/models/m6-ctrl --set mix=local-lines/datasets/selfplay-0345 --set search=local-lines/labels/disagreement-005 --set epochs=2 --set patience=2 --set seed=105901023 --set 'rates=[0.000075,0.000025]' --set mixPolicy=2 --set mixValue=0.5
```
