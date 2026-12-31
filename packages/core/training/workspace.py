"""Local training assets. Manifests are authoritative, the catalogue is disposable."""
import hashlib
import json
import os
import platform
from importlib.metadata import PackageNotFoundError, version
import re
import subprocess
import time
import zipfile
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[2]
ROOT = Path(os.environ.get("UTTT_DATA_DIR") or PROJECT / "data").resolve()
RULES = {"standard": "标准规则", "local-lines": "宫内连线", "cross-lines": "宫间连线"}
KINDS = {"games": "原始棋谱", "datasets": "训练与评测局面", "labels": "补充标签", "runs": "训练实验",
         "models": "导出模型", "archive": "历史资料", "evaluations": "评测与对照"}
STATE = {"queued": "待启动", "complete": "已完成", "running": "运行中", "paused": "已暂停", "failed": "中断", "archived": "已归档"}


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def sync_file(f):
    f.flush()
    os.fsync(f.fileno())


@contextmanager
def atomic_file(path):
    temp = path.with_suffix(path.suffix + f".{os.getpid()}.tmp")
    try:
        with temp.open("wb") as f:
            yield f
            sync_file(f)
        # Windows 上读者短暂占用旧文件时，替换可能被拒绝。始终重用已写完并落盘的临时文件。
        for wait in (.01, .02, .04, .08, .16, .32, .5, 0):
            try:
                temp.replace(path)
                break
            except PermissionError as error:
                if not wait or getattr(error, "winerror", None) not in (5, 32, 33):
                    raise
                time.sleep(wait)
    finally:
        temp.unlink(missing_ok=True)


def write(path, value):
    body = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    with atomic_file(path) as f:
        f.write(body.encode("utf-8"))


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def folder(key):
    parts = key.split("/")
    if not ((len(parts) == 3 and parts[0] in RULES and parts[1] in KINDS) or
            (len(parts) == 2 and parts[0] == "matches")) or not re.fullmatch(r"[a-z0-9][a-z0-9._-]*", parts[-1]):
        raise ValueError(f"资产编号无效 {key}")
    return ROOT / key


def manifest(key):
    m = read(folder(key) / "manifest.json")
    if m["id"] != key or m["schema"] != 1:
        raise ValueError(f"目录与清单不一致 {key}")
    return m


def allocate(rule, kind, name):
    base = f"{rule}/{kind}/{name}"
    i = 1
    while folder(key := f"{base}-{i:03d}").exists():
        i += 1
    return key


def files(path):
    for p in sorted(path.rglob("*")):
        if p.is_file() and p != path / "manifest.json" and not p.name.endswith((".tmp", "-shm", "-wal")):
            yield p.relative_to(path).as_posix(), p


def inventory(path):
    if any(p.stat().st_size for p in path.rglob("*-wal")):
        raise ValueError(f"SQLite 仍有未合并事务 {path}")
    return {name: {"size": p.stat().st_size, "sha256": sha(p)} for name, p in files(path)}


def environment():
    packages = {}
    for package in ("torch", "numpy", "onnx", "onnxruntime", "scipy"):
        try:
            packages[package] = version(package)
        except PackageNotFoundError:
            pass
    return dict(python=platform.python_version(), node=subprocess.check_output(["node", "-v"], text=True).strip(),
                platform=platform.platform(), packages=packages)


def provenance(task):
    try:
        rev = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=PROJECT, text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.CalledProcessError):
        rev = None
    h, active = hashlib.sha256(), hashlib.sha256()
    code = {}
    web = PROJECT / "apps/web"
    roots = [HERE, HERE.parent / "src", HERE.parent / "native", web / "models", web / "bench"]
    suffixes = {".ts", ".py", ".mjs", ".hpp", ".cpp", ".js", ".wasm", ".json"}
    sources = [p for base in roots for p in sorted(base.rglob("*")) if p.suffix in suffixes and ".test." not in p.name]
    sources += [web / "src/workers/models.ts", web / "src/lib/ai/ratingSettings.ts",
                web / "src/lib/ai/pageSchedule.ts", web / "src/lib/ai/idleAnalysis.ts", HERE / "requirements.txt",
                PROJECT / "pnpm-lock.yaml", PROJECT / "pnpm-workspace.yaml", PROJECT / "package.json",
                HERE.parent / "package.json", web / "package.json", PROJECT / "tsconfig.json"]
    for path in sources:
        name = path.relative_to(PROJECT).as_posix()
        code[name] = path.read_bytes()
        h.update(name.encode())
        h.update(code[name])
        if task == "train":
            required = path.parent == HERE / "networks" or path in (HERE / "data.py", HERE / "targets.py", HERE / "train.py")
        elif task == "collect":
            required = (HERE.parent / "src" in path.parents or HERE.parent / "native" in path.parents
                        or path.parent == HERE and path.suffix == ".mjs")
        else:
            required = HERE.parent in path.parents
        if required:
            active.update(name.encode())
            active.update(code[name])
    dest = ROOT / "sources" / (h.hexdigest() + ".zip")
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        with atomic_file(dest) as f, zipfile.ZipFile(f, "w", zipfile.ZIP_DEFLATED) as z:
            for name, body in code.items():
                z.writestr(zipfile.ZipInfo(name), body, compress_type=zipfile.ZIP_DEFLATED)
    return {"commit": rev, "core": h.hexdigest(), "archive": sha(dest), "required": active.hexdigest(), "runtime": environment()}


def begin(key, task, title, parents, config):
    refs = {}
    for parent in dict.fromkeys(parents):
        if check(parent)["status"] != "complete" or parent.split("/")[0] != key.split("/")[0]:
            raise ValueError(f"来源未完成或规则不一致 {parent}")
        refs[parent] = sha(folder(parent) / "manifest.json")
    path = folder(key)
    snapshot = provenance(task)
    path.mkdir(parents=True)
    job = dict(schema=1, id=key, title=title, task=task, parents=refs, config=config, created=now(),
               source=snapshot, status="queued")
    write(path / "manifest.json", job)
    return job


def finish(job, result, status="complete"):
    path = folder(job["id"])
    if status == "complete":
        job.update(files=inventory(path), completed=now())
    job.update(status=status, result=result, updated=now())
    job.pop("pid", None)
    write(path / "manifest.json", job)
    index()


def scan():
    for rule in [*RULES, "matches"]:
        pattern = "*/manifest.json" if rule == "matches" else "*/*/manifest.json"
        for path in sorted((ROOT / rule).glob(pattern)):
            yield manifest(path.parent.relative_to(ROOT).as_posix())


def check_layout():
    for rule in [*RULES, "matches"]:
        base = ROOT / rule
        if not base.exists():
            continue
        for group in base.iterdir():
            if rule != "matches" and (group.name not in KINDS or not group.is_dir()):
                raise ValueError(f"规则目录中有未归类的文件 {group}")
            for asset in ([group] if rule == "matches" else group.iterdir()):
                if not (asset / "manifest.json").is_file():
                    raise ValueError(f"资产缺少清单 {asset}")


def check(key, full=True):
    m = manifest(key)
    path = folder(key)
    if "source" in m and full:
        for record in [m, *m.get("resumed", [])]:
            src = record["source"]
            if sha(ROOT / "sources" / (src["core"] + ".zip")) != src["archive"]:
                raise ValueError(f"{key} 源码存档已变化")
    if m["status"] in ("complete", "archived") and any(p.stat().st_size for p in path.rglob("*-wal")):
        raise ValueError(f"{key} 有未合并的写入记录")
    for parent, digest in m["parents"].items():
        if sha(folder(parent) / "manifest.json") != digest:
            raise ValueError(f"{key} 的上游清单已改变 {parent}")
    if m["status"] in ("complete", "archived"):
        listed = m["files"]
        found = dict(files(path))
        if set(found) != set(listed):
            raise ValueError(f"{key} 文件清单不同 {set(found) ^ set(listed)}")
        for name, p in found.items():
            ref = listed[name]
            if p.stat().st_size != ref["size"] or full and sha(p) != ref["sha256"]:
                raise ValueError(f"内容变化 {p}")
        for ref in m.get("checkpoints", {}).values():
            if listed[ref["file"]]["sha256"] != ref["sha256"]:
                raise ValueError(f"检查点与清单不一致 {key}")
    return m


def ascend(key):
    seen = set()
    def visit(k):
        if k not in seen:
            seen.add(k)
            for parent in manifest(k)["parents"]:
                yield from visit(parent)
            yield k
    yield from visit(key)


def reference_roles(m):
    cfg = m["config"]
    roles = {}
    for key in m["parents"]:
        if key == cfg.get("split"):
            roles[key] = "沿用分区"
        elif key in cfg.get("exclude", []):
            roles[key] = "排除"
        elif key == cfg.get("siblingReference"):
            roles[key] = "难例筛选"
        elif key in cfg.get("compare", []):
            roles[key] = "对照"
    return roles


def index():
    rows = []
    for m in scan():
        row = dict(id=m["id"], title=m["title"], status=m["status"], parents=list(m["parents"]),
                   bytes=sum(f["size"] for f in m.get("files", {}).values()), task=m["task"])
        if roles := reference_roles(m):
            row["roles"] = roles
        if m.get("checkpoints"):
            row["epochs"] = {name: ref["epoch"] for name, ref in m["checkpoints"].items()}
        if m["task"] == "export" and m["config"].get("checkpoint"):
            row["weights"] = m["config"]["checkpoint"], m["config"]["role"]
        rows.append(row)
    ROOT.mkdir(parents=True, exist_ok=True)
    write(ROOT / "catalog.json", rows)
    sections = {rule: name for rule, name in {**RULES, "matches": "跨规则实验"}.items()
                if any(r["id"].startswith(rule + "/") for r in rows)}
    lines = ["# AI 研究工作区", "", " · ".join(f"[{name}](#{name})" for name in sections.values()), "",
             f"共 {len(rows)} 项，已归档或完成的文件共 {sum(r['bytes'] for r in rows)/2**30:.2f} GiB。",
             "选择编号可查看来源、用途与文件摘要。用 `pnpm ai trace 编号` 追溯上游，`pnpm ai info 编号` 查看下游。",
             "目录由 `pnpm ai index` 生成，正在执行的任务以 `pnpm ai status` 为准。", ""]
    for rule, name in sections.items():
        group = [r for r in rows if r["id"].startswith(rule + "/")]
        lines += [f"## {name}", ""]
        for kind, title in (KINDS if rule in RULES else {"": "测试记录"}).items():
            items = [r for r in group if not kind or r["id"].split("/")[1] == kind]
            if not items:
                continue
            lines += [f"### {title}", "", "| 编号 | 目的 | 直接来源 | 状态 | MiB |", "| --- | --- | --- | --- | ---: |"]
            for row in items:
                key, roles = row["id"], row.get("roles", {})
                parents = [p for p in row["parents"] if p not in roles]
                note = row["title"].replace("|", "｜").replace("\n", " ")
                if epochs := row.get("epochs"):
                    note += f" · 最佳第 {epochs['best']} 轮，末轮 {epochs['last']}"
                links = [f"[{p.split('/')[-1]}]({p}/manifest.json)" for p in parents[:2]]
                source = "、".join(links)
                if len(parents) > 2:
                    source += f" 等 {len(parents)} 项"
                if row.get("weights"):
                    run, role = row["weights"]
                    source = f"[{run.split('/')[-1]}]({run}/manifest.json) · {role}"
                for role in dict.fromkeys(roles.values()):
                    refs = [k for k, v in roles.items() if v == role]
                    ref = f"[{refs[0].split('/')[-1]}]({refs[0]}/manifest.json)" if len(refs) == 1 else f"{len(refs)} 项"
                    source += (" · " if source else "") + role + " " + ref
                lines.append(f"| [{key.split('/')[-1]}]({key}/manifest.json) | {note} | {source or '—'} | "
                             f"{STATE[row['status']]} | {row['bytes']/2**20:.2f} |")
            lines.append("")
    write(ROOT / "INDEX.md", "\n".join(lines))
    return rows
