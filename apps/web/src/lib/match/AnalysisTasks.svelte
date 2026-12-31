<script lang="ts">
  import AnalysisControl from '../ai/AnalysisControl.svelte';
  import AnalysisSignal from '../ai/AnalysisSignal.svelte';
  import AnalysisProgress from '../ai/AnalysisProgress.svelte';
  import { processed } from '../ai/idleAnalysis';
  import { ratings } from '../ai/ratings.svelte';
  import DetailColumns from '../DetailColumns.svelte';
  import Icon from '../Icon.svelte';
  import { params } from '../params.svelte';
  import SideDetail from '../SideDetail.svelte';
  import { analysis as view } from './analysisView.svelte';
  import RatingCalculation from './RatingCalculation.svelte';

  let { notice }: { notice: string } = $props();
  let scope = $state('branch');
  const step = $derived(view.step);
  const current = $derived(!!step && scope === 'current');
  const target = $derived(current ? step : 'branch');
  const complete = $derived(ratings.count === ratings.limit);
  const initial = $derived(current ? ratings.needsInitial(step) : !complete);
  const result = $derived(initial ? '' : (current ? ratings.stepQueues(step) : ratings.branchQueues).result);
  const capped = $derived(result === '已达上限');
  const finished = $derived(!initial && (!ratings.canDeepen || !!result && !capped));
  const action = $derived(capped ? '调整上限' : finished ? result === '已稳定' ? '已稳定' : '已完成' :
    initial ? '分析' : '深入分析');
  const activity = $derived(ratings.activity);
  const idle = $derived(ratings.idleActivity);
  const updating = $derived(ratings.manual || idle.state === 'busy' || idle.state === 'paused' || idle.state === 'error');
  const plan = $derived(ratings.workload);

  // 不随后台调度的每个片段切换标题。两路都在计算时分别报告处理量。
  const meters = $derived.by(() => {
    if (ratings.refresh) return [{ name: '重新估算', ...ratings.refresh }];
    if (!ratings.pending && updating && plan?.job && !ratings.manualStep) {
      const tasks = [];
      if (plan.ai?.job) tasks.push({ name: plan.proof?.job ? '复查' : 'AI 复查', processed: processed(plan.ai), total: plan.ai.total });
      if (plan.proof?.job) tasks.push({ name: plan.ai?.job ? '求解' : '精确求解', processed: processed(plan.proof), total: plan.proof.total });
      return tasks;
    }
    if (!ratings.pending && ratings.manualStep) return [];
    return [{ name: complete && !ratings.pending ? '初评完成' : '初评', processed: ratings.count, total: ratings.limit }];
  });
  const stateLabel = $derived(activity.state === 'error' ? '计算出错' :
    activity.state === 'waiting' || activity.state === 'paused' ? activity.text :
    !ratings.pending && ratings.manualStep ? activity.text || ratings.idleScope : '');
  const title = $derived([activity.text, ...meters.map(m => m.name + ' · 已处理 ' + m.processed + '/' + m.total), '查看计算详情']
    .filter(Boolean).join('\n'));

  function run() {
    if (capped) params.editAi('rating', 'budget');
    else if (initial) ratings.start(target);
    else ratings.deepen(target);
  }
</script>

<div class="taskbar" role="group" aria-label="分析任务">
  <SideDetail name="calculation" title="计算详情" icon="clock" width={720} alignTop>
    {#snippet trigger(props)}
      <button class="minor status" {title} aria-label="计算详情" {...props}>
        {#if activity.state !== 'off'}<AnalysisSignal state={activity.state}/>
        {:else}<Icon name={complete ? 'check' : 'clock'} size={15}/>{/if}
        {#if stateLabel}
          <span class="truncate">{stateLabel}</span>
        {:else}
          {#each meters as m}
            <span class="readout"><span class="truncate">{m.name}</span><b>{m.processed}/{m.total}</b></span>
          {/each}
        {/if}
        <Icon name="chevronLeft" size={14}/>
      </button>
    {/snippet}
    <DetailColumns leftLabel="本步" rightLabel="分支" wideLeft startRight={!step || !!ratings.pending || updating}>
      {#snippet left()}<RatingCalculation {notice}/>{/snippet}
      {#snippet right()}<AnalysisProgress/>{/snippet}
    </DetailColumns>
  </SideDetail>
  <div class="actions">
    {#if ratings.manual}
      <button title="结束手动深入，恢复自动设置" onclick={() => ratings.endManual()}>结束深入</button>
    {/if}
    {#if ratings.pending}
      <button aria-label="取消分析" title="取消分析" onclick={() => ratings.stop()}><Icon name="close" size={14}/></button>
      <AnalysisControl initial/>
    {:else if ratings.issue}
      <button onclick={() => params.editAi('rating', 'method')}>选择分析方法</button>
    {:else if updating}
      <AnalysisControl/>
    {:else}
      {#if step && ratings.limit > 1}
        <select aria-label="分析范围" bind:value={scope}>
          <option value="current">当前一步</option>
          <option value="branch">当前分支</option>
        </select>
      {/if}
      <button class="primary" onclick={run} disabled={finished}
        title={result || (initial ? '只分析未完成的步骤' : '沿用已有结果和剩余用时，优先核实实着与最优结果')}>{action}</button>
    {/if}
  </div>
  {#if meters.length && (ratings.pending || updating)}
    <div class="tracks" aria-hidden="true">
      {#each meters as m (m.name)}
        <span><i style:transform="scaleX({m.total ? m.processed / m.total : 0})"></i></span>
      {/each}
    </div>
  {/if}
</div>

<style>
  .taskbar, .actions, .readout { display: flex; align-items: center; gap: 5px; }
  .taskbar { position: relative; flex: none; margin-inline: var(--pad); border-top: 1px solid var(--line); padding-block: 9px; }
  .status {
    min-width: 0; height: 32px; gap: 7px; padding: 0 6px; margin-left: -6px;
    color: var(--fg-2); font-size: inherit; white-space: nowrap;
  }
  .status :global(svg), .readout b { flex: none; }
  .status[aria-expanded=true] { color: var(--accent-strong); background: var(--accent-soft); }
  .readout { min-width: 0; }
  .readout + .readout { padding-left: 9px; border-left: 1px solid var(--line-strong); }
  b { font-weight: 600; }
  .tracks { position: absolute; inset: -1px 0 auto; display: flex; gap: 6px; pointer-events: none; }
  .tracks span { flex: 1; background: var(--line); }
  .tracks i {
    display: block; height: 2px; background: var(--accent); border-radius: 2px;
    transform-origin: left; transition: transform var(--dur) var(--settle);
  }
  .actions { margin-left: auto; flex: none; }
  select { min-width: 0; border: 0; color: var(--fg-2); font-size: inherit; padding: 3px 4px; background-color: var(--surface-2); height: 30px; }
  .actions button { padding: 0 10px; height: 32px; font-size: inherit; white-space: nowrap; justify-content: center; }
  .actions button[aria-label] { padding-inline: 7px; }
  @container (max-width: 390px) {
    .taskbar, .actions { gap: 3px; }
    .actions button { padding-inline: 7px; }
    .status { gap: 5px; }
  }
  @container (max-width: 350px) {
    .actions button { padding-inline: 5px; }
    .status { padding-right: 0; font-size: 11px; }
    .readout { gap: 3px; }
  }
  @container (height < 364px) { .taskbar { padding-block: 5px; } }
  @container (height < 290px) { .taskbar { padding-block: 3px; } }
  @media (max-width: 740px) { .taskbar { padding-block: 5px; } }
</style>
