export function formatElapsed(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '--s';
  const seconds = Math.max(0, ms) / 1000;
  return `${seconds.toFixed(1)}s`;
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

export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('en-US');
}
