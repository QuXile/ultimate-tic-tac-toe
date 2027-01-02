export type SidePlacement = 'auto' | 'bottom' | 'workspace';
type Vertical = Pick<DOMRect, 'top' | 'bottom'>;

// 优先向下。完整内容放不下时才选空间更大的一侧。
export function verticalFit(anchor: Vertical, bounds: Vertical, height: number, gap: number) {
  const above = anchor.top - bounds.top - gap;
  const below = bounds.bottom - anchor.bottom - gap;
  const flip = below < height && above > below;
  return { flip, space: Math.max(0, flip ? above : below) };
}

// 着法定位的长列表在入口上方滚动，不能撑到步进器下方。
export function sideBounds(placement: SidePlacement, anchor: Vertical, rail: Vertical, viewport: Vertical) {
  const top = Math.max(rail.top, viewport.top + 8);
  const limit = placement === 'bottom' && anchor.bottom > top ? anchor.bottom : rail.bottom;
  return { top, bottom: Math.max(top, Math.min(rail.bottom, viewport.bottom - 8, limit)) };
}

export function sideTop(placement: SidePlacement, anchor: Vertical, bounds: Vertical, height: number) {
  const { top, bottom } = bounds;
  if (placement === 'workspace') return top;
  // 下半区以底边为基准，列表增减时尽量不跨过入口。
  const below = anchor.top + anchor.bottom > top + bottom;
  const preferred = placement === 'bottom' ? anchor.bottom - height
    : below ? anchor.bottom + 6 - height : anchor.top - 6;
  return Math.max(top, Math.min(bottom - height, preferred));
}

export function panelAnchor(panel: HTMLElement, scope: ParentNode) {
  const controls = '[aria-controls="' + panel.id + '"]';
  return scope.querySelector<HTMLElement>(controls + '[data-panel-anchor]') ?? scope.querySelector<HTMLElement>(controls);
}

// 只跟随入口所在区域的滚动。浮层内容自身滚动时不反复量取布局。
export function watchPlacement(panel: HTMLElement, anchor: HTMLElement, place: () => void, ...bounds: HTMLElement[]) {
  let frame = 0;
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); });
  }
  function scroll(event: Event) {
    if (event.target instanceof Node && event.target.contains(anchor)) schedule();
  }
  place();
  const observer = new ResizeObserver(place);
  for (const node of [panel, anchor, ...bounds]) observer.observe(node);
  window.addEventListener('resize', schedule);
  document.addEventListener('scroll', scroll, true);
  const viewport = window.visualViewport;
  viewport?.addEventListener('resize', schedule);
  viewport?.addEventListener('scroll', schedule);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', schedule);
    document.removeEventListener('scroll', scroll, true);
    viewport?.removeEventListener('resize', schedule);
    viewport?.removeEventListener('scroll', schedule);
  };
}
