<script lang="ts">
  import { untrack, type ComponentProps, type Snippet } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { params, type Detail } from './params.svelte';
  import Icon from './Icon.svelte';

  let { name, title, icon, width = 412, inspect = false, trigger, children }: {
    name: Detail; title: string; icon: ComponentProps<typeof Icon>['name']; width?: number; inspect?: boolean;
    trigger: Snippet<[HTMLButtonAttributes, boolean]>; children: Snippet;
  } = $props();

  const id = $props.id();
  const expanded = $derived(params.detail?.name === name);
  const pinned = $derived(expanded && !!params.detail?.pinned);
  let timer: ReturnType<typeof setTimeout>;
  let crossing: ((event: PointerEvent) => void) | undefined;
  let leaving = $state(false);
  let modal = $state(false);
  let button: HTMLElement;
  let restoring = false;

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
      button.focus({ preventScroll: true });
      restoring = false;
    });
  }

  function stay() {
    clearTimeout(timer);
    if (crossing) window.removeEventListener('pointermove', crossing);
    crossing = undefined;
    leaving = false;
  }

  function preview(event: PointerEvent | FocusEvent) {
    const source = event.currentTarget as HTMLButtonElement;
    if (restoring || (event instanceof PointerEvent ? event.pointerType !== 'mouse' || event.buttons : !source.matches(':focus-visible'))) return;
    stay();
    if (params.detail?.pinned || expanded || source.disabled) return;
    if ('showPopover' in source && rail(source).left >= 356) params.showDetail(name, false);
  }

  function dismiss() {
    stay();
    if (!expanded || pinned) return;
    if (prefersReducedMotion.current) return close();
    leaving = true;
    timer = setTimeout(() => pinned ? stay() : close(), 120);
  }

  function leave(event: PointerEvent) {
    if (!expanded || pinned || leaving || event.pointerType !== 'mouse' || !button) return;
    const entry = button.getBoundingClientRect();
    const popup = document.getElementById(id)!.getBoundingClientRect();
    const top = Math.min(entry.top, popup.top), bottom = Math.max(entry.bottom, popup.bottom);
    crossing = ({ clientX: x, clientY: y }) => {
      if (x < popup.right - 1 || x > entry.left + 1 || y < top || y > bottom) return dismiss();
      clearTimeout(timer);
      timer = setTimeout(dismiss, 80);
    };
    window.addEventListener('pointermove', crossing);
    crossing(event);
  }

  function position(panel: HTMLDialogElement) {
    const source = panel.parentElement!;
    const drawer = source.closest('.drawer');
    const triggers = source.querySelectorAll<HTMLElement>('[aria-controls="' + id + '"]');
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
        const preferred = button.getBoundingClientRect().top - 6;
        panel.style.setProperty('--top', Math.max(top, Math.min(bottom - panel.offsetHeight, preferred)) + 'px');
      }
    }
    function interact(event: PointerEvent) {
      const target = event.target as Node;
      if (panel.open) {
        if (target !== panel) return;
        const r = panel.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close();
      } else if (panel.contains(target)) {
        stay();
        if (!pinned && !panel.querySelector('header')!.contains(target)) params.showDetail(name);
      } else if (!button.contains(target) && !drawer?.contains(target)) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || panel.open || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      close();
    }
    untrack(() => {
      place();
      if (pinned) panel.querySelector<HTMLElement>('.dismiss')!.focus({ preventScroll: true });
    });
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener('resize', place);
    window.addEventListener('pointerdown', interact);
    document.addEventListener('keydown', escape);
    return () => {
      stay();
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('pointerdown', interact);
      document.removeEventListener('keydown', escape);
    };
  }
</script>

{@render trigger({
  'aria-haspopup': 'dialog', 'aria-controls': id, 'aria-expanded': expanded,
  onpointerenter: preview, onpointerleave: leave,
  ...inspect ? { onfocusin: preview, onfocusout: dismiss } : { onclick: () => pinned ? close() : params.showDetail(name) },
}, pinned)}
{#if expanded}
  <dialog {id} {@attach position} popover="manual" aria-label={title} style:--width="{width}px"
    onpointerenter={stay} onpointerleave={leave}
    oncancel={event => { event.preventDefault(); close(); }}>
    <div class={['sheet', { leaving }]}>
      <header>
        <h2 class="block-title"><Icon name={icon} size={17}/>{title}</h2>
        {#if !modal}
          <button class="minor pin" aria-pressed={pinned} aria-label="固定{title}" title={pinned ? '取消固定' : '固定面板'}
            onclick={() => params.showDetail(name, !pinned)}>
            <Icon name="pin" size={15}/>{pinned ? '已固定' : '固定'}
          </button>
        {/if}
        <button class="minor dismiss" aria-label="关闭{title}" title="关闭" onclick={close}>
          <Icon name="close" size={18}/>
        </button>
      </header>
      <div class="content scroll-y">{@render children()}</div>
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
  .sheet {
    display: flex; flex-direction: column; overflow: hidden; border-radius: inherit;
    border: 1px solid var(--line); background: var(--surface);
    box-shadow: var(--shadow-2), 0 16px 52px #132f381c;
    transition: opacity var(--dur) var(--settle), transform var(--dur) var(--settle);
  }
  @starting-style {
    dialog:popover-open .sheet { opacity: 0; transform: translateX(7px); }
  }
  .sheet.leaving {
    pointer-events: none; opacity: 0; transform: translateX(7px);
    transition-duration: 110ms; transition-timing-function: ease-out;
  }
  header {
    display: flex; align-items: center; gap: 8px; flex: none;
    padding: 9px 12px 9px 18px; border-bottom: 1px solid var(--line);
  }
  h2 { margin-right: auto; }
  .pin { justify-content: center; min-width: 76px; color: var(--fg-2); }
  .pin[aria-pressed=true] { color: var(--accent-strong); background: var(--accent-soft); }
  .dismiss { color: var(--fg-2); height: 30px; width: 30px; justify-content: center; }
  .content { padding: 16px; scrollbar-gutter: auto; overflow-anchor: none; }
  @container (max-width: 355px) { .content { padding: 12px; } header { padding-inline: 12px 8px; } }
</style>
