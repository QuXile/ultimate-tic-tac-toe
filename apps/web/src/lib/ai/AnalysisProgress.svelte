<script lang="ts">
  import { formatElapsed } from '@uttt/core';
  import { ratings } from './ratings.svelte';
  import { phaseLabel, taskNames } from './taskState';
  import { processed, type Queue } from './idleAnalysis';
  import { timeLabel } from './ratingSettings';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import AnalysisSignal from './AnalysisSignal.svelte';
  import AnalysisControl from './AnalysisControl.svelte';

  // 手动优先深入某一步时，任务状态跟随该步，统计仍以整个分支为准。
  const plan = $derived(ratings.branchQueues);
  const active = $derived(ratings.activity);
  const pending = $derived(!!ratings.pending);
  const auto = $derived(prefs.rating['autoDeepen']);
  const running = $derived(ratings.running);
  const status = $derived.by(() => {
    if (active.state !== 'off') {
      if (active.state !== 'busy' || pending || ratings.foreground) return active.text;
      if (running) return (running.ai ? taskNames.ai : taskNames.proof) + ' · 第 ' + running.step + ' 步';
      return active.text;
    }
    if (ratings.count < ratings.limit) return ratings.count ? '本分支还有 ' + (ratings.limit - ratings.count) + ' 步待初评' : '本分支待初评';
    return ratings.canDeepen && phaseLabel(plan.result) || '本分支初评完成';
  });
</script>

{#snippet meter(name: string, value: number, total: number, capped = 0)}
  {const fraction = $derived(total ? (value - capped) / total : 0)}
  <div class="track" role="progressbar" aria-label={name} aria-valuenow={value} aria-valuemin="0" aria-valuemax={total}>
    <i style:transform="scaleX({fraction})"></i>
    <i class="capped" style:transform="translateX({100 * fraction}%) scaleX({total ? capped / total : 0})"></i>
  </div>
{/snippet}

{#snippet queue(label: string, q: Queue, proof = false)}
  {const count = $derived(processed(q))}
  <section>
    <h3>{label}<span>已处理 <b>{count} / {q.total}</b> 步</span></h3>
    {@render meter(label, count, q.total, q.capped)}
    <div class="breakdown">
      <span>{proof ? '求解达标' : '无需复查'} {q.done}</span>
      {#if q.stable}<span>已稳定 {q.stable}</span>{/if}
      {#if q.capped}<span class="warning">已达上限 {q.capped}</span>{/if}
      <span>剩余 {q.total - count}</span>
    </div>
  </section>
{/snippet}

<div class="progress num">
  <div class="heading">
    <h3>计算进度</h3>
    {#if ratings.manual}
      <span>{ratings.idleScope}</span>
      <button class="minor" title="恢复原来的自动深入设置" onclick={() => ratings.endManual()}>结束深入</button>
    {/if}
  </div>
  <div class="status">
    <strong class={{ warning: active.state === 'error' }}><AnalysisSignal state={active.state}/>{status}</strong>
    {#if pending}
      <AnalysisControl initial compact/>
      <button class="minor" onclick={() => ratings.stop()}>取消分析</button>
    {:else if ratings.idleEnabled && (ratings.workload?.job || ratings.idlePaused || ratings.idleError)}
      <AnalysisControl compact/>
    {/if}
  </div>
  {#if ratings.refresh}
    <section>
      <h3>{taskNames.refresh}<span>已处理 <b>{ratings.refresh.processed} / {ratings.refresh.total}</b> 步</span></h3>
      {@render meter(taskNames.refresh, ratings.refresh.processed, ratings.refresh.total)}
      <p>重估期间保留上次读数和已有证明。</p>
    </section>
  {/if}
  <section>
    <h3>分支初评<span>已完成 <b>{ratings.count} / {ratings.limit}</b> 步</span></h3>
    {@render meter('分支初评', ratings.count, ratings.limit)}
    <div class="breakdown">
      <span>{ratings.engine}</span><span>{timeLabel(prefs.rating)}</span>
      {#if pending && !ratings.refresh}<span>待处理 {ratings.pending} 步</span>{/if}
    </div>
    {#if ratings.allocation}
      <p>剩余 {formatElapsed(ratings.allocation.left)} · 每步约 {formatElapsed(ratings.allocation.ms)}</p>
    {/if}
  </section>
  {#if ratings.canDeepen && !plan.empty && !ratings.issue}
    <div class="scope">
      <strong>分支深入</strong>
      {#if !ratings.manual && ratings.idleEnabled}<span>自动深入{pending ? ' · ' + ratings.idleStatus : ''}</span>
      {:else if ratings.count < ratings.limit}<span>仅统计已初评步骤</span>
      {:else if !ratings.manual}<span>仅手动</span>{/if}
    </div>
    {#if plan.ai}{@render queue(taskNames.ai, plan.ai)}{/if}
    {#if plan.proof}{@render queue(taskNames.proof, plan.proof, true)}{/if}
    {#if plan.proof?.capped}<p>达到上限后，结果或步数可能仍未确定。</p>{/if}
  {/if}

  <div class="settings">
    {#if ratings.issue}
      <button class="minor" onclick={() => params.editAi('rating', 'method')}>选择评估方法<Icon name="adjust" size={14}/></button>
    {:else}
      <button class="minor" aria-label="调整计算上限" onclick={() => params.editAi('rating', 'budget')}>
        计算上限<Icon name="adjust" size={14}/>
      </button>
      <button class="minor" onclick={() => params.editAi('rating', 'automation')}>
        自动深入 · {auto === 'end' ? '终局后' : auto === 'paused' ? '暂停或终局' : '关闭'}<Icon name="adjust" size={14}/>
      </button>
    {/if}
  </div>
  {#if !ratings.issue}
    <div class="actions">
      {#if !pending && ratings.count < ratings.limit}
        <button onclick={() => ratings.start('branch')}>分析剩余步骤</button>
      {:else if !pending && plan.job && !ratings.idleEnabled}
        <button onclick={() => ratings.deepen('branch')}>深入本分支</button>
      {/if}
      {#if ratings.count}
        <button disabled={pending} title="按初评设置重估，保留已有证明" onclick={() => ratings.start('branch', true)}>重新估算本分支</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .progress { display: flex; flex-direction: column; flex: 1; color: var(--fg-2); font-size: var(--fs-xs); }
  .heading, .status, strong, h3, .scope, .breakdown, .settings { display: flex; align-items: center; gap: 7px; }
  .heading { min-height: 24px; margin-bottom: 10px; }
  .heading h3 { font-size: var(--fs-md); margin-right: auto; }
  .status { min-height: 42px; padding: 7px 10px; margin-bottom: 15px; background: var(--surface-2); border-radius: var(--r-md); }
  strong, h3 { font-weight: 600; color: var(--fg); font-size: var(--fs-sm); }
  .status strong { margin-right: auto; overflow-wrap: anywhere; min-width: 0; }
  .scope, h3, .settings { justify-content: space-between; }
  .scope, .settings { border-top: 1px solid var(--line); padding-top: 10px; }
  .scope { margin-bottom: 10px; }
  section { margin-bottom: 16px; }
  h3 { margin: 0; }
  h3 span { color: var(--fg-2); font-weight: 400; font-size: var(--fs-xs); }
  b { font-size: var(--fs-sm); color: var(--fg); }
  .track { position: relative; margin: 7px 0; height: 5px; background: var(--line); border-radius: 3px; overflow: hidden; }
  i {
    position: absolute; inset: 0; background: var(--accent); transform-origin: left;
    transition: transform var(--dur) var(--settle);
  }
  i.capped { background: var(--warn); }
  .breakdown { flex-wrap: wrap; gap: 3px 10px; }
  .warning { color: var(--warn); }
  .settings { flex-wrap: wrap; margin-top: auto; }
  .settings button { padding-inline: 0; }
  button { padding: 4px; font-size: inherit; gap: 5px; white-space: nowrap; flex: none; }
  .actions { display: flex; gap: 7px; flex-wrap: wrap; margin-top: 10px; }
  .actions button { flex: 1; min-height: 32px; justify-content: center; }
  p { color: var(--fg-2); margin: 0 0 12px; }
  section p { margin: 6px 0 0; }
</style>
