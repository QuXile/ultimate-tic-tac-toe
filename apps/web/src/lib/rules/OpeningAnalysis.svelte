<script lang="ts">
  import { onDestroy } from 'svelte';
  import { OPENING_PATTERNS, ruleById, type Grid, type Settings } from '@uttt/core';
  import { fairnessViewOf, percentages } from '../decide/rate';
  import { MIN_OPENING_SAMPLES, openingCount, openingResult, rankOpenings } from '../decide/opening';
  import { fairness, heatmap } from '../ai/fairness';
  import { ratings } from '../ai/ratings.svelte';
  import { openingWait } from '../ai/pageSchedule';
  import { openingEvaluation } from '../ai/evaluationTarget.svelte';
  import { params } from '../params.svelte';
  import { game } from '../game.svelte';
  import AnalysisPanel from './AnalysisPanel.svelte';
  import OpeningHeatmap from './OpeningHeatmap.svelte';
  import OpeningMini from './OpeningMini.svelte';
  import SideDetail from '../SideDetail.svelte';
  import Icon from '../Icon.svelte';
  import RateBar from '../RateBar.svelte';

  let { grid, masks, reading, settings, pending, error, onchange, undo }: {
    grid: Grid | null; masks: readonly number[] | null;
    reading: boolean; settings: Settings; pending: boolean; error?: string;
    onchange: (values: Settings) => void; undo?: () => void;
  } = $props();

  const id = $props.id();
  const overall = $derived(openingEvaluation('fairness'));
  const map = $derived(openingEvaluation('heatmap'));
  const expanded = $derived(params.detail?.name === 'opening');
  const point = $derived($fairness.points[0]);
  const result = $derived(openingResult(point));
  const n = $derived(point?.tally.playouts ?? 0);
  const count = $derived(openingCount(masks));
  const ranked = $derived(rankOpenings($heatmap));
  const pattern = $derived.by(() => {
    const boards = OPENING_PATTERNS.find(p => p.value === settings['firstBoards']);
    const cells = OPENING_PATTERNS.find(p => p.value === settings['firstCells']);
    if (!boards || !cells) return '逐宫自定义';
    if (boards.value === '*' && cells.value === '*') return '不限';
    return boards.label + '宫 × ' + cells.label + '格';
  });
  let visibility = $state<DocumentVisibilityState>();

  function watch(analysis: typeof fairness, { config, budget, goal, blocked }: typeof overall, active: boolean) {
    if (blocked || !config) return analysis.stop(true);
    analysis.watch(ruleById(config.ruleId), config.settings, budget, goal, active && visibility === 'visible',
      elapsed => openingWait(!game.shared && game.live.thinking, ratings.foreground, elapsed));
  }
  function watchOverall() { watch(fairness, overall, !params.openingPaused.fairness); }
  function watchMap() { watch(heatmap, map, expanded && !params.openingPaused.heatmap); }
  $effect.pre(() => watchOverall());
  $effect.pre(() => watchMap());
  // 复盘只在开局评估启停时让路，无需载入或订阅逐格读数。
  $effect.pre(() => {
    params.openingBusy = $fairness.state === 'running' || $heatmap.state === 'running';
  });
  onDestroy(() => {
    params.openingBusy = false;
    fairness.stop(true);
    heatmap.stop(true);
  });
</script>

<svelte:document bind:visibilityState={visibility}/>

<section class="block num">
  <div class="section-head">
    <h3 class="block-title"><Icon name="balance" size={18}/>公平性调整</h3>
    {#if pending}<small>新局草稿</small>{/if}
    {#if game.room.ratesAllowed}
      <button class="minor" aria-label="公平性调整设置" title="公平性调整设置"
        onclick={() => params.showSettings('evaluation', 'fairnessSettings')}><Icon name="adjust" size={16}/></button>
    {/if}
  </div>
  <div class="entries">
    <SideDetail name="openingAnalysis" title="当前评估" icon="balance">
      {#snippet trigger(props)}
        <button class="entry" {...props} aria-label="当前评估" aria-describedby={id} disabled={!game.room.ratesAllowed}>
          <strong>当前评估</strong>
          <span class="reading" id={id}>
            {#if overall.blocked || $fairness.error}
              <small class="truncate">{overall.blocked ?? '评估失败'}</small>
            {:else if result && ('probabilities' in result || n >= MIN_OPENING_SAMPLES || $fairness.state === 'complete')}
              {#if $fairness.state === 'paused'}<Icon name="pause" size={13}/><span class="sr-only">已暂停</span>{/if}
              <span class="compact" title={'probabilities' in result ? '模型预测' : overall.budget.movePlayouts || overall.budget.neural ? '逐手对弈' : '快速模拟'}>
                <RateBar smooth rate={percentages(result)}/>
              </span>
            {:else}
              <small>{params.openingPaused.fairness ? '已暂停' : n ? (overall.budget.movePlayouts || overall.budget.neural ? `已对弈 ${n} 局` : `已模拟 ${n} 次`) : fairnessViewOf($fairness, overall.budget).statusText}</small>
            {/if}
          </span>
          <Icon name="chevronLeft" size={15}/>
        </button>
      {/snippet}
      <AnalysisPanel {overall} {count} retry={watchOverall}/>
    </SideDetail>
    <SideDetail name="opening" title="首步限制" icon="board" width={464}>
      {#snippet trigger(props)}
        <button class="entry" {...props} aria-label="首步限制" aria-describedby={id + '-limits'} disabled={!grid}>
          <strong>首步限制</strong>
          <span class="reading limits" id={id + '-limits'}>
            {#if grid && masks}
              <OpeningMini {grid} {masks} size={38} shades={map.blocked ? undefined : ranked.shades}/>
              <span class={{ issue: !!error }}>{count} / {grid.cells * grid.boards} 格</span>
            {/if}
            <small class={['truncate', { issue: !!error }]}>{error ? masks ? '至少选一格' : '请重新选格' : pattern}</small>
          </span>
          <Icon name="chevronLeft" size={15}/>
        </button>
      {/snippet}
      {#if grid}
        {#key grid.cols + ':' + grid.rows + ':' + reading}
          <OpeningHeatmap {grid} {masks} {reading} {settings} {count} {map}
            {ranked} {onchange} {undo} retry={watchMap}/>
        {/key}
      {/if}
    </SideDetail>
  </div>
</section>

<style>
  .entries { display: grid; gap: 2px; container-type: inline-size; }
  .entry {
    width: 100%; min-height: 48px; display: flex; align-items: center; gap: 10px;
    padding: 5px 8px; border: 0; background: var(--surface-2); color: var(--fg-2);
    font-size: var(--fs-sm); border-radius: var(--r-sm);
  }
  .entry strong { color: var(--fg); font-weight: 600; white-space: nowrap; }
  .reading { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
  .compact, .limits { width: min(226px, 100%); min-width: 0; }
  .limits { flex: 0 1 226px; margin-left: auto; justify-content: space-between; white-space: nowrap; }
  .limits :global(svg) { flex-shrink: 0; }
  .issue { color: var(--danger); }
  small { font-size: var(--fs-sm); color: var(--fg-2); }
  @container (max-width: 355px) {
    .entry { gap: 5px; padding-inline: 5px; }
    .entry, small { font-size: var(--fs-xs); }
    .limits { gap: 4px; }
  }
  @container (max-width: 297px) {
    .limits small:not(.issue) { display: none; }
    .limits { justify-content: flex-end; gap: 12px; }
  }
</style>
