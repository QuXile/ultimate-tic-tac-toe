import { mctsTreeBytes, type Settings, type WinRateEstimate } from '@uttt/core';

export function mctsEstimateMs(settings: Settings, sample?: WinRateEstimate): number | undefined {
  if (!sample || sample.engine !== 'mcts' || sample.elapsedMs < 8 || sample.playouts < 100 || sample.decided) return;
  const ms = Number(settings['iterations']) * sample.elapsedMs / sample.playouts;
  return settings['budget'] === 'both' ? Math.min(ms, Number(settings['timeLimitMs'])) : ms;
}

export function mctsCost(settings: Settings, sample?: WinRateEstimate): string {
  const count = Number(settings['iterations']);
  const mb = mctsTreeBytes(count + 1) / 1048576;
  const memory = mb < 0.1 ? Math.ceil(mb * 1024) + ' KiB' : mb.toFixed(1) + ' MiB';
  const size = `搜索树按需增长。按完整节点估算约 ${memory}，不含查表和预留空间。`;
  const ms = mctsEstimateMs(settings, sample);
  if (ms === undefined) return size;
  const duration = ms >= 1000 ? (ms / 1000).toFixed(1) + ' 秒' : Math.max(1, Math.round(ms)) + ' 毫秒';
  return `按本机当前局面估计约 ${duration}。${size}`;
}
