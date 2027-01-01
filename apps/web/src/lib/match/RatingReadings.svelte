<script lang="ts">
  import { ratings } from '../ai/ratings.svelte';
  import type { WinRateView } from '../decide/rate';
  import { game } from '../game.svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import RateBar from '../RateBar.svelte';
  import { analysis as view } from './analysisView.svelte';
  import { conflict, lossSummary } from './ratingText';

  let { notice, trigger }: { notice: string; trigger: HTMLButtonAttributes } = $props();
  const entry = $derived(view.entry);
  const different = $derived(entry && conflict(entry, entry.analysis));
  const loss = $derived(entry && lossSummary(entry, prefs.rating['bothMarks'] === true));
  const caution = $derived(entry?.ai && entry.analysis.units && entry.analysis.units < (prefs.rating['engine'] === 'mcts' ? 128 : 4)
    ? '样本少' : entry?.ai?.unstable ? '估分波动' : '');
  const pinned = $derived(view.chosen !== view.played);
  const change = $derived(ratings.changes[view.step - 1]);
  const alert = $derived(notice || (different ? 'AI 有分歧' : change ? '已改判' : caution));
  const preview = $derived(view.chosen !== view.focus);
  const afterLabel = $derived((preview ? '预览' : view.comparing ? '对照' : '实着') + ' · ' + view.label(view.focus));

  function changeBranch(select: HTMLSelectElement) {
    const name = select.value;
    select.value = '';
    if (view.alternatives.some(item => item.name === name)) game.viewBranch(name, view.step);
  }
</script>

{#snippet position(rate: WinRateView, label: string, after = false)}
  {const tag = $derived(rate.source === 'end' ? '终局' :
    rate.source === 'bound' ? '界限' : rate.source === 'proved' ? '已证' :
    rate.source === 'adjusted' ? '界限修正' : rate.verdict && rate.source === 'estimate' ? 'AI 预测' : '')}
  <span class={['position', { pinned: after && (pinned || preview) }]} title={rate.title + '\n着法对比'}>
    <span class="head"><span class="truncate">{label}</span>
      {#if tag}<span class={['tag', { exact: rate.source === 'proved' || rate.source === 'end', adjusted: rate.source === 'adjusted' }]}>{tag}</span>{/if}
    </span>
    <span class="verdict">
      <strong>{rate.verdict ? (rate.source === 'estimate' ? '已证' : '') + rate.verdict : rate.ready ? 'AI 预测' : '暂无估算'}</strong>
      {#if rate.ending}<span class="truncate">还需 {rate.ending.label}</span>
      {:else if rate.split && (rate.source === 'estimate' && !rate.verdict || rate.verdict === '必和')}<span>和棋平分</span>{/if}
    </span>
    {#if rate.ready}<RateBar {rate} compact/>{:else if rate.verdict}<span class="unavailable">暂无胜率</span>{/if}
  </span>
{/snippet}

{#if entry}
  {#if view.prior && view.projected && view.projected.source !== 'hidden'}
    <button class="readings" {...trigger} aria-pressed={undefined}>
      <span class="sr-only">着法对比，落子前后胜率</span>
      {@render position(view.prior, '落子前')}
      <Icon name="arrow" size={14}/>
      {@render position(view.projected, afterLabel, true)}
    </button>
  {/if}
  {#if loss || alert || view.alternatives.length}
    <div class="summary">
      {#if alert || loss}
        <button class="minor basis" {...trigger} title={[notice || loss, alert !== notice && alert, '着法对比'].filter(Boolean).join(' · ')}>
          {#if loss && !notice}<span class="truncate">{pinned ? '实着 · ' : ''}{loss}</span>{/if}
          {#if alert}<em class="truncate">{alert}</em>{/if}
        </button>
      {/if}
      {#if view.alternatives.length}
        <select aria-label="同一局面的其他分支" onchange={e => changeBranch(e.currentTarget)}>
          <option value="">对照分支</option>
          {#each view.alternatives as other}
            <option value={other.name}>分支 {other.name} · {other.move}</option>
          {/each}
        </select>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .readings { flex: none; display: grid; grid-template-columns: minmax(0, 1fr) 14px minmax(0, 1fr); align-items: center;
    gap: 3px; padding: 0; margin: 0 var(--pad) 8px; border: 0; color: var(--fg-2); background: transparent; }
  .readings:is(:hover, [aria-expanded=true]) { color: var(--accent-strong); background: transparent; }
  .readings > :global(svg) { transition: color var(--quick), translate var(--dur) var(--settle); }
  .readings:has(.pinned) > :global(svg) { color: var(--accent-strong); translate: 2px 0; }
  .position { display: grid; min-width: 0; gap: 4px; padding: 8px 10px 10px; text-align: left;
    font-size: 13px; font-weight: 450; line-height: 1.35; border-radius: var(--r-md);
    color: var(--fg-2); background: var(--surface-2); border: 1px solid transparent;
    transition: background-color var(--dur), border-color var(--dur); }
  .readings:is(:hover, [aria-expanded=true]) .position, .position.pinned { background: var(--accent-soft); }
  .position.pinned { border-color: var(--accent); }
  .head, .verdict, .summary { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .tag { flex: none; margin-left: auto; font-size: 11px; color: var(--fg-2); }
  .tag.exact { color: var(--accent-strong); }
  .tag.adjusted { color: var(--warn); }
  .verdict { min-height: 20px; white-space: nowrap; font-size: var(--fs-xs); }
  strong { font-size: 15px; color: var(--fg); }
  .unavailable { display: flex; align-items: center; justify-content: center; min-height: 22px; font-size: var(--fs-xs); }
  .summary { justify-content: flex-end; margin: 0 var(--pad) 5px; flex: none; }
  .readings:has(+ .summary) { margin-bottom: 4px; }
  .summary button, .summary select { flex: none; font-size: inherit; gap: 3px; padding: 4px 7px; min-height: 28px; border: 0; }
  .summary select { width: 82px; color: var(--accent-strong); background-color: var(--surface-2); }
  .summary .basis { flex: 0 1 auto; min-width: 0; margin-right: auto; gap: 6px; color: var(--fg-2); }
  .basis[aria-expanded=true] { color: var(--accent-strong); }
  em { color: var(--warn); font-style: normal; }
  .truncate + em { flex: none; }
  @container (max-width: 390px) {
    .position { padding: 5px 7px 8px; font-size: 12px; }
    .readings { gap: 1px; }
    strong { font-size: 14px; }
    .verdict { font-size: 11px; }
    .summary button { padding-inline: 5px; }
    .summary .basis { font-size: 11px; }
  }
  @container (max-width: 335px) {
    .tag { font-size: 10px; }
    .tag.exact { display: none; }
    .head { gap: 1px; }
    .head .truncate { font-size: 11px; }
    .verdict { gap: 3px; font-size: 10px; }
    .verdict strong { font-size: 12px; }
    .readings { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
    .readings > :global(svg) { display: none; }
    .position { padding-inline: 5px; }
    .summary { gap: 1px; }
    .summary button { padding-inline: 4px; }
  }
  @container (height < 388px) {
    .position { padding-block: 4px 6px; gap: 2px; }
    .readings { margin-bottom: 5px; }
    .summary { margin-bottom: 3px; }
  }
  @container (height < 300px) {
    .position { padding-block: 2px 4px; gap: 1px; }
    .summary button, .summary select { min-height: 24px; padding-block: 2px; }
    .verdict { min-height: 15px; }
    strong { font-size: 13px; }
  }
</style>
