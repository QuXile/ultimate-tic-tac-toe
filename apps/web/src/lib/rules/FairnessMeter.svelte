<script lang="ts">
  import { formatCount, type WinRateBudget } from '@uttt/core';
  import { fairnessViewOf, percentages, predictionLabel } from '../decide/rate';
  import { MIN_OPENING_SAMPLES, openingResult } from '../decide/opening';
  import { prefs } from '../prefs.svelte';
  import type { AnalysisSnapshot } from '../ai/fairness';
  import AnalysisPanel from './AnalysisPanel.svelte';
  import { game } from '../game.svelte';
  import SideDetail from '../SideDetail.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import RateBar from '../RateBar.svelte';
  const description = $props.id();
</script>

<AnalysisPanel target="fairness">
  {#snippet children(report, budget, status, blocked)}
    <div class="analysis num">
      <SideDetail name="fairness" title="公平性评估" icon="balance" width={406}>
        {#snippet trigger(props)}
          <button class="summary" {...props} aria-label="公平性评估" aria-describedby={description} disabled={!game.room.ratesAllowed}>
            <span><Icon name="balance" size={16}/>公平性评估</span>
            <span class="reading" id={description}>
              {#if blocked || report.error}
                <small class="truncate">{blocked ?? '评估失败'}</small>
              {:else}
                {const point = $derived(report.points[0])}
                {const n = $derived(point?.tally.playouts ?? 0)}
                {const result = $derived(openingResult(point))}
                {#if result && ('probabilities' in result || n >= MIN_OPENING_SAMPLES || report.state === 'complete')}
                  {#if report.state === 'paused'}<Icon name="pause" size={13}/><span class="sr-only">已暂停</span>{/if}
                  <span class="compact" title={'probabilities' in result ? '模型预测' : budget.movePlayouts || budget.neural ? '逐手对弈' : '快速模拟'}>
                    <RateBar smooth rate={percentages(result)}/>
                  </span>
                {:else}
                  <span>{report.state === 'paused' ? '已暂停' : n ? (budget.movePlayouts || budget.neural ? `已对弈 ${n} 局` : `已模拟 ${n} 次`) : fairnessViewOf(report, budget).statusText}</span>
                {/if}
              {/if}
            </span>
            <Icon name="chevronLeft" size={15}/>
          </button>
        {/snippet}
        {@render status()}
        {#if !blocked}{@render details(report, budget)}{/if}
      </SideDetail>
    </div>
  {/snippet}
</AnalysisPanel>

{#snippet details(report: AnalysisSnapshot, budget: WinRateBudget)}
  {const view = $derived(fairnessViewOf(report, budget))}
  {const neural = $derived(budget.neural)}
  {const verify = $derived(neural?.mode === 'verify')}
  {const duel = $derived(verify || !!budget.movePlayouts)}
  {const prediction = $derived(report.points[0]?.prediction)}
  {const empty = $derived(report.error ? '评估失败' : report.state === 'paused' ? '已暂停' : undefined)}
  <div class="detail">
    {#if neural}
      <strong title={neural.model}>{prediction?.opening ? predictionLabel(prediction) : '开局预测'}</strong>
      <RateBar {empty} rate={prediction ? percentages(prediction) : null}/>
      {#if prediction?.opening || verify}
        <p class="tone-note">
          {#if prediction?.opening}
            {prediction.visits > 1 ? `比较 ${prediction.visits} 种首步，显示先手预计得分最高的一种。` : '可选首步唯一或彼此等价。'}
          {/if}
          {verify ? '未满 ' + MIN_OPENING_SAMPLES + ' 局时摘要显示预测，预测不计入对弈。' : ''}
        </p>
      {/if}
    {/if}
    {#if !neural || verify}
      {#if verify}<strong class="verified">逐手对弈</strong>{/if}
      <p class="section-note">
        {#if view.comparison?.leader !== undefined}<Mark inline player={view.comparison.leader}/>{/if}
        {view.comparison?.text ?? (report.state === 'paused' ? '已暂停评估' : view.statusText)}
      </p>
      <RateBar smooth {empty} rate={view.reading}/>
      {#if view.rows.length}
        <div class="counts tone-note">
          {#each view.rows as row}
            <span title={row.pillTip}>{row.count} {duel ? '局' : '次'}</span>
          {/each}
        </div>
        <p class="section-note">{view.countsText}</p>
        <p class="tone-note">{view.precisionText}</p>
      {/if}
      <p class="tone-note">{verify ? `PUCT 每步最多访问 ${neural!.visits} 次。`
        : budget.movePlayouts ? `双方每步最多模拟 ${formatCount(budget.movePlayouts)} 次。`
        : `每批 ${formatCount(budget.playouts)} 次模拟共享一棵搜索树。`}{duel ? '每组两局换边。' : ''}{prefs.options.fairnessTolerance ? '连续三次达标后停止。' : ''}</p>
    {/if}
  </div>
{/snippet}

<style>
  .analysis { container-type: inline-size; font-size: var(--fs-sm); }
  .summary {
    width: 100%; min-height: var(--control-h); display: flex; align-items: center; gap: 7px;
    padding: 6px 9px; border: 0; background: var(--surface-2); color: var(--fg-2);
  }
  .summary > span:first-child { display: flex; align-items: center; gap: 6px; margin-right: auto; font-weight: 600; color: var(--fg); white-space: nowrap; }
  .summary > span:first-child :global(svg) { color: var(--accent); }
  .reading { display: contents; }
  small { font-size: var(--fs-xs); }
  @container (max-width: 355px) {
    .summary { font-size: var(--fs-xs); gap: 4px; padding-inline: 6px; }
    .summary > span:first-child :global(svg) { display: none; }
  }
  .compact { width: min(226px, 65%); min-width: 0; }
  .detail { display: grid; align-content: start; gap: 7px; }
  .verified { border-top: 1px solid var(--line); padding-top: 10px; }
  .counts { display: grid; grid-template-columns: repeat(3, 1fr); min-height: 1.55em; text-align: center; }
  .counts span:first-child { text-align: left; }
  .counts span:last-child { text-align: right; }
</style>
