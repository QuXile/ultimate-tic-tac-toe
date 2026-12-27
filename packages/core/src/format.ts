export function formatElapsed(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '--s';
  if (ms > 0 && ms < 1) return '<1ms';
  if (ms < 999.5) return `${Math.max(0, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatElapsedExact(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(3)}s`;
}

export function percent1(rate: number): number {
  return Math.round(rate * 1000) / 10;
}

export function formatPercent1(rate: number): string {
  return `${percent1(rate).toFixed(1)}%`;
}

export function formatMargin(rate: number): string {
  if (rate > 0 && rate < .0001) return '< 0.01%';
  return '±' + (rate < .001 ? (rate * 100).toFixed(2) + '%' : formatPercent1(rate));
}

export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('en-US');
}
