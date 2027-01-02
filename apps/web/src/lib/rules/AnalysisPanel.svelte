<script lang="ts">
  import { formatCount, formatMargin, formatPercent1 } from '@uttt/core';
  import { fairness } from '../ai/fairness';
  import SearchDetails from '../ai/SearchDetails.svelte';
  import type { openingEvaluation } from '../ai/evaluationTarget.svelte';
  import { fairnessViewOf, openingScore, openingVerdict, percentages, predictionLabel } from '../decide/rate';
  import { MIN_OPENING_SAMPLES } from '../decide/opening';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import OpeningToolbar from './OpeningToolbar.svelte';
  import Icon from '../Icon.svelte';
  import RateBar from '../RateBar.svelte';
  import Mark from '../Mark.svelte';

  let { overall, count, retry }: {
    overall: ReturnType<typeof openingEvaluation>; count: number; retry: () => void;
  } = $props();

  const { budget, blocked } = $derived(overall);
  const neural = $derived(budget.neural);
  const model = $derived(neural ? game.modelName(neural.model) : 'MCTS');
  const view = $derived(fairnessViewOf($fairness, budget));
  const { result, comparison } = $derived(view);
  const forecast = $derived($fairness.points[0]?.prediction);
  const predicting = $derived(result && 'probabilities' in result);
  const complete = $derived($fairness.state === 'complete');
  const paused = $derived(params.openingPaused.fairness);
  const strength = $derived(neural ? `每步访问 ${formatCount(neural.visits)} 次` : budget.movePlayouts
    ? `每步模拟 ${formatCount(budget.movePlayouts)} 次` : `每批模拟 ${formatCount(budget.playouts)} 次`);
</script>

<OpeningToolbar scope="fairness" enabled={!blocked} {retry}>
  {#if blocked}
    <span>{blocked === '请先修正规则设置' && !count ? '请至少选择一个首步' : blocked}</span>
  {:else}
    <strong class="truncate" title={model}>{model}</strong>
    <span>可选 {count} 格</span>
  {/if}
</OpeningToolbar>

{#if !blocked}
  {#if $fairness.error}<p role="alert" class="tone-error">{$fairness.error}</p>{/if}
  {#if result && comparison}
    <div class="report num">
      <div class="source">
        {#if predicting && forecast}
          <strong>模型预测</strong><span>{predictionLabel(forecast)}</span>
        {:else}
          <strong>{view.countsText}</strong>
          {#if view.precisionText}<span>{view.precisionText}</span>{/if}
        {/if}
      </div>
      <RateBar smooth rate={view.reading}/>
      <div class="metrics">
        <div>
          <span>先手得分 <small>和棋计半</small></span>
          <strong>{formatPercent1(openingScore(result))}</strong>
        </div>
        <div>
          <span title="先手得分在 49% 至 51% 之间视为接近均衡。样本不足时暂不判断。">{openingVerdict(result)} <small>胜率差</small></span>
          <strong>
            {#if comparison.leader !== undefined}<Mark inline player={comparison.leader}/>{/if}
            {comparison.text}
          </strong>
        </div>
      </div>
    </div>
    {#if predicting && neural?.mode === 'verify'}
      <p class="note">已对弈 {$fairness.points[0]?.tally.playouts ?? 0} 局，满 {MIN_OPENING_SAMPLES} 局后显示对弈结果。</p>
    {/if}
    {#if !$fairness.error && !complete && (paused || $fairness.waiting)}
      <p class="note">{paused ? '已暂停' : $fairness.waiting}</p>
    {/if}
  {:else if !$fairness.error}
    <p class="note" role="status">{paused ? '已暂停' : view.statusText}</p>
  {/if}

  {#if neural?.mode !== 'value'}
    <details class="disclosure">
      <summary>计算详情<small>{strength}</small><Icon name="down" size={15}/></summary>
      <div class="stats num">
        <span>{overall.goal ? '目标误差 ' + formatMargin(overall.goal) : '持续评估'}</span>
        {#if view.rows.length}
          {#if predicting}<span>逐手对弈 · 样本较少</span>{/if}
          <div class="counts">
            {#each view.rows as row}
              <div>
                {#if row.player === null}和棋{:else}<Mark inline player={row.player}/>胜{/if}
                <strong>{row.count} {neural || budget.movePlayouts ? '局' : '次'}</strong>
                <span>{row.rate} {row.error ?? ''}</span>
              </div>
            {/each}
          </div>
          <span>{view.timing}</span>
        {/if}
        {#if forecast && !predicting}
          <div class="source"><strong>初始预测</strong><span>{predictionLabel(forecast)}</span></div>
          <RateBar rate={percentages(forecast)}/>
        {/if}
      </div>
    </details>
  {/if}
  {#if overall.plan}<SearchDetails plan={overall.plan}/>{/if}
{/if}

<style>
  .source { display: flex; align-items: center; gap: 5px 9px; }
  .report, .stats, .note { font-size: var(--fs-xs); color: var(--fg-2); }
  .source strong { font-size: var(--fs-sm); color: var(--fg); }
  .tone-error, .note { margin: 10px 0 0; overflow-wrap: anywhere; }
  .report { display: grid; gap: 11px; margin-top: 12px; }
  .source { justify-content: space-between; flex-wrap: wrap; }
  .metrics, .stats { border-radius: var(--r-md); background: var(--surface-2); padding: 10px 12px; }
  .metrics { display: grid; grid-template-columns: 2fr 3fr; align-items: center; }
  .metrics > div + div { border-left: 1px solid var(--line); padding-left: 16px; }
  .metrics strong { display: flex; gap: 3px; align-items: center; font-size: var(--fs-md); color: var(--fg); }
  .metrics small { color: var(--fg-3); font-size: var(--fs-dense); }
  details { margin-top: 12px; padding-top: 6px; border-top: 1px solid var(--line); }
  .stats { display: grid; gap: 8px; margin-top: 5px; }
  .counts { display: grid; grid-template-columns: repeat(3, 1fr); text-align: center; }
  .counts > div + div { border-left: 1px solid var(--line); }
  .counts strong { display: block; color: var(--fg); font-size: var(--fs-sm); }
  @container (max-width: 355px) {
    .metrics, .stats { padding-inline: 8px; }
    .metrics > div + div { padding-left: 9px; }
    .metrics small { display: none; }
    .metrics strong, .counts strong { font-size: var(--fs-sm); }
  }
</style>
