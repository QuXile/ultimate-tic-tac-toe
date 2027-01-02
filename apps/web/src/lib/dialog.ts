import { panelAnchor, watchPlacement } from './placement';

export function modal(close: () => void) {
  return (dialog: HTMLDialogElement) => {
    function outside(event: PointerEvent) {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) close();
    }
    const trigger = document.activeElement;
    dialog.showModal();
    dialog.addEventListener('pointerdown', outside);
    return () => {
      dialog.removeEventListener('pointerdown', outside);
      dialog.close();
      queueMicrotask(() => {
        if (document.activeElement === document.body && trigger instanceof HTMLElement && trigger.isConnected) {
          trigger.focus({ preventScroll: true });
        }
      });
    };
  };
}

// 顶栏共用一个展开区。顶栏按钮也可由快捷入口或房间重连间接打开。
let dismissTop: (() => void) | undefined;

export function topPanel(edge: 'start' | 'end', close: () => void) {
  return (panel: HTMLDialogElement) => {
    const anchor = panelAnchor(panel, document)!;
    const bar = anchor.closest<HTMLElement>('.topbar')!;
    const trigger = document.activeElement;
    dismissTop?.();
    dismissTop = close;
    panel.dataset.topPanel = edge;
    function place() {
      const box = anchor.getBoundingClientRect();
      const screen = window.visualViewport;
      const top = Math.max(bar.getBoundingClientRect().bottom, screen?.offsetTop ?? 0) + 6;
      const bottom = screen ? screen.offsetTop + screen.height : window.innerHeight;
      const max = window.innerWidth - panel.offsetWidth - 8;
      const offset = edge === 'start' ? box.left : window.innerWidth - box.right;
      panel.style.setProperty('--panel-room', Math.max(0, bottom - top - 8) + 'px');
      panel.style.top = top + 'px';
      panel.style[edge === 'start' ? 'left' : 'right'] = Math.max(8, Math.min(offset, max)) + 'px';
    }
    function outside(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Element) || panel.contains(target) || target.closest('dialog:modal')) return;
      if (!target.closest('[aria-controls="' + panel.id + '"]')) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || dismissTop !== close) return;
      if (document.querySelector('dialog:modal') || panel.querySelector(':is(dialog:popover-open, select:open)')) return;
      event.preventDefault();
      close();
    }
    if (panel.showPopover) panel.showPopover();
    else panel.show();
    const stop = watchPlacement(panel, anchor, place, bar);
    panel.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      if (dismissTop === close) dismissTop = undefined;
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      stop();
      if (panel.open) panel.close();
      else panel.hidePopover?.();
      // 卸载时浏览器可能已把焦点交给 body；切到另一面板或输入框时不要夺回焦点。
      queueMicrotask(() => {
        if (dismissTop || document.activeElement !== document.body) return;
        const back = trigger instanceof HTMLElement && trigger.isConnected && trigger !== document.body ? trigger : anchor;
        back.focus({ preventScroll: true });
      });
    };
  };
}
