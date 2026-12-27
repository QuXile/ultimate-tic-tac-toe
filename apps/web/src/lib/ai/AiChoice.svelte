<script lang="ts">
  import { onDestroy } from 'svelte';
  import { strategyFamily, type MatchConfig, type SettingValue } from '@uttt/core';
  import type { ModelSet } from '../../../models/catalog';
  import Icon from '../Icon.svelte';
  import AiLibrary from './AiLibrary.svelte';
  import { initialChoice, choiceSummary, type LibraryKind } from './library';

  let { label, role, choices, active, models, config, value, remote = false,
    reading = false, disabled = false, pending = $bindable(null), remember, onselect }: {
    label: string;
    role: string;
    choices: readonly { id: string; name: string; description?: string }[];
    active: string;
    models: ModelSet;
    config: MatchConfig | null | undefined;
    value: SettingValue | undefined;
    remote?: boolean;
    reading?: boolean;
    disabled?: boolean;
    pending: string | null;
    remember: (id: LibraryKind) => SettingValue | undefined;
    onselect: (id: string, key?: string) => void;
  } = $props();

  let open = $state<LibraryKind | null>(null);
  const selected = $derived(pending ?? active);
  const kind = $derived(selected === 'gnn' || strategyFamily(selected) ? selected : null);
  const index = $derived(choices.findIndex(item => item.id === selected));
  const row = $derived(Math.floor(index / 3));
  const current = $derived(pending ? '' : String(value ?? (kind === 'gnn' ? '' : 'auto')));
  const summary = $derived(kind && choiceSummary(kind, models, current));

  function select(id: string) {
    if (active === id) { pending = null; return; }
    if (pending === id) return;
    if (id === 'gnn' || strategyFamily(id)) {
      const key = config && initialChoice(id, models, remember(id));
      if (!key) { pending = id; return; }
      apply(id, key);
    } else apply(id);
  }

  function apply(id: string, key?: string) {
    open = pending = null;
    onselect(id, key);
  }

  onDestroy(() => { pending = null; });
</script>

{#if !reading}
  <div class={['choice segments', { five: choices.length === 5, two: choices.length === 2 }]} role="group" aria-label={label}
    style:--slot={index % 3} style:--count={Math.min(3, choices.length - row * 3)}
    style:--row={row} style:--rows={Math.ceil(choices.length / 3)}>
    {#each choices as item (item.id)}
      <button {disabled} aria-pressed={item.id === selected} title={item.description} onclick={() => select(item.id)}>
        {item.name}
      </button>
    {/each}
  </div>
{/if}
{#if kind && summary}
  {const topic = $derived(kind === 'gnn' ? '模型库' : '策略库')}
  <button class="current" aria-haspopup="dialog" aria-label={'打开' + topic + '，' + summary.name + '，' + summary.detail}
    onclick={() => open = kind}>
    <span>
      <strong>{config ? summary.name : '请先修正规则'}</strong>
      <small class={{ 'tone-warning': summary.warning }}>{config ? summary.detail : '可以浏览，暂时无法选用'}</small>
    </span>
    <span class="browse">{topic}<Icon name="chevronRight" size={16}/></span>
  </button>
  {#if pending}
    <div class="section-head">
      <span class="section-note" role="status">尚未切换，当前仍为 {choices.find(item => item.id === active)?.name}。</span>
      <button class="minor" onclick={() => pending = null}>取消切换</button>
    </div>
  {:else if summary.issue}
    <p class="tone-error" role="alert">{summary.issue}。</p>
  {/if}
{/if}
{#if reading && kind !== 'gnn'}
  <button class="minor" aria-haspopup="dialog" onclick={() => open = 'gnn'}>浏览模型库<Icon name="chevronRight" size={15}/></button>
{/if}
{#if open}
  <AiLibrary kind={open} {models} {config} {role} {remote} {reading} {disabled} active={open === kind ? current : ''}
    close={() => open = null} choose={key => apply(open!, key)}/>
{/if}

<style>
  .choice { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); grid-auto-rows: 1fr; }
  .five::before { transition-property: transform, width; }
  .choice button { grid-column: span 2; min-height: 40px; line-height: 1.25; }
  .choice.two button, .choice.five button:nth-last-child(-n+2) { grid-column: span 3; }
  .current { display: flex; justify-content: space-between; gap: 12px; width: 100%; padding: 9px 12px; text-align: left; }
  .current span:first-child { min-width: 0; }
  strong, small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  small { margin-top: 3px; color: var(--fg-2); font-weight: 400; }
  .current:hover { border-color: var(--accent); background: var(--accent-soft); }
  .browse { display: flex; align-items: center; flex: none; color: var(--accent-strong); gap: 4px; }
</style>
