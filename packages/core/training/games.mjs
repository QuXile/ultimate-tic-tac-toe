import { closeSync, existsSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as standard from './corpus.mjs';
import * as scoring from './scoring.mjs';
import { buildNative, preferredBackend } from './native.mjs';
import { coreModule, pool, workerCount } from './reference.mjs';

const [command, root, rule] = process.argv.slice(2);
const teachers = { standard, 'local-lines': scoring, 'cross-lines': scoring.cross };
if (!['run', 'status', 'verify'].includes(command) || !Object.hasOwn(teachers, rule)) {
  throw Error('请通过 pnpm ai 运行采集工具');
}
const points = rule !== 'standard';
const { assertPlan, configuration, corpus } = teachers[rule];
const database = join(root, 'games.sqlite');
const readOnly = command !== 'run';
const batch = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
if (batch.task !== 'collect' || !batch.id.startsWith(rule + '/') || !readOnly && batch.status !== 'running') {
  throw Error('采集库与任务不一致');
}
const labels = { natural: '自然', focus: '推荐首手', opening: '开局', middle: '中盘', tactical: '战术', repeat: '复弈' };
const phases = { paused: '已暂停', running: '生成中', stopping: '暂停中', checking: '终局校验中', complete: '已完成', error: '异常退出' };

const db = new DatabaseSync(database, { readOnly });
const lock = join(root, 'collector.lock');
const lease = !readOnly || existsSync(lock) ? new DatabaseSync(lock) : null;
db.exec('PRAGMA busy_timeout = 10000');
if (!readOnly) db.exec(`PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  CREATE TABLE IF NOT EXISTS job (
    id INTEGER PRIMARY KEY CHECK(id=1), phase TEXT NOT NULL, owner INTEGER, plan TEXT,
    elapsed INTEGER NOT NULL DEFAULT 0, message TEXT
  );
  INSERT OR IGNORE INTO job(id, phase) VALUES (1, 'paused');
  CREATE TABLE IF NOT EXISTS sessions (
    started TEXT PRIMARY KEY, engine TEXT NOT NULL, workers INTEGER NOT NULL,
    completed INTEGER NOT NULL, elapsed INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, seed INTEGER UNIQUE NOT NULL, data TEXT NOT NULL
  );`);
const current = db.prepare('SELECT * FROM job');
const savedPlan = JSON.parse(current.get().plan);
const settings = batch.config;
const goals = savedPlan?.goals ?? standard.configureBatch(teachers[rule], settings).goals;
const total = Object.values(goals).reduce((a, b) => a + b);
const firstBatch = points && !goals.tactical;
const counts = db.prepare('SELECT kind, count(*) AS n FROM games GROUP BY kind');

// 独立锁随进程退出自动释放，重启后即使 PID 被复用也能继续。
function acquire() {
  try { lease.exec('BEGIN IMMEDIATE'); return true; }
  catch (error) { if (error.errcode === 5) return false; throw error; }
}

function alive(owner) {
  if (!owner || !lease) return false;
  if (lease.isTransaction || !acquire()) return true;
  lease.exec('ROLLBACK');
  return false;
}

function status() {
  const { phase, owner, elapsed, message, plan } = current.get();
  const byKind = Object.fromEntries(counts.all().map(r => [r.kind, r.n]));
  const n = Object.values(byKind).reduce((a, b) => a + b, 0);
  const config = JSON.parse(plan);
  const session = db.prepare('SELECT * FROM sessions WHERE engine=? ORDER BY started DESC LIMIT 1').get(config?.engine ?? '');
  const added = session ? n - session.completed : 0;
  const running = alive(owner);
  const label = !plan && batch.status === 'running' ? '正在启动' : owner && !running ? '已中断，可继续' : phases[phase];
  console.log(label + (running ? ' · PID ' + owner : ''), n + '/' + total, (100 * n / total).toFixed(2) + '%');
  if (session) console.log(config.backend === 'native' ? '本机加速' : config.backend === 'wasm' ? 'Wasm 搜索' : '通用搜索', '·', session.workers, '个线程，本次生成', added, '局');
  console.log(Object.keys(goals).map(k => labels[k] + ' ' + (byKind[k] || 0) + '/' + goals[k]).join(' · '));
  if (points && n) scoring.summary(db, rule);
  if (added >= 100 && elapsed > session.elapsed && n < total) {
    const rate = added * 1000 / (elapsed - session.elapsed);
    const minutes = (total - n) / rate / 60;
    const eta = minutes < 60 ? Math.ceil(minutes) + ' 分钟' : (minutes / 60).toFixed(1) + ' 小时';
    console.log(rate.toFixed(2), '局/秒，按本次速度还需约', eta);
  }
  if (message) console.log(message);
  console.log(database);
}

function claim(plan) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const job = current.get();
    if (job.phase === 'complete' || !acquire()) return false;
    const config = JSON.stringify(plan);
    if (job.plan && job.plan !== config) {
      const message = '棋规、引擎、采样或预算已变更，不能混入原数据。';
      db.prepare("UPDATE job SET phase='error', owner=NULL, message=?").run(message);
      throw Error(message);
    }
    db.prepare("UPDATE job SET phase='running', owner=?, plan=?, message=NULL").run(process.pid, config);
    return true;
  } finally { db.exec('COMMIT'); }
}

function check(core, plan, exportAll = false) {
  const reader = corpus(core, plan);
  const requireAll = exportAll || current.get().phase === 'complete';
  const out = join(root, 'games.jsonl');
  const fd = exportAll ? openSync(out + '.part', 'w') : undefined;
  let completed = 0;
  try {
    for (const { id, kind, seed, data } of db.prepare('SELECT * FROM games ORDER BY id').iterate()) {
      const row = JSON.parse(data);
      if (row.kind !== kind || row.seed !== seed || id < 0 || id >= total) throw Error('对局索引错误 ' + id);
      reader.check(row, id);
      reader.replay(row);
      if (exportAll) writeFileSync(fd, data + '\n');
      completed++;
    }
  } finally { if (exportAll) closeSync(fd); }
  if (requireAll || completed === total || plan.engine === scoring.recordedEngine) reader.complete();
  if (exportAll) renameSync(out + '.part', out);
  console.log('已重放校验', completed, '局');
}

async function run() {
  setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
  const threads = workerCount();
  const source = coreModule(), core = await import(source);
  const backend = JSON.parse(current.get().plan)?.backend ?? preferredBackend();
  const plan = standard.configureBatch(configuration(source, core, backend), settings);
  if (!claim(plan)) return;
  const from = current.get().elapsed, started = performance.now();
  const elapsed = () => from + Math.round(performance.now() - started);
  try {
    const date = new Date().toISOString();
    console.log(date, '启动采集', process.pid, threads, '线程', plan.engine, plan.budget);
    writeFileSync(join(root, 'collection.json'), JSON.stringify(plan, null, 2));
    const pending = new Set(Array.from({ length: total }, (_, i) => i));
    for (const { id } of db.prepare('SELECT id FROM games').iterate()) pending.delete(id);
    db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)').run(date, plan.engine, threads, total - pending.size, from);
    const accelerator = pending.size && backend === 'native' ? buildNative(plan) : null;
    const indices = pending.values();
    const insert = db.prepare('INSERT INTO games(id,kind,seed,data) VALUES(?,?,?,?)');
    const tick = db.prepare('UPDATE job SET elapsed=?');
    const stop = () => db.prepare("UPDATE job SET phase='stopping' WHERE phase='running'").run();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    await pool(new URL(points ? './scoring.mjs' : './sample.mjs', import.meta.url), threads, { source, plan, accelerator },
      () => !existsSync(join(root, 'pause')) && current.get().phase === 'running' ? indices.next().value : undefined,
      row => {
        db.exec('BEGIN IMMEDIATE');
        try {
          insert.run(row.index, row.kind, row.seed, JSON.stringify(row));
          tick.run(elapsed());
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        pending.delete(row.index);
        if (pending.size % 1000 === 0) console.log(new Date().toISOString(), total - pending.size, '/', total);
      });
    if (!pending.size) {
      db.exec("UPDATE job SET phase='checking'");
      check(core, plan, true);
    }
    db.prepare('UPDATE job SET phase=?, owner=NULL, elapsed=?').run(pending.size ? 'paused' : 'complete', elapsed());
  } catch (error) {
    db.prepare("UPDATE job SET phase='error', owner=NULL, elapsed=?, message=?").run(elapsed(), String(error));
    throw error;
  }
}

try {
  if (command === 'run') await run();
  if (command === 'verify') {
    const plan = JSON.parse(current.get().plan);
    if (!plan) throw Error('缺少采集配置，无法校验棋谱。');
    const source = coreModule();
    const core = await import(source);
    assertPlan(plan, source, core, { replay: true, firstBatch });
    check(core, plan);
  }
  db.exec('BEGIN');
  status();
  db.exec('COMMIT');
  if (!readOnly && current.get().phase !== 'complete') process.exitCode = 75;
} finally {
  lease?.close();
  db.close();
}
