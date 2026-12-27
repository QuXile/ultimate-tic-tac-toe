<script module lang="ts">
  // 所有入口共用一个展开区。沿三角形移向面板时，先记住穿过的入口，停下或转向才切换。
  type Passage = { next?: () => boolean };
  let passage: Passage | undefined;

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
  import { onDestroy, untrack, type ComponentProps, type Snippet } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { params, type Detail } from './params.svelte';
  import Icon from './Icon.svelte';

  let { name, title, icon, width = 412, inspect = false, alignTop = false, scroll = true, trigger, children }: {
    name: Detail; title: string; icon: ComponentProps<typeof Icon>['name']; width?: number; inspect?: boolean; alignTop?: boolean; scroll?: boolean;
    trigger: Snippet<[HTMLButtonAttributes, boolean]>; children: Snippet;
  } = $props();

  export const id = $props.id();
  const expanded = $derived(params.detail?.name === name);
  const pinned = $derived(expanded && !!params.detail?.pinned);
  let timer: ReturnType<typeof setTimeout>;
  let last: MouseEvent | undefined;
  let prior: MouseEvent | undefined;
  let crossing: ((event: PointerEvent) => void) | undefined;
  let leaving = $state(false);
  let modal = $state(false);
  let button: HTMLElement;
  let restoring = false;

  // 切换预设可能移除已固定的入口。等本次跳转完成，只清理由原入口占用的状态。
  onDestroy(() => {
    const current = params.detail;
    if (current?.name === name) queueMicrotask(() => {
      if (params.detail === current) params.detail = null;
    });
  });

  function rail(source: HTMLElement) {
    const drawer = source.closest('.drawer');
    return (drawer && getComputedStyle(drawer).position === 'fixed' ? drawer : source.closest('aside')!).getBoundingClientRect();
  }

  function close() {
    if (!expanded) return;
    const restore = document.getElementById(id)?.contains(document.activeElement);
    params.detail = null;
    if (restore) queueMicrotask(() => {
      if (document.activeElement !== document.body) return;
      restoring = true;
      button?.focus({ preventScroll: true });
      restoring = false;
    });
  }

  function stay() {
    clearTimeout(timer);
    if (crossing) passage = crossing = undefined;
    prior = undefined;
    leaving = false;
  }

  function finishInput() {
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && field.closest('dialog[popover]')) field.blur();
  }

  function exit() {
    finishInput();
    stay();
    if (prefersReducedMotion.current) return close();
    leaving = true;
    timer = setTimeout(close, 115);
  }

  export function toggle(event: MouseEvent) {
    stay();
    button = event.currentTarget as HTMLElement;
    last = event;
    params.showDetail(name, !pinned);
  }

  export function preview(event: PointerEvent | FocusEvent, onShow?: () => void) {
    const source = event.currentTarget as HTMLButtonElement;
    const mouse = event instanceof PointerEvent;
    if (restoring || (mouse ? event.pointerType !== 'mouse' || event.buttons : !source.matches(':focus-visible'))) return;
    if (source.disabled || !('showPopover' in source) || rail(source).left < 356) return;
    function show() {
      if (params.detail?.pinned) {
        if (expanded) onShow?.();
        return;
      }
      stay();
      button = source;
      last = mouse ? event : undefined;
      if (!expanded) {
        finishInput();
        params.showDetail(name, false);
      }
      onShow?.();
    }
    if (mouse && passage && (!expanded || source !== button)) {
      passage.next = () => {
        if (!source.isConnected || !source.matches(':hover')) return false;
        show();
        return true;
      };
    } else show();
  }

  const choosing = (panel: HTMLElement) => panel.querySelector(':is(dialog[open], select:open)');

  export function leave(event: PointerEvent) {
    if (!expanded || pinned || leaving || event.pointerType !== 'mouse' || !button) return;
    const panel = document.getElementById(id);
    const returning = event.currentTarget === panel;
    if (!returning && event.currentTarget !== button) return;
    if (event.buttons || panel && choosing(panel)) return;
    if (!last || !panel) return exit();
    const box = (returning ? button : panel).getBoundingClientRect();
    const start = prior && event.timeStamp - prior.timeStamp < 100 ? prior : last;
    const inside = toward(start, box);
    if (!inside(event)) return exit();
    const trip: Passage = {};
    passage = trip;
    const finish = () => {
      stay();
      if (!trip.next?.()) exit();
    };
    crossing = move => {
      if (!inside(move)) return finish();
      clearTimeout(timer);
      timer = setTimeout(finish, 180);
    };
    timer = setTimeout(finish, 180);
  }

  function position(panel: HTMLDialogElement) {
    const source = panel.parentElement!;
    const drawer = source.closest('.drawer');
    const triggers = source.querySelectorAll<HTMLElement>('[aria-controls="' + id + '"]');
    if (!button?.isConnected || !button.matches(':hover'))
      button = [...triggers].find(node => node.matches(':focus-visible, :hover')) ?? triggers[0]!;
    function place() {
      const box = rail(source);
      modal = box.left < 356 || !panel.showPopover;
      if (modal) {
        if (!pinned) return close();
        if (!panel.open) {
          panel.style.removeProperty('--space');
          panel.hidePopover?.();
          panel.showModal();
        }
      } else {
        if (panel.open) panel.close();
        const top = Math.max(box.top, 8);
        const bottom = Math.min(box.bottom, window.innerHeight - 8);
        panel.style.setProperty('--edge', box.left - 12 + 'px');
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
      if (event.pointerType !== 'mouse' || pinned || leaving || event.buttons) return;
      if (crossing) return crossing(event);
      const target = event.target as Node;
      if (!panel.contains(target) && !button.contains(target) && !choosing(panel)) return exit();
      if (!prior || event.timeStamp - prior.timeStamp > 60) prior = last;
      last = event;
    }
    function interact(event: PointerEvent) {
      const target = event.target as Node;
      if (panel.open) {
        if (target !== panel) return;
        const r = panel.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) exit();
      } else if (panel.contains(target) || target instanceof Element && target.closest('[aria-controls="' + id + '"]')) {
        stay();
      } else if (!drawer?.contains(target)) exit();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || panel.open || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      exit();
    }
    untrack(() => {
      place();
      if (pinned) {
        if (drawer && !modal) button.scrollIntoView({ block: 'nearest' });
        panel.querySelector<HTMLElement>('.dismiss')!.focus({ preventScroll: true });
      }
    });
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener('resize', place);
    window.addEventListener('pointermove', follow, { passive: true });
    window.addEventListener('pointerdown', interact);
    window.addEventListener('pointerup', follow);
    document.addEventListener('keydown', escape);
    return () => {
      stay();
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
  onpointerenter: preview, onpointerleave: leave,
  ...inspect ? { onfocusin: preview, onfocusout: () => { if (!pinned) exit(); } } : { onclick: toggle, 'aria-pressed': pinned },
}, pinned)}
{#if expanded}
  <dialog {id} class={{ alignTop }} {@attach position} popover="manual" aria-label={title} style:--width="{width}px"
    onpointerenter={event => { last = event; stay(); }} onpointerleave={leave}
    oncancel={event => { event.preventDefault(); exit(); }}>
    <div class={['sheet', { leaving }]}>
      <header>
        <h2 class="block-title"><Icon name={icon} size={17}/>{title}</h2>
        {#if !modal}
          <button class="minor pin" aria-pressed={pinned} aria-label="固定{title}" title={pinned ? '取消固定' : '固定面板'}
            onclick={event => { stay(); last = event; params.showDetail(name, !pinned); }}>
            <Icon name="pin" size={15}/>{pinned ? '已固定' : '固定'}
          </button>
        {/if}
        <button class="minor dismiss" aria-label="关闭{title}" title="关闭" onclick={exit}>
          <Icon name="close" size={18}/>
        </button>
      </header>
      {#if scroll}
        <div class="content scroll-y">{@render children()}</div>
      {:else}
        {@render children()}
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
    text-align: left; white-space: normal; container-type: inline-size;
  }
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
  h2 { margin-right: auto; }
  .pin { justify-content: center; min-width: 76px; color: var(--fg-2); }
  .pin[aria-pressed=true] { color: var(--accent-strong); background: var(--accent-soft); }
  .pin :global(svg) { transition: transform var(--reveal) var(--settle); }
  .pin:hover :global(svg) { transform: translateY(-1px) rotate(-12deg); }
  .pin[aria-pressed=true] :global(svg) { transform: translateY(1px) rotate(-45deg); }
  .dismiss { color: var(--fg-2); height: 30px; width: 30px; justify-content: center; }
  .content { padding: 16px; overflow-anchor: none; }
  dialog:not(.alignTop) .content { scrollbar-gutter: auto; }
  @container (max-width: 355px) { .content { padding: 12px; } header { padding-inline: 12px 8px; } }
</style>
