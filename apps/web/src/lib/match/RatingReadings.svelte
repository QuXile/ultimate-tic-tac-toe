<script lang="ts">
  import { ratings } from '../ai/ratings.svelte';
  import type { WinRateView } from '../decide/rate';
  import { game } from '../game.svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import RateBar from '../RateBar.svelte';
  import { analysis as view } from './analysisView.svelte';
  import { assessmentLoss, conflict, lossText, takeaway } from './ratingText';

  let { notice, trigger }: { notice: string; trigger: HTMLButtonAttributes } = $props();
  const entry = $derived(view.entry);
  const different = $derived(entry && conflict(entry, entry.analysis));
  const compareLoss = $derived(prefs.rating['bothMarks'] === true && entry?.ai && entry.loss !== null);
  const caution = $derived(entry?.analysis.units && entry.analysis.units < (prefs.rating['engine'] === 'mcts' ? 128 : 4)
    ? '样本少' : entry?.ai?.unstable ? '估分波动' : '');
  const reason = $derived(entry && takeaway(entry, entry.analysis, id => view.label(id), prefs.rating));
  const pinned = $derived(view.chosen !== view.played);
  const change = $derived(ratings.changes[view.step - 1]);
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
  <button class={['minor position', { after, pinned: after && (pinned || preview) }]}
    title={rate.title + '\n查看着法对比'} {...trigger}>
    <span class="head"><span class="truncate">{label}</span>
      {#if tag}<span class={['tag', { exact: rate.source === 'proved' || rate.source === 'end', adjusted: rate.source === 'adjusted' }]}>{tag}</span>{/if}
    </span>
    <span class="verdict">
      <strong>{rate.verdict ? (rate.source === 'estimate' ? '已证' : '') + rate.verdict : rate.ready ? 'AI 预测' : '暂无估算'}</strong>
      {#if rate.ending}<span class="truncate">还需 {rate.ending.label}</span>
      {:else if rate.source === 'estimate' && !rate.verdict}<span>{rate.split ? '和棋平分' : '和棋单列'}</span>
      {:else if rate.verdict === '必和' && rate.split}<span>和棋平分</span>{/if}
    </span>
    {#if rate.ready}<RateBar {rate} compact/>{:else}<span class="unavailable">暂无胜率</span>{/if}
  </button>
{/snippet}

{#if entry}
  {#if view.prior && view.projected && view.projected.source !== 'hidden'}
    <div class="readings" role="group" aria-label="落子前后胜率">
      {@render position(view.prior, '落子前')}
      <Icon name="arrow" size={14}/>
      {@render position(view.projected, afterLabel, true)}
    </div>
  {/if}
  <div class="summary">
    <button class={['minor basis', { paired: compareLoss && !notice }]} {...trigger}
      title={(notice || reason || '') + ' · 查看着法对比'}>
      <span class="reading truncate">
        {#if notice}<em>{notice}</em>
        {:else if compareLoss && entry.ai}
          <span>AI 损失 {lossText(entry.ai.loss)}</span><span>求解损失 {assessmentLoss(entry)}</span>
        {:else if entry.loss}已证损失 {assessmentLoss(entry)} 分
        {:else if entry.loss === 0}已证最优
        {:else if entry.ai}AI 损失 {lossText(entry.ai.loss)} 分
        {:else}{reason}{/if}
        {#if !notice && different}<em class="extra"> · AI 有分歧</em>
        {:else if !notice && change}<em class="extra"> · 已改判</em>
        {:else if !notice && caution}<em class="extra"> · {caution}</em>{/if}
      </span>
      <span class="detail">着法对比</span><Icon name="chevronLeft" size={14}/>
    </button>
    {#if pinned}
      <button class="minor" onclick={() => view.pin()}>返回实着</button>
      {#if !game.liveTrial}
        <button class="minor" disabled={!game.canSpeculate}
          title={game.canSpeculate ? '在临时分支试走' + view.label(view.chosen) : game.speculateTitle}
          onclick={() => ratings.tryInstead(view.step, view.chosen)}>试走这步<Icon name="trial" size={14}/></button>
      {/if}
    {:else if view.alternatives.length}
      <select aria-label="同一局面的其他分支" onchange={e => changeBranch(e.currentTarget)}>
        <option value="">对照分支</option>
        {#each view.alternatives as other}
          <option value={other.name}>分支 {other.name} · {other.move}</option>
        {/each}
      </select>
    {/if}
  </div>
{/if}

<style>
  .readings { flex: none; display: grid; grid-template-columns: minmax(0, 1fr) 14px minmax(0, 1fr); align-items: center;
    gap: 3px; padding-inline: var(--pad); }
  .readings > :global(svg) { transition: color var(--quick), translate var(--dur) var(--settle); }
  .readings:has(.pinned) > :global(svg) { color: var(--accent-strong); translate: 2px 0; }
  .position { display: grid; min-width: 0; gap: 4px; padding: 8px 10px 10px; text-align: left;
    font-size: 13px; font-weight: 450; line-height: 1.35; border-radius: var(--r-md);
    color: var(--fg-2); background: var(--surface-2); border: 1px solid transparent; }
  .position:hover, .position.pinned { border-color: var(--accent); background: var(--accent-soft); }
  .head, .verdict, .summary { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .tag { flex: none; margin-left: auto; font-size: 11px; color: var(--fg-2); }
  .tag.exact { color: var(--accent-strong); }
  .tag.adjusted { color: var(--warn); }
  .verdict { min-height: 20px; white-space: nowrap; font-size: var(--fs-xs); }
  strong { font-size: 15px; color: var(--fg); }
  .unavailable { display: flex; align-items: center; justify-content: center; min-height: 22px; font-size: var(--fs-xs); }
  .summary { justify-content: space-between; margin-inline: var(--pad); flex: none; height: 34px; }
  .summary button, .summary select { color: var(--accent-strong); font-size: inherit; background: transparent; gap: 3px; padding: 2px; min-height: 26px; border: 0; }
  .summary button:not(.basis), .summary select { flex: none; animation: appear var(--dur) var(--ease); }
  .summary select { width: 76px; }
  .summary .basis { min-width: 0; margin-left: -3px; margin-right: auto; }
  .basis .truncate { color: var(--fg-2); transition: color var(--dur); }
  .basis :global(svg) { flex: none; }
  .paired .reading > span + span::before { content: ' · '; }
  .paired .detail { display: none; }
  .summary:has(button:not(.basis)) .paired .extra { display: none; }
  .basis[aria-expanded=true] .reading { color: var(--accent-strong); }
  .summary:has(button:not(.basis)) .detail { display: none; }
  .detail { margin-left: 4px; white-space: nowrap; }
  em { color: var(--warn); font-style: normal; }
  @container (max-width: 390px) {
    .position { padding: 5px 7px 8px; font-size: 12px; }
    .readings { gap: 1px; }
    strong { font-size: 14px; }
    .verdict { font-size: 11px; }
    .detail { display: none; }
    .paired .extra { display: none; }
    .summary:has(button:not(.basis)) .paired .reading { display: grid; text-align: left; font-size: 11px; line-height: 1.24; }
    .summary:has(button:not(.basis)) .paired .reading > span + span::before { content: none; }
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
    .paired .reading { font-size: 11px; }
  }
  @container (height < 388px) {
    .position { padding-block: 4px 6px; gap: 2px; }
    .summary { height: 29px; }
  }
  @container (height < 300px) {
    .position { padding-block: 2px 4px; gap: 1px; }
    .summary { height: 26px; }
    .verdict { min-height: 15px; }
    strong { font-size: 13px; }
  }
</style>
