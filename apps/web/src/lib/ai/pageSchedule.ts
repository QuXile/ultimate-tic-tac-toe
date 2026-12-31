export const processors = globalThis.navigator?.hardwareConcurrency || 4;
export const MAX_YIELD_MS = 1500;

// 主动要建议时，允许快到时限的完整初评收尾。没有时限或尚在准备时立即让路。
export function finishFirst(started: number, limit: number, now: number) {
  return started > 0 && limit > 0 && started + limit > now && started + limit - now <= 40;
}

// 小核设备先求解，再用剩余时间估算。
export function serialReview(cores = processors) {
  return cores <= 4;
}

export function initialWait(hidden: boolean, localAI: boolean, automatic: boolean, hint: boolean,
    yielded: boolean, cores = processors) {
  if (hidden) return '页面不可见';
  if (!hint && automatic && localAI && cores <= 4 && !yielded) return '棋手思考中';
  return '';
}

// 按完整批次让路。计入当前批次前的等待，限制连续对弈时普通任务的最长等待。
export function openingWait(playing: boolean, analyzing: boolean, elapsed: number, cores = processors) {
  if (elapsed >= MAX_YIELD_MS || cores > 6) return '';
  if (playing) return '等待棋手';
  return analyzing ? '等待局面分析' : '';
}
