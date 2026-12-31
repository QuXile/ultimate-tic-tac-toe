<script module lang="ts">
  // 同一层共用一个展开区。沿三角形移向面板时，先记住穿过的入口，停下或转向才切换。
  type Passage = { next?: () => boolean; follow: (event: PointerEvent) => void };
  let passage: Passage | undefined;
  const held = new WeakMap<object, () => boolean>();
  const nestedEdge = 328;

  function toward(from: MouseEvent, box: DOMRect) {
    const sign = from.clientX < box.left ? 1 : -1;
    const near = sign * ((sign > 0 ? box.left : box.right) - from.clientX);
    const far = near + box.width;
    let progress = 0;
    // 目标在斜上方或斜下方时，三角区须覆盖远端角，允许斜穿长入口。
    const top = from.clientY < box.top ? far : near;
    const bottom = from.clientY > box.bottom ? far : near;
    return ({ clientX: x, clientY: y }: PointerEvent) => {
      const travel = sign * (x - from.clientX);
      if (near <= 0 || travel <= 0 || travel > far || travel < progress - 3) return false;
      progress = Math.max(progress, travel);
      const dy = y - from.clientY;
      return dy >= (box.top - from.clientY) * Math.min(1, travel / top) - 5 &&
        dy <= (box.bottom - from.clientY) * Math.min(1, travel / bottom) + 5;
    };
  }
</script>

<script lang="ts">
  import { onDestroy, setContext, untrack, type ComponentProps, type Snippet } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { params, type Detail } from './params.svelte';
  import { sideHost, type LibraryHeader, type SideHost } from './sidePage';
  import Icon from './Icon.svelte';

  let { name, title, icon, width = 412, alignTop = false, scroll = true, clickOnly = false, library = false,
    parent, trigger, children }: {
    name: Detail; title: string; icon: ComponentProps<typeof Icon>['name']; width?: number; alignTop?: boolean; scroll?: boolean;
    clickOnly?: boolean; library?: boolean; parent?: SideHost;
    trigger: Snippet<[HTMLButtonAttributes, boolean]>; children: Snippet<[() => void]>;
  } = $props();

  const id = $props.id();
  const slot = $derived(parent ?? params);
  const expanded = $derived(slot.detail?.name === name);
  const pinned = $derived(expanded && !!slot.detail?.pinned);
  let timer: ReturnType<typeof setTimeout>;
  let last: MouseEvent | undefined;
  let prior: MouseEvent | undefined;
  let crossing: Passage | undefined;
  let leaving = $state(false);
  let modal = $state(false);
  let button: HTMLElement;
  let restoring = false;
  let child = $state.raw<SideHost['detail']>(null);
  let covered = $state(false);
  let header = $state.raw<LibraryHeader>();
  const heading = $derived(header?.title ?? title);
  const backLabel = $derived(header?.confirming ? undefined : header?.backLabel || parent?.title);
  const pageWidth = $derived(header?.compact ? 440 : width);

  const host = setContext<SideHost>(sideHost, {
    get title() { return title; },
    get detail() { return child; },
    set detail(value) {
      child = value;
      if (!value) covered = false;
    },
    showDetail(key, pin) {
      stay();
      child = { name: key, pinned: pin };
    },
    cover(key, value) {
      if (child?.name === key) covered = value;
    },
    register(bar) {
      header = bar;
      return () => { if (header === bar) header = undefined; };
    },
  });

  function back() {
    if (header?.busy) return;
    if (header?.backLabel || header?.confirming) header.back();
    else exit();
  }

  // 切换预设可能移除已固定的入口。等本次跳转完成，只清理由原入口占用的状态。
  onDestroy(() => {
    const current = slot.detail;
    if (current?.name === name) queueMicrotask(() => {
      if (slot.detail === current) slot.detail = null;
    });
  });

  function rail(source: HTMLElement) {
    const drawer = source.closest('.drawer');
    return (drawer && getComputedStyle(drawer).position === 'fixed' ? drawer : source.closest('aside')!).getBoundingClientRect();
  }

  // 预览不覆盖父面板。至少给子页留出 304px 正文宽度和两侧间距，窄屏点击后才叠放。
  function canPreview(source: HTMLElement) {
    if (!('showPopover' in source) || rail(source).left < 356) return false;
    if (!parent) return true;
    const panel = source.closest('dialog[popover]');
    return !!panel && panel.matches(':popover-open') && panel.getBoundingClientRect().left >= nestedEdge;
  }

  function close() {
    if (!expanded) return;
    const restore = document.getElementById(id)?.contains(document.activeElement);
    if (restore) finishInput();
    if (expanded) slot.detail = null;
    if (restore) queueMicrotask(() => {
      if (document.activeElement !== document.body) return;
      restoring = true;
      button?.focus({ preventScroll: true });
      restoring = false;
    });
  }

  function stay() {
    clearTimeout(timer);
    if (passage === crossing) passage = undefined;
    crossing = undefined;
    prior = undefined;
    leaving = false;
  }

  function finishInput() {
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && field.closest('dialog[popover]')) field.blur();
  }

  function exit() {
    if (header?.busy) return;
    stay();
    if (prefersReducedMotion.current) return close();
    leaving = true;
    timer = setTimeout(close, 115);
  }

  function toggle(event: MouseEvent) {
    if (header?.busy) return;
    stay();
    button = event.currentTarget as HTMLElement;
    last = event;
    if (clickOnly && expanded) return close();
    slot.showDetail(name, !pinned);
  }

  function preview(event: PointerEvent) {
    const source = event.currentTarget as HTMLButtonElement;
    if (restoring || event.pointerType !== 'mouse' || event.buttons) return;
    if (source.disabled || !canPreview(source)) return;
    function show() {
      if (slot.detail?.pinned || held.get(slot)?.()) return;
      stay();
      button = source;
      last = event;
      if (!expanded) {
        if (!parent) finishInput();
        slot.showDetail(name, false);
      }
    }
    if (passage && (!expanded || source !== button)) {
      passage.next = () => {
        if (!source.isConnected || !source.matches(':hover')) return false;
        show();
        return true;
      };
    } else show();
  }

  const choosing = (panel: HTMLElement) => panel.querySelector(':is(dialog[open], select:open)');

  function leave(event: PointerEvent) {
    if (!expanded || pinned || child || held.get(slot)?.() || leaving || event.pointerType !== 'mouse' || !button) return;
    const panel = document.getElementById(id);
    const returning = event.currentTarget === panel;
    if (!returning && event.currentTarget !== button) return;
    if (event.buttons || panel && choosing(panel)) return;
    if (!last || !panel) return exit();
    const box = (returning ? button : panel).getBoundingClientRect();
    const start = prior && event.timeStamp - prior.timeStamp < 100 ? prior : last;
    const inside = toward(start, box);
    if (!inside(event)) return exit();
    const finish = () => {
      stay();
      if (!trip.next?.()) exit();
    };
    const trip: Passage = {
      follow(move) {
        if (!inside(move)) return finish();
        clearTimeout(timer);
        timer = setTimeout(finish, 180);
      },
    };
    passage = crossing = trip;
    timer = setTimeout(finish, 180);
  }

  function position(panel: HTMLDialogElement) {
    const source = panel.parentElement!;
    const workspace = source.closest('.drawer, .panels');
    const outer = parent && source.closest<HTMLDialogElement>('dialog[popover]');
    // 正在编辑、导入、确认或子页已固定时，悬停不能替换本页，也不改动用户的图钉。
    const occupied = () => !!(header?.busy || header?.editing || header?.confirming || child?.pinned ||
      held.get(host)?.() || panel.contains(document.activeElement) &&
      document.activeElement?.matches('input[type=number], input[type=search], input[type=text], textarea'));
    held.set(slot, occupied);
    const triggers = source.querySelectorAll<HTMLElement>('[aria-controls="' + id + '"]');
    if (!button?.isConnected || !button.matches(':hover'))
      button = [...triggers].find(node => node.matches(':focus-visible, :hover')) ?? triggers[0]!;
    function place() {
      const box = rail(source);
      modal = box.left < 356 || !panel.showPopover;
      const edge = outer?.getBoundingClientRect().left ?? box.left;
      const stack = !!outer && (modal || edge < nestedEdge);
      if ((modal || stack) && !pinned && !occupied()) return close();
      parent?.cover(name, stack);
      if (modal) {
        if (!panel.open) {
          panel.style.removeProperty('--space');
          panel.hidePopover?.();
          panel.showModal();
        }
      } else {
        if (panel.open) panel.close();
        const top = Math.max(box.top, 8);
        const bottom = Math.min(box.bottom, window.innerHeight - 8);
        panel.style.setProperty('--edge', (stack ? box.left : edge) - 12 + 'px');
        panel.style.setProperty('--space', bottom - top + 'px');
        if (!panel.matches(':popover-open')) {
          panel.inert = !pinned;
          panel.showPopover();
          panel.inert = false;
        }
        const preferred = alignTop ? top : button.getBoundingClientRect().top - 6;
        panel.style.setProperty('--top', Math.max(top, Math.min(bottom - panel.offsetHeight, preferred)) + 'px');
      }
    }
    function follow(event: PointerEvent) {
      if (event.pointerType !== 'mouse' || pinned || child || leaving || event.buttons || occupied()) return;
      if (crossing) return crossing.follow(event);
      const target = event.target as Node;
      if (!panel.contains(target) && !button.contains(target) && !choosing(panel)) return exit();
      if (!prior || event.timeStamp - prior.timeStamp > 60) prior = last;
      last = event;
    }
    function interact(event: PointerEvent) {
      if (child) return;
      const target = event.target as Node;
      // 确认窗位于详情上层。取消后应保留原来的选步和候选。
      if (!panel.open && target instanceof Element && target.closest('dialog[open]')) return;
      // 固定对比时，棋盘上的候选和面板内的对照选择是同一个操作。
      if (pinned && name === 'comparison' && target instanceof Element && target.closest('.cell.inspectable')) return;
      if (panel.open) {
        if (target !== panel) return;
        const r = panel.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) exit();
      } else if (panel.contains(target) || target instanceof Element && target.closest('[aria-controls="' + id + '"]')) {
        stay();
      } else if (!workspace?.contains(target)) exit();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || panel.open || child) return;
      if ([...document.querySelectorAll('dialog[open]')].some(other => !other.contains(panel))) return;
      event.preventDefault();
      back();
    }
    untrack(() => {
      place();
      if (pinned) {
        if (workspace?.matches('.drawer') && !modal) button.scrollIntoView({ block: 'nearest' });
        panel.querySelector<HTMLElement>('.return, .dismiss')!.focus({ preventScroll: true });
      }
    });
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    if (outer) observer.observe(outer);
    window.addEventListener('resize', place);
    window.addEventListener('pointermove', follow, { passive: true });
    window.addEventListener('pointerdown', interact);
    window.addEventListener('pointerup', follow);
    document.addEventListener('keydown', escape);
    return () => {
      stay();
      if (held.get(slot) === occupied) held.delete(slot);
      host.detail = null;
      last = undefined;
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('pointermove', follow);
      window.removeEventListener('pointerdown', interact);
      window.removeEventListener('pointerup', follow);
      document.removeEventListener('keydown', escape);
    };
  }
</script>

{@render trigger({
  'aria-haspopup': 'dialog', 'aria-controls': id, 'aria-expanded': expanded,
  onpointerenter: clickOnly ? undefined : preview, onpointerleave: clickOnly ? undefined : leave,
  onclick: toggle, 'aria-pressed': pinned,
}, pinned)}
{#if expanded}
  <dialog {id} class={{ alignTop, wide: library, covered }} {@attach position} popover="manual" aria-label={heading} style:--width="{pageWidth}px"
    onpointerenter={event => { last = event; stay(); }} onpointerleave={leave}
    oncancel={event => { event.preventDefault(); back(); }}>
    <div class={['sheet', { leaving }]}>
      <header>
        {#if backLabel}
          <button type="button" class="minor return" disabled={header?.busy} aria-label={'返回' + backLabel} title={'返回' + backLabel} onclick={back}>
            <Icon name="chevronLeft" size={16}/><span class="truncate">{backLabel}</span>
          </button>
        {/if}
        <h2 class="block-title">
          {#if !backLabel}<Icon name={icon} size={17}/>{/if}
          <span class="truncate">{heading}</span>
        </h2>
        {#if !modal && !clickOnly}
          <button type="button" class="minor pin" disabled={header?.busy} aria-pressed={pinned}
            aria-label="固定{title}" title={pinned ? '取消固定' : '固定面板'}
            onclick={event => { stay(); last = event; slot.showDetail(name, !pinned); }}>
            <Icon name="pin" size={15}/><span>{pinned ? '已固定' : '固定'}</span>
          </button>
        {/if}
        <button type="button" class="minor dismiss" disabled={header?.busy} aria-label={'关闭' + heading} title="关闭" onclick={exit}>
          <Icon name="close" size={18}/>
        </button>
      </header>
      {#if scroll}
        <div class="content scroll-y">{@render children(close)}</div>
      {:else}
        {@render children(close)}
      {/if}
    </div>
  </dialog>
{/if}

<style>
  dialog {
    position: fixed; inset: var(--top) auto auto; margin: 0; padding: 0;
    width: min(var(--width), var(--edge) - 12px); right: calc(100vw - var(--edge));
    max-height: var(--space); overflow: visible; border: 0; background: none; box-shadow: none;
    font: var(--fs-sm)/var(--lh-body) var(--font); font-variant-numeric: tabular-nums; color: var(--fg);
    text-align: left; white-space: normal; container-type: inline-size; visibility: visible;
  }
  dialog.covered { visibility: hidden; }
  dialog.covered::backdrop { background: transparent; }
  dialog:popover-open { display: flex; flex-direction: column; }
  dialog:popover-open::backdrop { background: transparent; pointer-events: none; }
  dialog[open] {
    display: flex; flex-direction: column; inset: 0; margin: auto; --space: 94dvh;
    width: var(--width); max-height: min(94dvh, 100dvh - 24px);
  }
  dialog[open].alignTop { margin-block: max(12px, 3dvh) auto; }
  .sheet {
    display: flex; flex-direction: column; overflow: hidden; border-radius: inherit;
    border: 1px solid var(--line); background: var(--surface);
    box-shadow: var(--shadow-2), 0 16px 52px #132f381c;
    transition: opacity var(--dur) var(--ease), transform var(--reveal) var(--settle), box-shadow var(--reveal);
  }
  @starting-style {
    dialog:popover-open .sheet { opacity: 0; transform: translateX(12px); }
  }
  .sheet.leaving {
    pointer-events: none; opacity: 0; transform: translateX(7px);
    transition-duration: 110ms; transition-timing-function: ease-out;
  }
  dialog[open] .sheet.leaving { transform: translateY(-6px); }
  header {
    display: flex; align-items: center; gap: 8px; flex: none;
    padding: 9px 12px 9px 18px; border-bottom: 1px solid var(--line);
  }
  h2 { min-width: 0; margin-right: auto; }
  h2 :global(svg) { flex: none; }
  .return { min-width: 0; max-width: 40%; padding-right: 10px; border-right: 1px solid var(--line); border-radius: 0; }
  .return :global(svg) { flex: none; }
  .pin { justify-content: center; min-width: 76px; color: var(--fg-2); }
  .pin[aria-pressed=true] { color: var(--accent-strong); background: var(--accent-soft); }
  .pin :global(svg) { transition: transform var(--reveal) var(--settle); }
  .pin:hover :global(svg) { transform: translateY(-1px) rotate(-12deg); }
  .pin[aria-pressed=true] :global(svg) { transform: translateY(1px) rotate(-45deg); }
  .dismiss { color: var(--fg-2); height: 30px; width: 30px; justify-content: center; }
  .content { padding: 16px; overflow-anchor: none; }
  dialog:not(.alignTop) .content { scrollbar-gutter: auto; }
  @media (max-width: 740px), (max-height: 480px) {
    dialog[open].wide {
      inset: 0; margin: 0; width: 100%; max-width: none; height: 100dvh; max-height: none;
      border-radius: 0; --space: 100dvh;
    }
    .wide[open] .sheet { flex: 1; border: 0; padding-block: env(safe-area-inset-top) env(safe-area-inset-bottom); }
  }
  @container (max-width: 460px) {
    .return { max-width: 30%; }
    .return ~ .pin { min-width: 30px; }
    .return ~ .pin span { display: none; }
  }
  @container (max-width: 355px) {
    .content { padding: 12px; }
    header { padding-inline: 12px 8px; }
    .return span { display: none; }
  }
</style>
