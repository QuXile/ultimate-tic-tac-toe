export const MAX_STATIC_ROWS = 96;

// 棋谱和候选表的行号从 1 开始。首尾各多挂载约一屏，另保留当前行和焦点行。
export function visibleRows<T extends { step: number }>(rows: readonly T[], cursor: number, focus: number,
    top: number, height: number, listHeight: number): readonly T[] {
  if (rows.length <= MAX_STATIC_ROWS) return rows;
  const pitch = listHeight / rows.length;
  const stride = pitch >= 1 ? pitch : 38;
  const page = Math.max(6, Math.ceil(height / stride));
  const first = Math.max(0, Math.floor(top / stride) - page);
  const last = first + page * 3 + 2;
  const current = Math.max(cursor, 1);
  return rows.filter(({ step }) => step > first && step <= last || step === current || step === focus);
}
