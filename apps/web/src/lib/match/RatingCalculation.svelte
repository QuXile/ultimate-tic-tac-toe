<script lang="ts">
  import { calibrationFor, formatCount, formatElapsed, proofReached } from '@uttt/core';
  import { choiceSummary } from '../ai/library';
  import { ratings } from '../ai/ratings.svelte';
  import { queueResult, type Queue } from '../ai/idleAnalysis';
  import { distanceGoal, hasSteps, solver, solverInfo } from '../ai/ratingSettings';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import { analysis as view } from './analysisView.svelte';
  import { calibrationText } from './ratingText';

  let { notice }: { notice: string } = $props();

  const step = $derived(view.step);
  const entry = $derived(view.entry);
  const record = $derived(ratings.record(step));
  const needs = $derived(ratings.needsInitial(step));
  const estimateStop = { time: '到达时限', short: '限时缩减' };
  const proofStop = { time: '到达时限', share: '用完求解份额', nodes: '到达节点上限' };
  const raw = $derived(prefs.rating);
  const neural = $derived(raw['engine'] === 'gnn');
  const method = $derived(neural ? ratings.engine : choiceSummary('mcts', game.analysisModels, String(raw['mcts']), 'rating').name);
  const target = $derived(solver.options?.find(opt => opt.value === raw['goal'])?.label);
  const partial = $derived(entry?.analysis.choices.filter(c => !c.exact && (c.low > 0 || c.high < 1)).length);
  const calibration = $derived(raw['engine'] === 'mcts' && calibrationFor(game.config, String(raw['mcts'])));
  const effort = $derived(ratings.effort(step));
  const goal = $derived(distanceGoal(raw));
  const achieved = $derived(entry?.analysis.choices.filter(c => proofReached(c, goal)).length);
  const checks = $derived(ratings.stepQueues(step));
  const canFocus = $derived(!needs && !ratings.refresh && ratings.manualStep !== step && !!checks.job);
  const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 2 });

  function phase(queue: Queue | undefined, ai = false) {
    if (!queue) return ai ? '直接预测' : '已关闭';
    if (needs) return ratings.waiting(step) ? '等待初评' : '待更新';
    if (ai && queue.done) return '无需复查';
    const result = queueResult(queue);
    if (result) return result;
    return ratings.updatePhase(step, ai);
  }
  const features = $derived(solverInfo((entry?.analysis.features ?? 0) | (effort?.features ?? 0)).filter(f => f.active).map(f => f.name));
  const search = $derived.by(() => {
    const units = entry?.analysis.units;
    if (!neural) {
      const partial = entry?.analysis.choices.some(c => c.first !== undefined && c.second === undefined);
      return units ? (partial ? formatCount(units) + ' 次模拟' : formatCount(units / 2) + ' 次模拟 × 2') : '';
    }
    return units ? '引导搜索 · ' + formatCount(units) + ' 次访问' : entry?.actual.estimate !== undefined ? '直接预测' : '';
  });
</script>

{#snippet nodes(count: number, ms: number)}
  <span class="nodes" title={formatCount(count) + ' 节点'}>{compact.format(count)} 节点 · {formatElapsed(ms)}</span>
{/snippet}

<div class="information num">
  {#if view.row}
    <h3 class="move"><Mark player={view.row.player} hollow={view.row.hollow} inline/>第 {step} 步 · {view.row.text}</h3>
  {:else}
    <h3 class="move">开局</h3>
  {/if}
  {#if notice}<p class="warning">{notice}</p>{/if}
  {#if entry}
    <section>
      <h3>
        <button class="minor" aria-label="调整 AI 估算方法" onclick={() => params.editAi('rating', 'method')}>AI 估算<Icon name="adjust" size={14}/></button>
        <span>{phase(checks.ai, true)}</span>
      </h3>
      <dl>
        <dt>{neural ? '神经网络' : 'MCTS 策略'}</dt><dd>{method}</dd>
        <dt>初评估算</dt><dd>{entry.analysis.estimateMs !== undefined ? formatElapsed(entry.analysis.estimateMs) : '暂无估算'}
          {entry.analysis.estimateStop ? ' · ' + estimateStop[entry.analysis.estimateStop] : ''}</dd>
        <dt>{search && entry.analysis.units ? '每个落点' : '最新估算'}</dt><dd>{search || '未完成一轮'}</dd>
        {#if !neural && entry.analysis.estimateMs !== undefined}
          <dt>概率校准</dt><dd>{calibrationText(entry.analysis, step, calibration)}</dd>
        {/if}
        <dt>追加复查</dt><dd>{effort?.aiMs ? (effort.rounds ?? 0) + ' 轮 · ' + formatElapsed(effort.aiMs) : '尚未追加'}</dd>
      </dl>
    </section>
    <section>
      <h3>
        <button class="minor" aria-label="调整精确求解目标" onclick={() => params.editAi('rating', 'solver')}>精确求解<Icon name="adjust" size={14}/></button>
        <span>{phase(checks.proof)}</span>
      </h3>
      <div class="proof">
        <div>仅证界限<b>{partial}<small> / {entry.choices.length}</small></b></div>
        <div>结果已证<b>{entry.analysis.proved}<small> / {entry.choices.length}</small></b></div>
        {#if hasSteps(raw)}<div>步数达标<b>{achieved}<small> / {entry.choices.length}</small></b></div>{/if}
      </div>
      {#if entry.analysis.choices.some(c => c.propagated)}<p>以上落点包含本分支的反推证明。</p>{/if}
      <dl>
        {#if ratings.solving}<dt>求解目标</dt><dd>{target}</dd>{/if}
        <dt>初评求解</dt>
        <dd>
          {#if entry.analysis.proofMs !== undefined}{@render nodes(entry.analysis.nodes, entry.analysis.proofMs)}
          {:else}未单独求解{/if}
          {#if entry.analysis.proofStop}<span class="stop"> · {proofStop[entry.analysis.proofStop]}</span>{/if}
        </dd>
        <dt>追加求解</dt><dd>{#if effort?.ms}{@render nodes(effort.nodes, effort.ms)}{:else}尚未追加{/if}</dd>
        {#if entry.analysis.nodes || effort?.nodes}
          <dt>启用优化</dt><dd>α–β 剪枝{features.length ? ' · ' + features.join(' · ') : ''}</dd>
          {#if entry.analysis.searched && entry.analysis.searched < entry.choices.length}
            <dt>对称合并</dt><dd>实际搜索 {entry.analysis.searched} 个落点</dd>
          {/if}
        {/if}
      </dl>
    </section>
  {:else if step}
    <p>{ratings.waiting(step) ? '正在等待本步初评结果。' : '完成本步初评后显示估算量和求解依据。'}</p>
  {:else}
    <p>从棋谱选择一步，查看这一步的估算、求解和用时。</p>
  {/if}
  {#if record?.timing}
    {const timing = $derived(record.timing)}
    <section>
      <h3>上次计算
        <span>
          {#if timing.pass === 'proof'}仅补求解
          {:else if timing.pass === 'estimate'}仅 AI 估算
          {:else if !timing.share}并行计算，用时有重叠
          {:else}先求解再估算{record.limitMs ? ' · 求解最多 ' + formatElapsed(record.limitMs * timing.share) : ''}{/if}
        </span>
      </h3>
      <dl>
        <dt>分配上限</dt><dd>{record.limitMs ? formatElapsed(record.limitMs) : '固定计算量'}</dd>
        <dt>实际用时</dt><dd>{formatElapsed(timing.elapsedMs)}</dd>
        <dt>排队（含暂停）{record.prepareMs !== undefined ? ' / 准备' : ''}</dt>
        <dd>{formatElapsed(timing.waitMs)}{record.prepareMs !== undefined ? ' / ' + formatElapsed(record.prepareMs) : ''}</dd>
        {#if timing.interruptions}<dt>中断</dt><dd>{timing.interruptions} 次 · 已用 {formatElapsed(timing.interruptedMs)}</dd>{/if}
      </dl>
    </section>
  {/if}
  {#if step && !ratings.issue}
    <div class="actions">
      {#if canFocus}
        <button onclick={() => ratings.deepen(step)} title={'优先深入第 ' + step + ' 步'}>优先深入本步</button>
      {/if}
      {#if needs}
        <button disabled={!!ratings.pending} onclick={() => ratings.start(step)}>分析本步</button>
      {:else}
        <button disabled={!!ratings.pending} title="按初评设置重新估算，已有证明保留" onclick={() => ratings.start(step, true)}>重新估算本步</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .information { display: flex; flex: 1; flex-direction: column; min-width: 0; font-size: var(--fs-xs); color: var(--fg-2); }
  p { margin: 0 0 10px; }
  .warning { color: var(--warn); overflow-wrap: anywhere; }
  section + section { margin-top: 12px; border-top: 1px solid var(--line); padding-top: 10px; }
  h3 { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 5px;
    color: var(--fg); font-size: var(--fs-sm); font-weight: 650; margin: 0 0 6px; }
  .move { justify-content: flex-start; gap: 7px; min-height: 24px; font-size: var(--fs-md); margin-bottom: 10px; }
  h3 button { color: var(--fg); margin-left: -5px; font-size: var(--fs-sm); font-weight: 650; gap: 6px; padding: 3px 5px; }
  h3 button :global(svg) { color: var(--accent-strong); }
  h3 span { font-size: var(--fs-xs); font-weight: 450; color: var(--fg-2); }
  dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 5px 8px; margin: 0; }
  dd { margin: 0; text-align: right; color: var(--fg); overflow-wrap: anywhere; }
  .nodes, .stop { white-space: nowrap; }
  .proof, .actions { display: flex; align-items: center; text-align: center; }
  .proof { background: var(--surface-2); border-radius: var(--r-md); padding: 8px 0; margin-bottom: 10px; }
  .proof div { flex: 1; }
  .proof div + div { border-left: 1px solid var(--line); }
  b { display: block; font-size: 16px; color: var(--fg); }
  small { font-size: var(--fs-xs); color: var(--fg-2); font-weight: 400; }
  .actions { gap: 6px; margin-top: auto; padding-top: 14px; }
  .actions button { flex: 1; padding: 7px 4px; font-size: inherit; justify-content: center; }
</style>
