import type { Detail } from './params.svelte';

export const sideHost = Symbol('sideHost');

export interface LibraryHeader {
  readonly title: string;
  readonly compact: boolean;
  readonly busy: boolean;
  readonly backLabel?: string;
  readonly confirming: boolean;
  readonly editing: boolean;
  back: () => void;
}

// 每层只允许一个子面板，父表单始终挂载，返回时无需重建草稿。
export interface SideHost {
  readonly title: string;
  detail: { name: Detail; pinned: boolean } | null;
  showDetail: (name: Detail, pinned: boolean) => void;
  cover: (name: Detail, covered: boolean) => void;
  register: (header: LibraryHeader) => () => void;
}
