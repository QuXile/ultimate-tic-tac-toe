import { processed, queueResult, type Queue } from './idleAnalysis';

const labels = {
  capped: '已达上限', stable: '已稳定', complete: '已达标',
  hidden: '页面不可见', thinking: '棋手思考中', disabled: '仅手动', restricted: '房间限制',
  error: '等待处理错误', paused: '已暂停', waiting: '等待开局', end: '等待终局', quiet: '等待暂停或终局',
  initialPaused: '初评已暂停', initial: '等待初评', opening: '正在评估开局',
  updating: '更新中', manual: '可手动深入', ready: '可继续', between: '初评间隙求解', queued: '队列中',
  direct: '直接预测', off: '已关闭', stale: '待更新', unnecessary: '无需复查',
} as const;

export type TaskPhase = keyof typeof labels;
export type Activity = { state: 'busy' | 'paused' | 'waiting' | 'error' | 'off'; text: string };

export function phaseLabel(value?: TaskPhase) {
  return value ? labels[value] : '';
}

export const taskNames = { ai: 'AI 复查', proof: '精确求解', initial: '初评', refresh: '重新估算', hint: '落子建议' };

// 界面只随队列启停变化。调度器可在两类任务和不同步骤间频繁轮换。
export function queueLabel(ai?: Queue, proof?: Queue, step?: number) {
  if (!ai?.job && !proof?.job) return '';
  const scope = step ? '第 ' + step + ' 步 · ' : '';
  if (ai?.job && proof?.job) return step ? scope + '复查与求解' : 'AI 复查与求解';
  return scope + (ai?.job ? taskNames.ai : taskNames.proof);
}

export function queueMeters(ai?: Queue, proof?: Queue) {
  const meter = (name: string, q: Queue) => ({ name, processed: processed(q), total: q.total });
  const result = [];
  if (ai?.job) result.push(meter(proof?.job ? '复查' : taskNames.ai, ai));
  if (proof?.job) result.push(meter(ai?.job ? '求解' : taskNames.proof, proof));
  return result;
}

const actions = { initial: '分析', adjust: '调整上限', deepen: '深入分析', stable: labels.stable, complete: '已完成' };

export function taskAction(initial: boolean, enabled: boolean, result?: ReturnType<typeof queueResult>) {
  const id = initial ? 'initial' : !enabled ? 'complete' : result === 'capped' ? 'adjust' : result ?? 'deepen';
  const title = initial ? '只分析未完成的步骤' : phaseLabel(result) || '沿用已有结果和剩余用时，优先核实实着与最优结果';
  return { id, label: actions[id], disabled: id === 'complete' || id === 'stable', title } as const;
}

export function taskControl(paused: boolean, error = false) {
  return error ? 'retry' : paused ? 'resume' : 'pause';
}

export function stepPhase(queue: Queue | undefined, ai: boolean, needs: boolean, waiting: boolean,
    active: () => TaskPhase): TaskPhase {
  if (!queue) return ai ? 'direct' : 'off';
  if (needs) return waiting ? 'initial' : 'stale';
  if (ai && queue.done) return 'unnecessary';
  return queueResult(queue) ?? active();
}
