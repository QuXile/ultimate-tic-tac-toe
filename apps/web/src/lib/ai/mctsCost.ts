import { mctsTreeBytes, type Settings } from '@uttt/core';

function mctsEstimateMs(settings: Settings, msPerPlayout?: number): number | undefined {
  if (!msPerPlayout) return;
  const ms = Number(settings['iterations']) * msPerPlayout;
  return settings['budget'] === 'both' ? Math.min(ms, Number(settings['timeLimitMs'])) : ms;
}

export function mctsCost(settings: Settings, msPerPlayout?: number): string {
  const count = Number(settings['iterations']);
  const mb = mctsTreeBytes(count + 1) / 1048576;
  const memory = mb < 0.1 ? Math.ceil(mb * 1024) + ' KiB' : mb.toFixed(1) + ' MiB';
  const ms = mctsEstimateMs(settings, msPerPlayout);
  if (ms === undefined) return `预计搜索树占用 ${memory}`;
  const duration = ms >= 1000 ? (ms / 1000).toFixed(1) + ' 秒' : Math.max(1, Math.round(ms)) + ' 毫秒';
  return `预计 ${duration} · 搜索树约 ${memory}`;
}
