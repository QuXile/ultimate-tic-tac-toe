import { tick } from 'svelte';
import { verticalFit, watchPlacement } from './placement';

interface MenuOptions {
  count: () => number;
  index: () => number;
  pick: (index: number) => void;
}

export class Menu {
  open = $state(false);

  active = $state(0);
  root = $state<HTMLElement | null>(null);
  trigger = $state<HTMLElement | null>(null);
  #panel?: HTMLElement;
  readonly #opts: MenuOptions;

  constructor(opts: MenuOptions) {
    this.#opts = opts;
  }

  row(index: number) {
    return {
      role: 'menuitem' as const,
      tabindex: index === this.active ? 0 : -1,
      onfocus: () => {
        this.active = index;
      },
      onclick: () => this.pick(index),
    };
  }

  async toggle(): Promise<void> {
    if (this.open) {
      await this.close();
      return;
    }
    this.open = true;
    const current = this.#opts.index();
    this.active = current >= 0 && current < this.#opts.count() ? current : 0;
    await tick();
    this.#focusRow();
  }

  async close(refocus = true): Promise<void> {
    if (!this.open) return;
    this.open = false;
    if (!refocus) return;
    await tick();
    this.trigger?.focus({ preventScroll: true });
  }

  attach = (panel: HTMLElement) => {
    const root = this.root;
    if (!root) return;
    const container = root.closest<HTMLElement>('.scroll-y, .side-col')!;
    const bar = root.closest('dialog') ? null : document.querySelector('.topbar');
    this.#panel = panel;
    const stop = watchPlacement(panel, root, () => {
      const rect = root.getBoundingClientRect();
      const edge = container.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = Math.max(edge.top, bar?.getBoundingClientRect().bottom ?? 0, viewport?.offsetTop ?? 0);
      const bottom = Math.min(edge.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight);
      if (rect.bottom <= top || rect.top >= bottom) return void this.close(false);

      const height = Math.min(360, panel.scrollHeight + panel.offsetHeight - panel.clientHeight);
      const { flip, space } = verticalFit(rect, { top, bottom }, height, 12);
      const left = Math.max(edge.left, viewport?.offsetLeft ?? 0) + 6;
      const right = Math.min(edge.right, viewport ? viewport.offsetLeft + viewport.width : window.innerWidth) - 6;
      const x = Math.max(left, Math.min(rect.left, right - panel.offsetWidth));

      panel.style.maxHeight = Math.min(360, space) + 'px';
      panel.style.maxWidth = Math.max(0, right - left) + 'px';
      panel.style.setProperty('--enter-from', flip ? '4px' : '-4px');
      panel.style.top = flip ? 'auto' : 'calc(100% + 5px)';
      panel.style.bottom = flip ? 'calc(100% + 5px)' : 'auto';
      panel.style.left = x - rect.left + 'px';
    }, container);
    return () => {
      stop();
      this.#panel = undefined;
    };
  };

  pick(index: number): void {
    if (index < 0 || index >= this.#opts.count()) return;
    this.#opts.pick(index);
    void this.close();
  }

  onKeydown = (event: KeyboardEvent): void => {
    if (!this.open || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void this.close();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      void this.#move(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      void this.#move(-1);
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') &&
        event.target instanceof HTMLElement && event.target.role === 'menuitem') {
      event.preventDefault();
      this.pick(this.active);
    }
  };

  outside = (event: Event): void => {
    if (!this.open) return;
    const node = this.root;
    if (node === null) return;
    if (event.target instanceof Node && node.contains(event.target)) return;
    void this.close(false);
  };

  async #move(delta: number): Promise<void> {
    const count = this.#opts.count();
    if (count === 0) return;
    this.active = (this.active + delta + count) % count;
    await tick();
    this.#focusRow();
  }

  #focusRow(): void {
    const row = this.#panel?.querySelector<HTMLElement>('[role="menuitem"][tabindex="0"]');
    if (!row) return;
    row.focus({ preventScroll: true });
    const list = row.closest('.scroll-y')!;
    const bounds = list.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.top < bounds.top) list.scrollTop += item.top - bounds.top - 4;
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom + 4;
  }
}
