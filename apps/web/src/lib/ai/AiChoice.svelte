<script lang="ts">
  import { onDestroy } from 'svelte';
  import { resourcesFor, type AiPurpose, type MatchConfig, type Resource, type Settings, type SettingValue } from '@uttt/core';
  import type { ModelSet } from '../../../models/catalog';
  import Icon from '../Icon.svelte';
  import PanelError from '../PanelError.svelte';
  import SidePage from '../SidePage.svelte';
  import { reveal } from '../motion';
  import { initialChoice, choiceSummary, recommended, type LibraryKind } from './library';

  let { label, role, purpose = 'seat', choices, active, models, config, remote = false,
    reading = false, disabled = false, pending = $bindable(null), read, onselect }: {
    label: string;
    role: string;
    purpose?: AiPurpose;
    choices: readonly { id: string; name: string; description?: string }[];
    active: string;
    models: ModelSet;
    config: MatchConfig | null | undefined;
    remote?: boolean;
    reading?: boolean;
    disabled?: boolean;
    pending: string | null;
    read: (id: string, field: Resource) => SettingValue | undefined;
    onselect: (id: string, keys: Settings) => void;
  } = $props();

  const titles = { gnn: '模型', mcts: '模拟策略', minimax: '评估策略' };
  const mixedTitles = { mcts: 'MCTS 策略', minimax: 'Minimax 策略' };
  const libraries = { gnn: '神经网络模型库', mcts: mixedTitles.mcts + '库', minimax: mixedTitles.minimax + '库' };
  const kinds = ['mcts', 'minimax', 'gnn'] as const;
  let draft = $state.raw<Settings>({});
  const selected = $derived(pending ?? active);
  const fields = $derived(resourcesFor(selected));
  const index = $derived(choices.findIndex(item => item.id === selected));
  const row = $derived(Math.floor(index / 3));

  function value(field: Resource) {
    return String(pending ? draft[field.key] || '' : read(selected, field) || 'auto');
  }

  function select(id: string) {
    if (active === id) { pending = null; return; }
    if (pending === id) return;
    apply(id, Object.fromEntries(resourcesFor(id).map(f =>
      [f.key, config && initialChoice(f.kind, models, read(id, f), purpose) || ''])));
  }

  function choose(kind: LibraryKind, key: string) {
    apply(selected, Object.fromEntries(fields.map(f => [f.key, f.kind === kind ? key : value(f)])));
  }

  // 混合决策的两个选择一起提交，避免中途把未配置完的 AI 放上座位。
  function apply(id: string, keys: Settings) {
    if (resourcesFor(id).some(f => !keys[f.key] || choiceSummary(f.kind, models, String(keys[f.key]), purpose).issue)) {
      draft = keys;
      pending = id;
      return;
    }
    pending = null;
    onselect(id, keys);
  }

  onDestroy(() => { pending = null; });
</script>

{#snippet library(kind: LibraryKind, id?: string)}
  {const title = $derived(libraries[kind])}
  {const topic = $derived(kind === 'gnn' ? '模型库' : '策略库')}
  {const summary = $derived(id === undefined ? undefined : choiceSummary(kind, models, id, purpose))}
  <SidePage {title} icon={kind === 'gnn' ? 'board' : 'branch'} width={kind === 'gnn' ? 760 : 680} library>
    {#snippet trigger(props)}
      {#if summary}
        <button class="current" {...props} aria-label={'打开' + title + '，' + (config ? summary.name + '，' + summary.detail : '规则有误，仅可浏览')}>
          <span class="value">
            {#key id}<strong in:reveal>{config ? summary.name : '请先修正规则'}</strong>{/key}
            {#if !summary.issue || !config}
              <small class={{ 'tone-warning': summary.warning }}>{config ? summary.detail : '仅可浏览'}</small>
            {/if}
          </span>
          <span class="browse">{topic}<Icon name="chevronLeft" size={16}/></span>
        </button>
      {:else}
        <button class="minor" {...props}>{kind === 'gnn' ? '模型库' : title}<Icon name="chevronLeft" size={14}/></button>
      {/if}
    {/snippet}
    {#snippet children(close)}
      {#await import('./AiLibrary.svelte') then { default: AiLibrary }}
        <AiLibrary {title} {kind} {purpose} {models} {config} {role} {remote} {reading} {disabled}
          active={id ?? ''} pending={!!pending} {close} choose={key => { choose(kind, key); close(); }}/>
      {:catch error}
        <PanelError name={title} {error}/>
      {/await}
    {/snippet}
  </SidePage>
  {#if config && summary?.issue}<p class="tone-error" role="alert">{summary.issue}。</p>{/if}
{/snippet}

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
{#each fields as field (field.kind)}
  {const kind = $derived(field.kind)}
  {const topic = $derived(kind === 'gnn' ? '模型库' : '策略库')}
  {const id = $derived(value(field))}
  {const auto = $derived(id === 'auto')}
  {const match = $derived(recommended(kind, models, purpose))}
  <section class="resource" in:reveal>
    <div class="section-head">
      <strong>{fields.length > 1 && kind !== 'gnn' ? mixedTitles[kind] : titles[kind]}</strong>
      {#if reading}
        <small>{auto ? '自动匹配' : '手动指定'}</small>
      {:else}
        <div class="segments modes" role="group" aria-label={libraries[kind] + '选择方式'} style:--slot={auto ? 0 : 1}>
          <button aria-pressed={auto} disabled={disabled || !config || !match}
            title={match ? '按规则自动选择，当前为' + match.name : '暂无可自动匹配的选项'}
            onclick={() => { if (!auto) choose(kind, 'auto'); }}>自动匹配</button>
          <button aria-pressed={!auto} disabled={disabled || !config}
            title={auto && match ? '固定使用' + match.name : '点击下方' + topic + '选择'}
            onclick={() => { if (auto) choose(kind, match?.id ?? ''); }}>手动指定</button>
        </div>
      {/if}
    </div>
    {@render library(kind, id)}
  </section>
{/each}
{#if pending}
  <div class="section-head">
    <span class="section-note" role="status">{pending === active && fields.length === 2 ? '选好两路策略后生效'
      : '尚未切换，仍用' + choices.find(item => item.id === active)?.name}</span>
    <button class="minor" onclick={() => pending = null}>取消切换</button>
  </div>
{/if}
{#if reading}
  <div class="browse-all">
    {#each kinds.filter(k => !fields.some(f => f.kind === k)) as k (k)}
      {@render library(k)}
    {/each}
  </div>
{/if}

<style>
  .choice { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); grid-auto-rows: 1fr; }
  .five::before { transition-property: transform, width; }
  .choice button { grid-column: span 2; min-height: 36px; line-height: 1.25; }
  .choice.two button, .choice.five button:nth-last-child(-n+2) { grid-column: span 3; }
  .resource { display: grid; gap: 5px; min-width: 0; }
  .resource .section-head { justify-content: space-between; gap: 6px; font-size: var(--fs-sm); }
  .modes { flex: 0 0 auto; }
  .modes button { min-height: 26px; padding-inline: 8px; font-size: var(--fs-xs); }
  .browse-all { display: flex; flex-wrap: wrap; gap: 10px; }
  .current { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 38px; padding: 7px 10px; text-align: left; }
  .value { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; min-width: 0; }
  .value strong { font-size: var(--fs-sm); overflow-wrap: anywhere; }
  small { font-size: var(--fs-xs); color: var(--fg-2); font-weight: 400; }
  .current:is(:hover, :focus-visible, [aria-expanded=true]) { border-color: var(--accent); background: var(--accent-soft); }
  .browse { display: flex; align-items: center; flex: none; color: var(--accent-strong); gap: 4px; font-size: var(--fs-sm); }
  .browse :global(svg) { transition: translate var(--dur) var(--settle); }
  .current:is(:focus-visible, [aria-expanded=true]) .browse :global(svg) { translate: -3px 0; }
  @media (hover: hover) {
    .current:hover .browse :global(svg) { translate: -3px 0; }
  }
  @container (max-width: 335px) {
    .modes button { padding-inline: 5px; }
    .choice button { font-size: 13px; padding-inline: 2px; }
  }
  @media (pointer: coarse) {
    .modes button { min-height: 34px; }
    .choice button { min-height: 40px; }
  }
</style>
