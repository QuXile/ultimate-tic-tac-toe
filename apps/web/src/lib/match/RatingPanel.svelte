<script lang="ts">
  import { ratings } from '../ai/ratings.svelte';
  import MoveComparison from './MoveComparison.svelte';
  import AnalysisTasks from './AnalysisTasks.svelte';
  import EmptyMoves from './EmptyMoves.svelte';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import RateBar from '../RateBar.svelte';
  import MissingMark from './MissingMark.svelte';
  import RatingReadings from './RatingReadings.svelte';
  import RatingGuide from './RatingGuide.svelte';
  import RatingChoices from './RatingChoices.svelte';
  import BranchStats from './BranchStats.svelte';
  import SideDetail from '../SideDetail.svelte';
  import { analysis as view } from './analysisView.svelte';
  import { aiReading, consequence, resultText } from './ratingText';
  import { solved } from './marks';

  const step = $derived(view.step);
  const entry = $derived(view.entry);
  const selected = $derived(view.selected);
  const record = $derived(ratings.record(step));
  const total = $derived(ratings.limit);
  const complete = $derived(ratings.count === total && total > 0);
  const raw = $derived(prefs.rating);
  const status = $derived(ratings.paused ? '分析已暂停' : ratings.waitingFor || (ratings.advising && ratings.pending ? '优先分析当前落点' :
    ratings.pending ? '分析第 ' + ratings.step + ' 步' : complete ? '本分支初评完毕' : '本分支初评'));
  const issue = $derived(ratings.issue || ratings.error || ratings.idleError);
  const notice = $derived.by(() => {
    if (!record) return '';
    if (record.pendingChange === 'method') return '分析方法已变，保留已有证明，等待重新估算。';
    if (record.pendingChange === 'proof') return '求解上限已提高，只补求解，已有估分继续使用。';
    if (record.pendingChange === 'limit') return '初评设置已变，当前显示上次结果。新一轮完成后更新。';
    if (record.empty) return record.raw.estimateStop
      ? '时限内未算完一轮，暂无可比较的结果。可增加用时后重试。' : '未取得估分或证明，可重新分析。';
    if (record.needsSteps) return '求解目标已提高，可只补算步数，已有估分继续使用。';
    if (record.keptEstimate) return (record.retryStop === 'time' ? '重算到达时限' : '重算未完成复查') + '，沿用上次估分，已合入新增证明。';
    return '';
  });

  const label = $derived(entry && (consequence(entry, entry.analysis) ||
    (solved(entry.actual) ? resultText(entry.actual, false, false) : entry.ai ? 'AI ' + aiReading(entry) : aiReading(entry))));
  const estimateNote = $derived(entry && solved(entry.actual) && (
    entry.aiReason === 'flat' ? 'AI 同分，未评级' :
    entry.aiReason === 'shallow' || entry.aiReason === 'incomplete' ? 'AI 估分未完成' : ''));

  $effect.pre(() => {
    void view.location;
    void game.reselected;
    view.pin();
  });
  $effect.pre(() => {
    if (params.panel !== 'analysis') view.hover();
    if (!step) {
      params.forgetDetail('analysisStats');
      params.forgetDetail('comparison');
    }
    if (!total) params.forgetDetail('calculation');
  });
</script>

<svelte:window onkeydown={event => view.resetComparison(event)}/>
<section class="analysis num" aria-label="着法分析">
  <header>
    {#if view.row}
      <h2 title={'第 ' + step + ' 步 · 实着 ' + view.row.text + (label ? ' · ' + label : '')}>
        <Mark player={view.row.player} hollow={view.row.hollow} inline/>
        <span class="step">第 {step} 步</span>
        <span class={['verdict', { bad: !!entry?.loss, good: entry?.loss === 0 }]}>{label || view.row.text}</span>
        {#if estimateNote}<span class="estimate">{estimateNote}</span>{/if}
        {#if !selected && ratings.estimating(step)}
          <span class="symbols" role="img" aria-label="AI 估分中"><MissingMark active/></span>
        {/if}
      </h2>
    {:else}
      <h2><Icon name={game.track.max ? 'rating' : 'history'} size={18}/>{total ? '开局' : '着法分析'}</h2>
    {/if}
    <div class="tools">
      <SideDetail name="ratingGuide" title="评级与求解图例" icon="info" width={680} alignTop>
        {#snippet trigger(props)}
          <button class="minor tool" aria-label="评级与求解图例" title="评级与求解图例" {...props}><Icon name="info"/></button>
        {/snippet}
        <RatingGuide/>
      </SideDetail>
      {#if step}
        <SideDetail name="analysisStats" title="分支统计" icon="chart" width={680} alignTop>
          {#snippet trigger(props)}
            <button class="minor tool" aria-label="分支统计" title="分支统计" {...props}><Icon name="chart"/></button>
          {/snippet}
          <BranchStats/>
        </SideDetail>
      {/if}
      <button class="minor tool" aria-label="着法分析设置" title="局面分析设置" onclick={() => params.editAi('rating')}>
        <Icon name="adjust"/>
      </button>
    </div>
  </header>
  {#if !total}
    <div class="blank scroll-y">
      {#if ratings.rate?.ready && game.track.max}
        <div class="fallback">当前局面<RateBar rate={ratings.rate}/></div>
      {/if}
      {#if ratings.permission}
        <strong><Icon name="lock" size={17}/>分析受限</strong><p>{ratings.permission}</p>
      {:else if !game.track.max}
        <EmptyMoves/>
        {#if !game.shared}<button class="minor" onclick={() => params.openPanel('saves')}>打开存档<Icon name="arrow" size={14}/></button>{/if}
      {:else if ratings.hidden}
        <strong>{raw['visibility'] === 'off' ? '已关闭评级' : '终局后显示分析'}</strong>
        <p>提前查看会显示已走着法和其他落点的优劣。</p>
        <button class="primary" onclick={() => ratings.revealForGame()}>仅本局显示</button>
        <button class="minor" onclick={() => prefs.setRating({ visibility: 'always' })}>以后也显示</button>
      {:else}
        <strong>回看开局</strong><p>从下方棋谱中选择要分析的落子。</p>
      {/if}
    </div>
  {:else}
    {#if step}
      <SideDetail name="comparison" title={'第 ' + step + ' 步 · 着法对比'} icon="swap" width={456} alignTop>
        {#snippet trigger(props, pinned)}
          {#if entry && selected}
            <RatingReadings notice={issue || notice} trigger={props}/>
          {:else if pinned}
            <button class="minor pending" {...props}>着法对比 · 等待初评<Icon name="chevronLeft" size={14}/></button>
          {/if}
        {/snippet}
        {#if entry && selected}
          {#if notice}<p class="warning">{notice}</p>{/if}
          <MoveComparison/>
        {:else}
          <p class="section-note">{issue || notice || '本步初评完成后将显示着法对比。'}</p>
        {/if}
      </SideDetail>
    {/if}
    {#if entry && selected}
      <RatingChoices/>
    {:else}
      <div class="blank scroll-y">
        {#if ratings.rates[step ? step - 1 : 0]?.ready}
          <div class="fallback">{step ? '落子前' : '开局'}<RateBar rate={ratings.rates[step ? step - 1 : 0]!}/></div>
        {/if}
        {#if !step}
          <strong>正在回看开局</strong>
          <p>从棋谱中选择落子，查看这一手的估分与求解结果。</p>
        {:else}
          <strong>{ratings.waiting(step) ? ratings.paused ? '初评已暂停' : status : '第 ' + step + ' 步待分析'}</strong>
          <p class={{ warning: issue || notice }}>{issue || notice || (ratings.waiting(step) ? '整轮完成后显示所有候选的估分。' : '可单独分析这一手，也可以分析整个分支。')}</p>
        {/if}
      </div>
    {/if}
    <AnalysisTasks notice={notice}/>
  {/if}
</section>

<style>
  .analysis {
    --pad: var(--panel-x);
    display: flex; flex-direction: column; min-height: 0; min-width: 0;
    font-size: var(--fs-xs); color: var(--fg-2);
  }
  header, h2, .tools, strong { display: flex; align-items: center; gap: 6px; min-width: 0; }
  header { padding: 9px var(--pad) 7px; flex: none; }
  h2 { font-weight: 650; color: var(--fg); margin: 0; font-size: 16px; }
  .section-note { margin: 0; }
  .pending { margin-inline: var(--pad); align-self: flex-start; font-size: inherit; }
  .tools { margin-left: auto; margin-right: -6px; flex: none; gap: 1px; }
  .tool { justify-content: center; color: var(--fg-2); width: 32px; height: 30px; padding: 0; }

  .step { flex: none; font-size: 13px; font-weight: 500; color: var(--fg-2); }
  .estimate { white-space: nowrap; color: var(--fg-2); font-weight: 450; font-size: var(--fs-xs); }
  .verdict { line-height: 1.2; text-wrap: balance; }
  .good { color: var(--accent-strong); }
  .bad { color: var(--danger); }
  .tool[aria-expanded=true] { color: var(--accent-strong); background: var(--accent-soft); }
  .blank { flex: 1; min-height: 0; padding: 0 var(--pad) 12px; }
  .blank { display: flex; flex-direction: column; justify-content: safe center; align-items: center; text-align: center; gap: 6px; }
  .blank strong { color: var(--fg); font-size: 15px; }
  .blank p { max-width: 26em; margin: 0; font-size: var(--fs-sm); }
  .blank button { padding: 5px 9px; font-size: 13px; }
  .warning { color: var(--warn); overflow-wrap: anywhere; margin: 0 0 10px; }
  .symbols { flex: none; display: inline-flex; }
  .fallback { display: grid; gap: 5px; width: min(100%, 340px); margin-bottom: 6px; }
  @container (max-width: 428px) {
    .symbols { display: none; }
  }
  @container (max-width: 390px) {
    .analysis { --pad: 12px; }
    h2 { font-size: 15px; gap: 4px; }
    .tool { width: 28px; }
    .estimate { font-size: 11px; }
  }
  @container (max-width: 350px) {
    h2 { font-size: 14px; gap: 3px; }
    .tool { width: 26px; }
    h2 { flex-wrap: wrap; row-gap: 0; }
  }
  @container (max-width: 310px) {
    .analysis { --pad: 9px; font-size: 11px; }
    h2 { font-size: 13px; }
  }
  @container (height < 364px) {
    header { padding-block: 5px; }
  }
  @container (height < 290px) {
    header { padding-block: 2px; }
  }
  @media (max-width: 740px) {
    /* 窄屏在候选表前提供常用操作。 */
    .analysis > :global(.choices) { order: 1; }
  }
</style>
