<script lang="ts">
  import { sentence } from '../uiText';
  import { untrack } from 'svelte';
  import { locator } from './locator.svelte';
  import { ratings } from '../ai/ratings.svelte';
  import MoveComparison from './MoveComparison.svelte';
  import AnalysisTasks from './AnalysisTasks.svelte';
  import PanelState from '../PanelState.svelte';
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
  import { aiReading, consequence } from './ratingText';
  import { resultCodes, resultNames, solved } from './marks';

  const step = $derived(view.step);
  const entry = $derived(view.entry);
  const selected = $derived(view.selected);
  const comparing = $derived(!!selected && view.chosen !== view.played);
  const record = $derived(ratings.record(step));
  const total = $derived(ratings.limit);
  const raw = $derived(prefs.rating);
  const fallbackRate = $derived(total ? ratings.rates[Math.max(0, step - 1)] : game.track.max ? ratings.rate : undefined);
  const status = $derived(ratings.activity.state === 'error' ? '计算出错' : ratings.activity.text);
  const issue = $derived(sentence(ratings.issue || ratings.error || ratings.idleError));
  const notice = $derived.by(() => {
    if (!record) return '';
    if (record.pendingChange === 'method') return '方法已变，待重估。已有证明保留。';
    if (record.pendingChange === 'proof') return '上限已提高，待补算。';
    if (record.pendingChange === 'limit') return '初评设置已变，暂显示上次结果。';
    if (record.empty) return record.raw.estimateStop
      ? '初评超时，请增加用时后重试。' : '无估分或证明，请重试。';
    if (record.needsSteps) return '目标已提高，可补算步数。';
    if (record.keptEstimate) return (record.retryStop === 'time' ? '重算到达时限' : '复查未完成') + '，沿用原估分，更新证明。';
    return '';
  });

  const impact = $derived(entry && consequence(entry, entry.analysis));
  const result = $derived(entry && solved(entry.actual));
  const label = $derived(entry && (impact ||
    (result ? resultNames[result] : (entry.ai ? 'AI ' : '') + aiReading(entry, prefs.rating))));
  const estimateNote = $derived(entry && result && (
    entry.aiReason === 'flat' ? 'AI 同分，未评级' :
    entry.aiReason === 'shallow' || entry.aiReason === 'incomplete' ? 'AI 估分未完成' : ''));

  $effect.pre(() => {
    void view.location;
    void game.reselected;
    view.pin(untrack(() => locator.takeCandidate()));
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
  <SideDetail name="comparison" title={'第 ' + step + ' 步 · 着法对比'} icon="swap" width={456}>
    {#snippet trigger(props, pinned, secondary)}
      <header>
        {#if view.row}
          <h2 title={'第 ' + step + ' 步 · 实着 ' + view.row.text + (label ? ' · ' + label : '')}>
            <Mark player={view.row.player} hollow={view.row.hollow} inline/>
            <span class="step">第 {step} 步</span>
            {#if comparing}
              <span class="sr-only">实着 · {label || view.row.text}</span>
            {:else}
              <span class={['verdict', { bad: !!entry?.loss, good: entry?.loss === 0 }]}>
                {#if !impact && result}
                  <span class="sr-only">{label}</span><span aria-hidden="true">{resultCodes[result]}</span>
                {:else}{label || view.row.text}{/if}
              </span>
              {#if estimateNote}<span class="estimate">{estimateNote}</span>{/if}
            {/if}
            {#if !selected && ratings.estimating(step)}
              <span class="symbols" role="img" aria-label="AI 估分中"><MissingMark active/></span>
            {/if}
          </h2>
          {#if comparing}
            <div class="compare-actions">
              <button class="minor" onclick={() => view.pin()}>返回实着</button>
              {#if !game.liveTrial}
                <button class="minor" disabled={!game.canSpeculate} aria-label="试走这步"
                  title={game.canSpeculate ? '在临时分支试走' + view.label(view.chosen) : game.speculateTitle}
                  onclick={() => ratings.tryInstead(view.step, view.chosen)}>
                  <Icon name="trial" size={14}/>试走
                </button>
              {/if}
            </div>
          {/if}
        {:else}
          <h2><Icon name={game.track.max ? 'rating' : 'history'} size={18}/>{total ? '开局' : '着法分析'}</h2>
        {/if}
        <div class="tools">
          {#if step && (entry && selected || pinned)}
            <button class="minor tool" aria-label="着法对比" title="着法对比" {...props}><Icon name="swap"/></button>
          {/if}
          <SideDetail name="ratingGuide" title="评级与求解图例" icon="info" width={680} placement="workspace">
            {#snippet trigger(props)}
              <button class="minor tool" aria-label="评级与求解图例" title="评级与求解图例" {...props}><Icon name="info"/></button>
            {/snippet}
            <RatingGuide/>
          </SideDetail>
          {#if step}
            <SideDetail name="analysisStats" title="分支统计" icon="chart" width={680} placement="workspace">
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
      {#if step && entry && selected}
        <RatingReadings notice={issue || notice} trigger={secondary}/>
      {/if}
    {/snippet}
    {#if issue || notice}<p class="tone-warning">{issue || notice}</p>{/if}
    {#if entry && selected}
      <MoveComparison/>
    {:else if !issue && !notice}
      <p class="section-note">等待本步初评。</p>
    {/if}
  </SideDetail>
  {#if total && entry && selected}
    <RatingChoices/>
  {:else}
    <div class="blank scroll-y">
      {#if fallbackRate?.ready}
        <div class="fallback">{!total ? '当前局面' : step ? '落子前' : '开局'}<RateBar rate={fallbackRate}/></div>
      {/if}
      {#if !total && ratings.permission}
        <PanelState icon="lock" title="分析受限" detail={ratings.permission}/>
      {:else if !game.track.max}
        <PanelState icon="rating" title="落子后可查看分析">
          {#if !game.shared}<button class="minor" onclick={() => params.openPanel('saves')}>打开存档<Icon name="arrow" size={14}/></button>{/if}
        </PanelState>
      {:else if !total && ratings.hidden}
        <PanelState icon="eyeOff" title={raw['visibility'] === 'off' ? '已关闭评级' : '终局后显示分析'}
          detail="提前查看会透露其他落点的优劣。">
          <button onclick={() => ratings.revealForGame()}>仅本局显示</button>
          <button class="minor" onclick={() => prefs.setRating({ visibility: 'always' })}>以后也显示</button>
        </PanelState>
      {:else if !total || !step}
        <PanelState icon="history" title="请在棋谱中选择着法" compact/>
      {:else}
        <strong>{ratings.waiting(step) ? status : '第 ' + step + ' 步待分析'}</strong>
        {#if issue || notice}<p class="tone-warning">{issue || notice}</p>{/if}
      {/if}
    </div>
  {/if}
  {#if total}<AnalysisTasks {notice}/>{/if}
</section>

<style>
  .analysis {
    --pad: var(--panel-x);
    display: flex; flex-direction: column; min-height: 0; min-width: 0;
    font-size: var(--fs-xs); color: var(--fg-2);
  }
  header, h2, .tools, strong, .compare-actions { display: flex; align-items: center; gap: 6px; min-width: 0; }
  header { padding: 9px var(--pad) 7px; flex: none; }
  h2 { font-weight: 650; color: var(--fg); margin: 0; font-size: 16px; }
  .section-note { margin: 0; }
  .tools { margin-left: auto; margin-right: -6px; flex: none; gap: 1px; }
  .compare-actions { flex: none; gap: 2px; }
  .compare-actions button { min-height: 28px; padding: 3px 7px; }
  .tool { justify-content: center; color: var(--fg-2); width: 32px; height: 30px; padding: 0; }

  .step { flex: none; font-size: var(--fs-sm); font-weight: 500; color: var(--fg-2); }
  .estimate { text-wrap: balance; min-width: 4em; color: var(--fg-2); font-weight: 450; font-size: var(--fs-xs); }
  .verdict { line-height: 1.2; text-wrap: balance; }
  .good { color: var(--accent-strong); }
  .bad { color: var(--danger); }
  .tool[aria-expanded=true] { color: var(--accent-strong); background: var(--accent-soft); }
  .blank { flex: 1; min-height: 0; padding: 0 var(--pad) 12px;
    display: flex; flex-direction: column; justify-content: safe center; align-items: center; text-align: center; gap: 6px; }
  .blank strong { color: var(--fg); font-size: var(--fs-title); }
  .blank p { max-width: 26em; margin: 0; font-size: var(--fs-sm); }
  .blank button { padding: 5px 9px; }
  .tone-warning { margin-bottom: 10px; }
  .symbols { flex: none; display: inline-flex; }
  .fallback { display: grid; gap: 5px; width: min(100%, 340px); margin-bottom: 6px; }
  @container (max-width: 428px) {
    .symbols { display: none; }
  }
  @container (max-width: 390px) {
    .analysis { --pad: 12px; }
    h2 { font-size: var(--fs-title); gap: 4px; }
    .tool { width: 28px; }
    .compare-actions button { padding-inline: 4px; }
    .estimate { font-size: var(--fs-dense); }
  }
  @container (max-width: 350px) {
    header { gap: 3px; }
    h2 { font-size: var(--fs-md); gap: 3px; }
    .tool { width: 26px; }
    h2 { flex-wrap: wrap; row-gap: 0; }
  }
  @container (max-width: 310px) {
    .compare-actions button { font-size: var(--fs-dense); }
    .compare-actions :global(svg) { display: none; }
    .analysis { --pad: 9px; font-size: var(--fs-dense); }
    h2 { font-size: var(--fs-sm); }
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
