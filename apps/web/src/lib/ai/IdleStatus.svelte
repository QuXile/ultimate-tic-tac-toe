<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { slide } from 'svelte/transition';
  import { ratings } from './ratings.svelte';
  import { prefs } from '../prefs.svelte';
  import { idleGoal, idleGoals } from './ratingSettings';
  import { params } from '../params.svelte';
  import Icon from '../Icon.svelte';
  import AnalysisSignal from './AnalysisSignal.svelte';
  import type { Queue } from './idleAnalysis';

  let { shortcut = false }: { shortcut?: boolean } = $props();
  let open = $state(false);
  const plan = $derived(ratings.workload ?? (shortcut ? ratings.branchQueues : undefined));
  const canPause = $derived(ratings.workload?.job || ratings.idlePaused || ratings.idleError);
</script>

{#snippet progress(label: string, q: Queue, link: 'automation' | 'solver')}
  <div class="summary">
    {#if shortcut}
      <button class="minor" onclick={() => params.editAi('rating', link)} title={'设置' + label}>{label}<Icon name="adjust" size={14}/></button>
    {:else}<b>{label}</b>{/if}
    <span title={link === 'solver' ? idleGoals[idleGoal(prefs.rating)] : ratings.engine}>{link === 'solver' ? idleGoals[idleGoal(prefs.rating)] : ratings.engine}</span>
    <strong title="达到目标、稳定或已到上限的步骤">已处理 {q.done + q.stable + q.capped} / {q.total}</strong>
    <div class="meter" aria-hidden="true">
      <i style:width={100 * q.done / q.total + '%'}></i>
      <i class="stable" style:width={100 * q.stable / q.total + '%'}></i>
      <i class="capped" style:width={100 * q.capped / q.total + '%'}></i>
    </div>
    <div class="legend">
      <span>{link === 'solver' ? '达标' : '已证'} {q.done}</span>
      {#if link === 'automation'}<span class="stable">稳定 {q.stable}</span>{/if}
      <span class="capped">达上限 {q.capped}</span>
      <span class="pending">待算 {q.total - q.done - q.stable - q.capped}</span>
    </div>
  </div>
{/snippet}

{#if (shortcut || ratings.idleEnabled) && !ratings.permission}
  <section class={['continuation num', { shortcut }]} aria-label="续算任务">
    <div class="bar">
      <button class="minor activity" aria-expanded={open} onclick={() => open = !open} title="查看续算进度">
        <Icon name="down" size={14}/>
        <strong>{ratings.idleScope}</strong>
        <AnalysisSignal state={ratings.idleActivity.state}/>
        <span class="truncate" title={ratings.idleStatus}>{ratings.idleStatus}</span>
      </button>
      {#if canPause}
        <button class="minor" onclick={() => ratings.toggleIdle()} title={ratings.idlePaused ? '继续续算' : '暂停续算'}>
          <Icon name={ratings.idlePaused || ratings.idleError ? 'play' : 'pause'} size={13}/>
          {ratings.idleError ? '重试' : ratings.idlePaused ? '继续' : '暂停'}
        </button>
      {/if}
      {#if ratings.manual}
        <button class="minor" title="结束手动深入，恢复自动设置" aria-label="结束手动深入" onclick={() => ratings.endManual()}><Icon name="close" size={16}/></button>
      {/if}
      {#if shortcut}
        <button class="minor" aria-label="空闲续算设置" title="空闲续算设置" onclick={() => params.editAi('rating', 'automation')}><Icon name="adjust" size={16}/></button>
      {/if}
    </div>
    {#if open}
      <div class="progress" transition:slide={{ duration: prefersReducedMotion.current ? 0 : 160 }}>
        {#if !plan?.empty && (plan?.ai || plan?.proof)}
          {#if plan.ai}{@render progress('AI 深入搜索', plan.ai, 'automation')}{/if}
          {#if plan.proof}{@render progress('精确求解', plan.proof, 'solver')}{/if}
          {#if !ratings.idleEnabled}<small>按本分支已初评的步骤统计。</small>{/if}
        {:else}
          <small>{plan?.empty ? '初评后才能继续分析。' : '可在空闲续算设置中选择任务。'}</small>
        {/if}
      </div>
    {/if}
    {#if ratings.idleError}<p class="tone-error">{ratings.idleError}</p>{/if}
  </section>
{/if}

<style>
  .continuation {
    flex: none; font-size: var(--fs-sm); background: var(--surface-2); padding-inline: 8px; border-radius: var(--r-sm);
    max-height: 34dvh; overflow-y: auto;
  }
  .shortcut { padding-inline: var(--pad); border-radius: 0; border-top: 1px solid var(--line); }
  .bar, .bar button { display: flex; align-items: center; gap: 5px; }
  .bar { min-height: 40px; }
  button { flex: none; font-size: inherit; }
  .bar .activity { flex: 1; min-width: 0; justify-content: flex-start; gap: 10px; text-align: left; margin-left: -5px; }
  .activity strong { flex: none; }
  .activity :global(.chevron) { transition: transform var(--dur); }
  .activity[aria-expanded="false"] :global(.chevron) { transform: rotate(-90deg); }
  .activity span { font-weight: 400; }
  span, small { color: var(--fg-2); }
  .progress { display: grid; gap: 10px; padding: 8px 0 12px; border-top: 1px solid var(--line); }
  .summary { display: grid; grid-template-columns: auto 1fr auto; gap: 5px 9px; align-items: center; }
  .summary button { padding: 0; min-height: 22px; }
  .summary > span { font-size: var(--fs-xs); min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meter, .legend { display: flex; grid-column: 1 / -1; }
  .meter { overflow: hidden; border-radius: 3px; height: 5px; background: var(--line); }
  .meter i, .legend span::before { background: var(--color, var(--accent)); }
  .meter i { transition: width var(--dur); }
  .stable { --color: var(--mark-0); }
  .capped { --color: var(--fg-3); }
  .pending { --color: var(--line); }
  .legend { gap: 4px 12px; flex-wrap: wrap; }
  .legend span { display: flex; align-items: center; gap: 4px; }
  .legend span::before { content: ''; width: 7px; height: 7px; border-radius: 2px; }
  .legend, small { font-size: var(--fs-xs); }
  @container (max-width: 420px) {
    .bar, .bar .activity { gap: 5px; }
    .continuation { font-size: var(--fs-xs); }
    .bar button { padding-inline: 3px; }
    .legend { column-gap: 8px; }
    .summary { gap: 4px 6px; }
    .summary > span { font-size: 11px; }
  }
</style>
