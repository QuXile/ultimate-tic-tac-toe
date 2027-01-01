"""Shared, lightweight task catalogue. Querying the CLI never imports the training runtime."""
from copy import deepcopy
from dataclasses import dataclass
import os

from workspace import HERE, RULES, read

TEACHERS = read(HERE / "teachers.json")


@dataclass(frozen=True)
class Task:
    kind: str
    name: str
    title: str
    defaults: dict
    required: str = ""
    optional: str = ""
    rules: tuple = tuple(RULES)
    resumable: bool = False
    dataset: bool = False

    @property
    def inputs(self):
        return self.required.split() + (["dataset"] if self.dataset else [])

    def parameters(self, task, rule):
        values = deepcopy(self.defaults)
        if self.dataset:
            dataset = {"cross-lines": "dense-002", "line-lead": "dense-001"}.get(rule, "sampled-001")
            values["dataset"] = f"{rule}/datasets/{dataset}"
        if task == "prepare":
            values.update(source=f"{rule}/games/teacher-001", sampling="sampled")
            if rule == "cross-lines":
                values.update(sampling="dense", exclude=["cross-lines/evaluations/holdout-001"])
            if rule == "line-lead":
                values.update(sampling="dense")
        if task == "solve":
            values.update(low=0 if rule == "standard" else 49, workers=min(12, os.cpu_count() or 1))
        if "calibration" in values and values["calibration"] is None:
            values["calibration"] = "draw" if rule == "local-lines" else "temperature"
        keys = set(values) | set(self.optional.split()) | set(self.required.split())
        if task == "collect":
            # 旧规则的配比固定，仍在计划和参数表中展示实际值。
            values.update({k: TEACHERS[rule][k] for k in ("budget", "minimaxChance")})
            if rule in ("cross-lines", "line-lead"):
                keys.add("minimaxChance")
                values["seed"] = 822000000 if rule == "cross-lines" else 911000000
        if task == "evaluate" and rule not in ("standard", "line-lead"):
            keys.difference_update(("webVisits", "workers"))
        if task == "train" and rule != "standard":
            keys.difference_update(("successors", "successorSamples", "successorWeight", "siblingWeight", "siblingReference"))
        return values, sorted(keys)


SEARCH = dict(device="cuda", games=32, batch=128, seed=1843001, visits=128, cpuct=1.5, reuse=True,
              tactics=True, role="best")
BASE_RULES = ("standard", "local-lines")
TASKS = {
    "collect": Task("games", "teacher", "采集分层教师棋谱", dict(seed=712000000, games=100000),
                    optional="budget", resumable=True),
    "prepare": Task("datasets", "sampled", "整理教师棋谱", {}, "source", "split exclude"),
    "played": Task("labels", "played", "按局面汇总实着", {}, dataset=True),
    "match": Task("evaluations", "teacher-match", "教师搜索换边对战",
                  dict(games=60, start=0, seed=1843001, first=dict(engine=0, depth=10),
                       second=dict(engine=1, iterations=65536)), "openings", "workers"),
    "web-duel": Task("evaluations", "web-duel", "网页引擎换边对战",
                     dict(opponent="mcts", ms=120, games=30, start=0, seed=1843001),
                     "model openings", "workers level"),
    "forecast": Task("evaluations", "forecast", "网页引擎胜和负预测",
                     dict(model="mcts", split="val", preset=False, calibration=True),
                     optional="limits workers", rules=BASE_RULES, dataset=True),
    "calibrate": Task("evaluations", "mcts-calibration", "拟合快速模拟校准系数", {},
                      optional="workers", rules=BASE_RULES, dataset=True),
    "solve": Task("labels", "solved", "精确残局求解",
                  dict(split="train", high=80, remaining=14, min_remaining=1, cap=200000,
                       samples=0, extra=0, seed=713311), optional="exclude solved", resumable=True, dataset=True),
    "successors": Task("labels", "successors", "从逐着证明提取落子后的价值标签", {},
                       "solved", "exclude", rules=("standard",), dataset=True),
    "label": Task("labels", "search", "生成搜索策略",
                  dict(model="mcts", visits=200000, per_stage=12500, seed=627301, extra=500000, role="best"),
                  rules=BASE_RULES, resumable=True, dataset=True),
    "train": Task("runs", "supervised", "训练网络", {},
                  "arch width depth heads dataset seed batch epochs rates weight valueWeight",
                  "played patience selectionValue amp capture emaDecay parent role teachers distill solved branches "
                  "saveDrawWeight optimalWeight search target mix mixValue mixPolicy successors successorSamples "
                  "successorWeight siblingWeight siblingReference", resumable=True),
    "evaluate": Task("evaluations", "accuracy", "评测预测与落子",
                     dict(device="cuda", role="best", split="test", calibration=None), "model",
                     "compare holdout solved children webVisits workers", dataset=True),
    "benchmark": Task("evaluations", "speed", "测量批量推理",
                      dict(device="cuda", role="best", sizes=[1, 32, 128, 512]), "model", dataset=True),
    "export": Task("models", "candidate", "导出并校准模型",
                   dict(device="cuda", role="best", calibration=None), "model", "identifier label description", dataset=True),
    "parity": Task("evaluations", "parity", "核对网页与房间推理", {}, "model"),
    "selfplay": Task("games", "selfplay", "神经网络自弈", dict(SEARCH, noise=.25, temperature=1., until=12),
                     "model", "policy value exclude", resumable=True, dataset=True),
    "mix": Task("datasets", "selfplay", "整理自弈棋谱", {}, "batches", "exclude", dataset=True),
    "openings": Task("evaluations", "openings", "独立换边起点", dict(seed=627881, count=1024),
                     optional="exclude plies balanced", dataset=True),
    "duel": Task("evaluations", "arena", "换边对战",
                 dict(SEARCH, start=0, depth=9, iterations=100000, opponent="mcts",
                      opp_visits=128, opp_cpuct=1.5, opp_reuse=True, opponentRole="best"),
                 "model openings", "policy value", resumable=True, dataset=True),
}
RESUMABLE = {name for name, spec in TASKS.items() if spec.resumable}


def check_task(rule, task):
    if rule not in RULES:
        raise ValueError(f"请选择规则 {', '.join(RULES)}")
    if task not in TASKS:
        raise ValueError(f"未知任务 {task}")
    if rule not in TASKS[task].rules:
        raise ValueError(f"{RULES[rule]}暂未接入 {task}")
    return TASKS[task]


def capabilities(rule=None):
    for name, spec in TASKS.items():
        if rule and rule not in spec.rules:
            continue
        rules = {}
        for target in ([rule] if rule else spec.rules):
            defaults, keys = spec.parameters(name, target)
            rules[target] = dict(defaults=defaults, parameters=keys)
        yield dict(task=name, title=spec.title, output=spec.kind, required=spec.inputs,
                   resumable=spec.resumable, rules=rules)
