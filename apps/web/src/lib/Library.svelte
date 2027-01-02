<script lang="ts">
  import { getContext, onMount, tick, type Snippet } from 'svelte';
  import { sideHost, type SideHost } from './sidePage';

  let { title, subtitle, selected, close, compact = false, busy = false, confirming = false,
    backLabel, tools, filters, list, children, footer }: {
    title: string; subtitle: string; selected?: string; compact?: boolean; close: () => void; busy?: boolean;
    backLabel?: string; confirming?: boolean; tools?: Snippet; filters?: Snippet;
    list: Snippet<[() => void]>; children: Snippet; footer: Snippet;
  } = $props();

  const host = getContext<SideHost>(sideHost);
  let article: HTMLElement;
  let nav: HTMLElement;
  let actions: HTMLElement;
  let width = $state(760);
  let inspecting = $state(false);
  const narrow = $derived(width < 440);
  const detail = $derived(narrow && (!!backLabel || (selected ? inspecting : !filters)));
  const listOnly = $derived(narrow && !detail && !compact);
  const active = () => nav.querySelector<HTMLElement>('.entry[aria-pressed=true]');

  export function inspect() {
    inspecting = true;
  }

  function back() {
    if (confirming || backLabel) return close();
    inspecting = false;
  }

  onMount(() => host.register({
    get title() { return title; },
    get compact() { return compact; },
    get busy() { return busy; },
    get confirming() { return confirming; },
    get editing() { return compact || !!backLabel; },
    get backLabel() { return backLabel || (detail && selected ? '列表' : undefined); },
    back,
  }));

  $effect(() => {
    if (!selected && filters) inspecting = false;
    article.scrollTop = 0;
    if (!selected || compact || detail) return;
    active()?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  // 翻页或替换确认按钮后，焦点跟随当前操作，保留右侧设置中正在编辑的输入。
  let previous: string | undefined;
  $effect(() => {
    const view = confirming ? 'confirm' : compact ? 'edit' : backLabel ? 'import'
      : listOnly ? 'list' : detail ? 'detail' : 'columns';
    const from = previous;
    previous = view;
    if (!from || from === view || view === 'edit') return;
    void tick().then(() => {
      if (!nav?.isConnected || view !== previous) return;
      const focused = document.activeElement;
      if (focused !== document.body && !nav.closest('dialog')?.contains(focused)) return;
      const target = view === 'confirm' ? actions.querySelector('button:enabled')
        : view === 'import' || view === 'detail' ? article : active() ?? nav.querySelector('button:enabled');
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    });
  });

  // 键盘可在列表中逐项对照。窄屏先移动焦点，回车再进入详情。
  function navigate(node: HTMLElement) {
    function keydown(event: KeyboardEvent) {
      if (!(event.target instanceof HTMLElement) || !event.target.matches('.entry') ||
          !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const rows = [...node.querySelectorAll<HTMLButtonElement>('.entry:enabled')];
      const i = rows.findIndex(row => row === event.target);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
        : i + (event.key === 'ArrowUp' ? -1 : 1);
      event.preventDefault();
      rows[next]?.focus();
      if (!narrow) rows[next]?.click();
    }
    node.addEventListener('keydown', keydown);
    return () => node.removeEventListener('keydown', keydown);
  }
</script>

<div class={['library', { compact, narrow, detail, listOnly }]} bind:clientWidth={width}>
  <div class="tools">
    <p>{subtitle}</p>
    <div hidden={compact || (detail && !!filters)}>{@render tools?.()}</div>
  </div>
  <div class="filters" hidden={compact || detail}>{@render filters?.()}</div>
  <div class="columns">
    <nav bind:this={nav} hidden={compact || detail} aria-label={title + '列表'} {@attach navigate}>
      {@render list(inspect)}
    </nav>
    <article hidden={listOnly} aria-live="polite" tabindex="-1" bind:this={article}>
      {@render children()}
    </article>
  </div>
  <footer bind:this={actions} hidden={listOnly}>{@render footer()}</footer>
</div>

<style>
  .library {
    display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto;
    min-height: 0; height: min(708px, var(--space) - 54px); width: 100%; container-type: inline-size;
    animation: appear var(--dur) var(--ease);
  }
  .library.compact { height: auto; max-height: calc(var(--space) - 54px); }
  [hidden] { display: none; }
  .tools, footer:not([hidden]), nav :global(.entry span), .library :global(button) {
    display: flex; align-items: center; gap: 8px;
  }
  .tools, footer { justify-content: space-between; padding: 11px 18px; }
  .tools {
    min-width: 0; border-bottom: 1px solid var(--line); font-size: var(--fs-sm); color: var(--fg-2);
  }
  .tools p { margin: 0; line-height: 1.55; overflow-wrap: anywhere; }
  .tools:has(+ .filters:not([hidden]):not(:empty)) { border: 0; }
  .tools > div { flex: none; }
  .filters { grid-row: 2; }
  footer { grid-row: 4; flex-wrap: wrap; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
  footer > :global(span) { flex: 1 1 106px; overflow-wrap: anywhere; }
  footer :global(button) { white-space: nowrap; }
  .library :global(button) { justify-content: center; }
  .columns { grid-row: 3; display: grid; min-height: 0; grid-template-columns: min(216px, 33%) minmax(0, 1fr); }
  .compact .columns, .narrow .columns { grid-template-columns: minmax(0, 1fr); }
  nav, article { overflow: auto; min-width: 0; overscroll-behavior: contain; scrollbar-gutter: stable; }
  nav { padding: 10px 4px 10px 10px; scroll-padding: 10px; background: var(--surface-2); border-right: 1px solid var(--line); }
  nav :global(section) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  nav :global(section + section) { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 10px; }
  nav :global(h3) { display: flex; align-items: center; gap: 6px; margin: 2px 9px 5px; font-size: var(--fs-sm); font-weight: 600; color: var(--fg-2); }
  nav :global(h3 span) { color: var(--fg-3); font-weight: 400; }
  nav :global(.entry) {
    display: block; min-width: 0; padding: 9px; text-align: left; border: 0;
    background: transparent; font-size: var(--fs-sm); color: var(--fg);
  }
  nav :global(.entry[aria-pressed=false]:hover:enabled) { background: var(--surface); }
  nav :global(.entry strong) { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 600; }
  nav :global(.entry span) { justify-content: space-between; color: var(--fg-2); font-size: var(--fs-xs); margin-top: 5px; }
  nav :global(.entry[aria-pressed=true]) {
    background: var(--accent-soft); box-shadow: inset 3px 0 var(--accent); color: var(--accent-strong);
  }
  nav :global(.unavailable strong) { color: var(--fg-3); }
  article { padding: 16px 18px; container-type: inline-size; outline: 0; }
  article :global(.detail) { animation: panel-in var(--dur) var(--settle); }
  article :global(h3) { margin: 0; font-size: 17px; overflow-wrap: anywhere; }
  article :global(p) { color: var(--fg-2); margin: 8px 0 0; font-size: var(--fs-sm); line-height: 1.65; overflow-wrap: anywhere; }
  article :global(dl) { display: grid; grid-template-columns: fit-content(40%) minmax(0, 1fr); gap: 8px 16px; margin: 12px 0 0; font-size: var(--fs-sm); line-height: 1.6; }
  article :global(dt) { color: var(--fg-3); }
  article :global(dd) { margin: 0; overflow-wrap: anywhere; }
  .narrow nav { border-right: 0; }
  .narrow nav, .narrow article { animation: appear var(--dur) var(--ease); }
  @container (max-width: 619px) {
    .columns { grid-template-columns: min(170px, 36%) minmax(0, 1fr); }
    .tools, footer, article { padding: 10px 12px; }
    .tools, footer, nav :global(.entry) { font-size: var(--fs-xs); }
    nav { padding: 7px; scrollbar-gutter: auto; }
    nav :global(.entry) { padding: 8px; }
    nav :global(.entry span) { gap: 4px; }
    footer :global(button) { padding-inline: 8px; }
  }
  @container (max-width: 360px) {
    article :global(dl) { gap: 7px 10px; font-size: var(--fs-xs); }
    footer > :global(span:not(:empty)) { flex-basis: 100%; }
  }
  @media (max-width: 740px), (max-height: 480px) {
    .library { flex: 1; height: auto; }
    .library.compact { max-height: none; }
  }
</style>
