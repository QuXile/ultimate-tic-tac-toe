import { params, type Detail } from '../params.svelte';

// 快捷入口只滚动设置正文，离开控件时只清理自己的定位请求。
export function locate(name?: Detail) {
  return (control: HTMLElement) => {
    const target = params.detail;
    if (!target?.pinned || target.name !== name) return;
    const frame = requestAnimationFrame(() => {
      if (params.detail !== target) return;
      control.focus({ preventScroll: true });
      const panel = control.closest<HTMLElement>('.scroll-y');
      if (!panel) return;
      const inset = control.matches('.block') ? 0 : (panel.clientHeight - control.offsetHeight) / 2;
      panel.scrollTop += control.getBoundingClientRect().top - panel.getBoundingClientRect().top - inset;
    });
    const release = () => { if (params.detail === target) params.detail = null; };
    control.addEventListener('blur', release);
    return () => {
      cancelAnimationFrame(frame);
      control.removeEventListener('blur', release);
    };
  };
}
