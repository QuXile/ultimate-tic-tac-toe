<script lang="ts">
  import { game } from './game.svelte';
  import { params } from './params.svelte';
  import { ratings } from './ai/ratings.svelte';
  import AnalysisSignal from './ai/AnalysisSignal.svelte';
  import Icon from './Icon.svelte';
  let { compact = false } = $props();
  // 棋手与评估编辑页都属于设置。入口只决定返回位置。
  const active = $derived(params.aiEditor === null ? params.panel : 'settings');
  const tabs = [
    { id: 'none', label: '对局', icon: 'board' },
    { id: 'analysis', label: '分析', icon: 'rating' },
    { id: 'rules', label: '规则', icon: 'rules' },
    { id: 'saves', label: '存档', icon: 'save' },
    { id: 'settings', label: '设置', icon: 'adjust' },
  ] as const;
  const visible = $derived(tabs.filter(tab => !(tab.id === 'saves' && game.room.guest)));
  const index = $derived(visible.findIndex(tab => tab.id === active));
</script>

<nav class={{ compact }} aria-label="对局控制" style:--count={visible.length} style:--index={index}>
  {#each visible as tab (tab.id)}
    <button class={{ active: active === tab.id }} aria-current={active === tab.id ? 'page' : undefined}
      aria-label={tab.label} title={tab.id === 'analysis' && ratings.activity.text ? '分析 · ' + ratings.activity.text : compact ? tab.label : undefined}
      onclick={() => params.openPanel(tab.id)}>
      <Icon name={tab.icon} size={compact ? 18 : 17}/><span>{tab.label}</span>
      {#if tab.id === 'analysis'}<i><AnalysisSignal state={ratings.activity.state}/></i>{/if}
    </button>
  {/each}
</nav>

<style>
  nav { display: flex; position: relative; padding-inline: 6px; border-bottom: 1px solid var(--line); }
  button {
    position: relative; flex: 1; display: flex; align-items: center; justify-content: center;
    gap: 7px; padding: 0; height: 50px; color: var(--fg-2); background: transparent;
    font-weight: 600; border: 0; border-radius: 0;
  }
  button span { white-space: nowrap; }
  i { position: absolute; top: 8px; right: 6%; display: flex; }
  button.active, button:hover:not(:disabled) { color: var(--accent-strong); }
  nav:not(.compact) button:hover { background: transparent; }
  nav::after {
    content: ''; position: absolute; left: 6px; bottom: -1px; width: calc((100% - 12px) / var(--count));
    height: 3px; background: var(--accent); pointer-events: none; clip-path: inset(0 17% round 2px 2px 0 0);
    transform: translateX(calc(var(--index) * 100%)); transition: transform var(--reveal) var(--settle);
  }
  nav:not(.compact) button::before {
    content: ''; position: absolute; inset: 6px; pointer-events: none;
    background: var(--accent-soft); border-radius: var(--r-sm); z-index: -1; opacity: 0; transition: opacity var(--dur);
  }
  nav:not(.compact) button { isolation: isolate; }
  @media (hover: hover) {
    nav:not(.compact) button:not(.active):hover::before { opacity: .8; }
  }
  button:focus-visible { outline-offset: -3px; }
  .compact { flex: none; padding: 0; border: 0; }
  .compact::after { display: none; }
  .compact button { width: 36px; height: 38px; border-radius: var(--r-sm); }
  .compact button span { display: none; }
  .compact i { top: 4px; right: 0; }
  .compact .active { background: var(--accent-soft); }
  @media (max-height: 740px) { button { height: 42px; } }
  @media (max-width: 540px) {
    .compact { position: absolute; inset: auto 0 0; padding: 0 6px; border-top: 1px solid var(--line); }
    .compact button { width: auto; height: 39px; gap: 5px; font-size: 13px; border-radius: 0; }
    .compact .active { background: transparent; }
    .compact::after { display: block; bottom: 0; }
    .compact button span { display: inline; }
    .compact i { right: 3%; }
  }
  @media (max-width: 340px) { .compact button { gap: 3px; } }
  @media (min-width: 741px) and (max-width: 880px) { button { gap: 4px; font-size: 13px; } }
  @media (min-width: 741px) and (min-height: 561px) and (max-height: 650px) {
    button { height: 38px; }
  }
</style>
