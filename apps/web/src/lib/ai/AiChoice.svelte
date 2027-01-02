<script lang="ts">
  import { onDestroy } from 'svelte';
  import { resolveModel, type AiPurpose, type MatchConfig, type SettingValue } from '@uttt/core';
  import type { ModelSet } from '../../../models/catalog';
  import { sentence } from '../uiText';
  import Icon from '../Icon.svelte';
  import PanelError from '../PanelError.svelte';
  import SidePage from '../SidePage.svelte';
  import { reveal } from '../motion';
  import { initialChoice, choiceIssue, choiceSummary } from './library';

  let { label, role, purpose = 'seat', choices, active, models, config, remote = false, lastAi,
    reading = false, disabled = false, policyBlocked = false, pending = $bindable(null), readModel, onselect }: {
    label: string;
    role: string;
    purpose?: AiPurpose;
    choices: readonly { id: string; name: string; description?: string }[];
    active: string;
    lastAi?: () => string;
    models: ModelSet;
    config: MatchConfig;
    remote?: boolean;
    reading?: boolean;
    disabled?: boolean;
    policyBlocked?: boolean;
    pending: string | null;
    readModel: () => SettingValue | undefined;
    onselect: (id: string, value?: string) => void;
  } = $props();

  const title = '神经网络模型库';
  const match = $derived(resolveModel(models, 'auto', purpose));
  const selected = $derived(pending ?? active);
  const index = $derived(choices.findIndex(item => item.id === selected));
  const key = $derived(pending || active !== 'gnn' ? '' : String(readModel() ?? 'auto'));
  const summary = $derived(selected === 'gnn' ? choiceSummary(models, key, purpose) : null);
  const guidedOnly = $derived(!pending && policyBlocked && summary && !summary.issue);
  const blocked = $derived(choiceIssue(selected, models, remote) || summary?.issue ||
    (guidedOnly && '纯价值模型仅支持引导搜索'));
  const auto = $derived(key === 'auto');

  function select(id: string) {
    if (reading || disabled) return;
    if (active === id) { pending = null; return; }
    if (choiceIssue(id, models, remote)) {
      pending = id;
      return;
    }
    if (id === 'gnn') return model(initialChoice(models, readModel(), purpose));
    pending = null;
    onselect(id);
  }

  function model(key: string) {
    if (reading || disabled) return;
    if (!key || choiceSummary(models, key, purpose).issue) {
      pending = 'gnn';
      return;
    }
    pending = null;
    onselect('gnn', key);
  }

  $effect.pre(() => { if (reading || pending === active) pending = null; });
  onDestroy(() => { pending = null; });
</script>

{#if !reading}
  {#if lastAi}
    <div class="segments" role="group" aria-label={role + '由谁落子'} style:--slot={selected === 'human' ? 0 : 1}>
      <button {disabled} aria-pressed={selected === 'human'} onclick={() => select('human')}>人类</button>
      <button {disabled} aria-pressed={selected !== 'human'} onclick={() => { if (selected === 'human' && lastAi) select(lastAi()); }}>AI</button>
    </div>
  {/if}
  {#if selected !== 'human'}
    <div class={['choice segments', { four: choices.length === 4 }]} role="group" aria-label={label}
      style:--index={index} style:--column={index % 2} style:--row-index={Math.floor(index / 2)} in:reveal>
      {#each choices as item (item.id)}
        {const reason = $derived(choiceIssue(item.id, models, remote))}
        <button {disabled} class={{ limited: !!reason }} aria-pressed={item.id === selected}
          title={reason ?? item.description} onclick={() => select(item.id)}>
          {item.name}
        </button>
      {/each}
    </div>
  {/if}
{/if}
{#if blocked}
  <div class="reason tone-warning" role="status">
    <span>{selected === 'minimax' ? 'Minimax 仅支持内置玩法，可自定义首步。' : sentence(blocked)}</span>
    {#if !reading && !pending}
      {#if guidedOnly}
        <button {disabled} onclick={() => model(key)}>改用引导搜索</button>
      {:else if summary && match && !auto}
        <button {disabled} onclick={() => model('auto')}>改用自动匹配</button>
      {:else}
        <button {disabled} onclick={() => select('mcts')}>改用 MCTS</button>
      {/if}
    {/if}
  </div>
{/if}
{#if summary}
  <section class="resource" in:reveal>
    {#if !blocked}
      <div class="section-head">
        <strong>模型</strong>
        {#if reading}
          <small>{auto ? '自动匹配' : '手动指定'}</small>
        {:else}
          <div class="segments modes" role="group" aria-label="模型选择方式" style:--slot={auto ? 0 : 1}>
            <button aria-pressed={auto} disabled={disabled || !match}
              title={match ? '自动选用' + match.name : '暂无已验证模型'}
              onclick={() => { if (!auto) model('auto'); }}>自动匹配</button>
            <button aria-pressed={!auto} {disabled}
              title={auto && match ? '固定使用' + match.name : '在模型库选择'}
              onclick={() => { if (auto) model(match?.id ?? ''); }}>手动指定</button>
          </div>
        {/if}
      </div>
    {/if}
    <SidePage {title} icon="board" width={760} library>
      {#snippet trigger(props)}
        <button class="current" {...props}>
          {#if !blocked || (key && !auto)}
            <span class="value">
              {#key key}<strong in:reveal>{summary.name}</strong>{/key}
              {#if !blocked}<small>{summary.detail}</small>{/if}
            </span>
          {/if}
          <span class="browse">模型库<Icon name="chevronLeft" size={16}/></span>
        </button>
      {/snippet}
      {#snippet children(close)}
        {#await import('./AiLibrary.svelte') then { default: AiLibrary }}
          <AiLibrary {title} {purpose} {models} {config} {role} {remote} {reading} {disabled}
            active={key} {close} choose={id => { model(id); close(); }}/>
        {:catch error}
          <PanelError name={title} {error}/>
        {/await}
      {/snippet}
    </SidePage>
  </section>
{/if}
{#if pending}
  <div class="section-head">
    <span class="section-note" role="status">当前仍使用 {active === 'human' ? '人类' : choices.find(item => item.id === active)?.name}</span>
    <button class="minor" onclick={() => pending = null}>取消切换</button>
  </div>
{/if}

<style>
  .choice { --count: 2; --slot: var(--index); display: grid; grid-template-columns: repeat(var(--count), minmax(0, 1fr)); }
  .choice.four { --count: 4; }
  .choice button { min-height: 36px; line-height: 1.25; }
  .reason { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 8px; font-size: var(--fs-xs); }
  .choice button.limited[aria-pressed=false]:not(:hover) { color: var(--fg-3); font-weight: 400; }
  .reason span { flex: 1 1 12em; }
  .reason button { min-height: 32px; padding: 4px 8px; color: var(--accent-strong); font-size: var(--fs-sm); }
  @container (max-width: 356px) {
    .choice.four { --count: 2; --rows: 2; --slot: var(--column); --row: var(--row-index); }
  }
  .resource { display: grid; gap: 5px; min-width: 0; }
  .resource .section-head { justify-content: space-between; gap: 6px; font-size: var(--fs-sm); }
  .modes { flex: 0 0 auto; }
  .modes button { min-height: 26px; padding-inline: 8px; font-size: var(--fs-xs); }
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
    .choice button { font-size: var(--fs-sm); padding-inline: 2px; }
  }
  @media (pointer: coarse) {
    .modes button { min-height: 34px; }
    .choice button { min-height: 40px; }
  }
</style>
