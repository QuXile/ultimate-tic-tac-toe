<script lang="ts">
  import { onDestroy, type Snippet } from 'svelte';
  import { formatMargin, ruleById, type WinRateBudget } from '@uttt/core';
  import { openingEvaluation } from '../ai/evaluationTarget.svelte';
  import { fairness, heatmap, type AnalysisSnapshot } from '../ai/fairness';
  import { ratings } from '../ai/ratings.svelte';
  import { openingWait } from '../ai/pageSchedule';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import Icon from '../Icon.svelte';

  let { target, children }: {
    target: 'fairness' | 'heatmap';
    children: Snippet<[AnalysisSnapshot, WinRateBudget, Snippet, string | null]>;
  } = $props();

  const map = $derived(target === 'heatmap');
  const analysis = $derived(map ? heatmap : fairness);
  const title = $derived(map ? '首步热力图' : '公平性评估');
  const { config, budget, goal, allowed, blocked } = $derived(openingEvaluation(target));
  const direct = $derived(budget.neural?.mode === 'value');
  const method = $derived(direct ? '模型直接预测' : budget.neural ? '模型逐手对弈'
    : budget.movePlayouts ? 'MCTS 逐手对弈' : 'MCTS 快速模拟');
  const done = $derived($analysis.state === 'complete');
  let visibility = $state<DocumentVisibilityState>();
  const paused = $derived(params.openingPaused[target]);
  const report = $derived<AnalysisSnapshot>(paused && $analysis.state === 'idle' ? { ...$analysis, state: 'paused' } : $analysis);

  function watch() {
    if (blocked || !config || (map && !params.ruleTools.mapRequested && params.detail?.name !== 'opening')) return analysis.stop(true);
    analysis.watch(ruleById(config.ruleId), config.settings, budget, goal, visibility === 'visible' && !paused,
      elapsed => openingWait(!game.shared && game.live.thinking, ratings.foreground, elapsed));
  }
  $effect.pre(watch);
  onDestroy(() => analysis.stop());
</script>

<svelte:document bind:visibilityState={visibility}/>
{@render children(report, budget, status, blocked)}

{#snippet status()}
  <div class="analysis-body num">
    <div class="status">
      <strong class="truncate">{map || blocked ? title : method}</strong>
      {#if !blocked && budget.neural && !map}
        <span class="muted truncate">{game.modelName(budget.neural.model)}</span>
      {/if}
      {#if !blocked && report.waiting}
        <span class="muted">{report.waiting}</span>
      {:else if !blocked && !direct}
        <span class="muted">{goal ? '目标 ' + formatMargin(goal) : '持续评估'}</span>
      {/if}
      <span class="spacer"></span>
      {#if !blocked && done}
        <span class="complete">{direct ? '预测完成' : '已达标'}</span>
      {:else if !blocked && !report.error}
        <button class="minor" aria-label={paused ? '继续评估' : '暂停评估'} onclick={() => params.openingPaused[target] = !paused}>
          <Icon name={paused ? 'play' : 'pause'} size={13}/>{paused ? '继续' : '暂停'}
        </button>
      {/if}
      {#if allowed}
        <button class="minor" aria-label={title + '设置'} title={title + '设置'} onclick={() => params.editAi(target, 'method')}>
          <Icon name="adjust" size={16}/>
        </button>
      {/if}
    </div>
    {#if blocked}
      <p class="section-note">{blocked === '已关闭' ? '已关闭，可在设置中开启。' : blocked}</p>
    {:else if report.error}
      <p class="tone-error" role="alert">{report.error}
        <button class="minor" onclick={watch}>重试</button>
      </p>
    {/if}
  </div>
{/snippet}

<style>
  .analysis-body { container-type: inline-size; min-width: 0; }
  .status { display: flex; align-items: center; gap: 7px; min-height: 28px; margin: -4px 0 10px; white-space: nowrap; flex-wrap: wrap; }
  .spacer { flex: 1; }
  .status span { font-size: var(--fs-xs); }
  .status .complete { color: var(--accent-strong); white-space: pre; }
  .tone-error { overflow-wrap: anywhere; margin-bottom: 12px; }
  .tone-error button { display: inline-flex; }
  @container (max-width: 330px) {
    .status { font-size: var(--fs-xs); gap: 4px; }
    .minor { padding-inline: 3px; }
  }
  @container (max-width: 255px) {
    .status { gap: 2px; }
  }
</style>
