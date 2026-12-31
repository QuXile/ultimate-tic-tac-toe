import type { AiMark } from '../match/marks';

export type ReviewAction = 'initial' | 'check' | 'refresh';
export interface GradeChange {
  readonly from: AiMark;
  readonly to: AiMark;
  readonly source: ReviewAction;
}

export interface GradeSnapshot {
  line: string;
  // 仅用当前结果识别同一轮计算，改判记录不引用旧局面或估分。
  revision: object;
  action: ReviewAction;
  grade: AiMark;
  change?: GradeChange;
}

export function compareGrade(previous: GradeSnapshot | undefined, next: GradeSnapshot): GradeSnapshot {
  if (!previous || previous.line !== next.line) return next;
  const change = previous.grade === next.grade ? previous.change
    : { from: previous.grade, to: next.grade, source: next.action };
  return { ...next, change };
}

// 仅切换回看分支时保存改判。原始分析被替换后，旧摘要随之释放。
export class GradeHistory {
  #saved = new WeakMap<object, Map<string, GradeSnapshot>>();
  #visible: (GradeSnapshot | undefined)[] = [];
  #levels?: object;
  #branch = '';

  update(levels: object, branch: string, rows: (GradeSnapshot | undefined)[]) {
    const switched = this.#branch !== branch;
    if (this.#levels !== levels) {
      this.#levels = levels;
      this.#saved = new WeakMap();
    } else if (switched) {
      for (const row of this.#visible) {
        if (!row?.change) continue;
        const byBranch = this.#saved.get(row.revision) ?? new Map<string, GradeSnapshot>();
        byBranch.set(this.#branch, row);
        this.#saved.set(row.revision, byBranch);
      }
    }
    this.#branch = branch;
    this.#visible = rows.map((row, i) => {
      if (!row) return;
      const saved = switched ? this.#saved.get(row.revision) : undefined;
      const previous = switched ? saved?.get(branch) : this.#visible[i];
      saved?.delete(branch);
      return compareGrade(previous, row);
    });
    return this.#visible.map(row => row?.change);
  }
}
