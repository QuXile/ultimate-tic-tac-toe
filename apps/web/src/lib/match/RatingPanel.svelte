<script lang="ts">
  import { formatCount, formatElapsed } from '@uttt/core';
  import { ratings, type RatedStep } from '../ai/ratings.svelte';
  import { solverInfo, timeLabel } from '../ai/ratingSettings';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import RatingMark from './RatingMark.svelte';
  import { lossText, points } from './ratingText';
  import StepNavigator from './StepNavigator.svelte';
  import RatingGuide from './RatingGuide.svelte';
  import RatingChoices from './RatingChoices.svelte';

  let body: HTMLDivElement;
  let overview = $state(true);
  const step = $derived(ratings.selected);
  const entry = $derived(ratings.entries[step - 1]);
  const total = $derived(ratings.limit);
  const raw = $derived(prefs.rating);
  const features = $derived(solverInfo(entry?.analysis.features ?? 0).filter(f => f.active).map(f => f.name));
  const search = $derived.by(() => {
    if (!entry) return '';
    const { units, weakUnits } = entry.analysis;
    const steps: string[] = [];
    const partial = entry.analysis.choices.some(c => c.first !== undefined && c.second === undefined);
    if (raw['engine'] === 'mcts') {
      if (weakUnits) steps.push('初看 ' + formatCount(weakUnits) + ' 次');
      if (units) steps.push('复查 ' + (partial ? formatCount(units) + ' 次' : formatCount(units / 2) + ' 次 × 2'));
      if (entry.actual.rawRates) steps.push('已校准');
    } else if (entry.actual.estimate !== undefined || entry.actual.weak !== undefined) {
      steps.push('直接预测');
      if (units) {
        steps.push('复查上限 ' + (!partial ? Math.floor(units / 2) + '、' : '') + units + ' 次访问');
      } else if (!entry.exact && raw['mode'] === 'puct') steps.push('引导搜索未完成');
    }
    return steps.join(' · ');
  });
  function trackColor(rating?: RatedStep) {
    if (!rating || rating.grade === 'unrated') return 'var(--unrated)';
    return rating.exact ? 'var(--proven)' : 'var(--estimate)';
  }

  const progress = $derived.by(() => {
    const entries = ratings.entries;
    let color = trackColor(entries[0]);
    const stops = [color];
    for (let i = 1; i < entries.length; i++) {
      const next = trackColor(entries[i]);
      if (next === color) continue;
      const boundary = ' ' + 100 * (i - .5) / (entries.length - 1) + '%';
      stops.push(color + boundary);
      color = next;
      stops.push(color + boundary);
    }
    return 'linear-gradient(to right, ' + stops.join(', ') + ', ' + color + ')';
  });
  const complete = $derived(ratings.count === total && total > 0);
  const status = $derived(ratings.paused ? '分析已暂停' : ratings.advising && ratings.pending ? '优先分析当前落点' :
    ratings.pending ? '分析第 ' + ratings.step + ' 步' : complete ? '本分支分析完毕' : '本分支');
  const stats = $derived(([0, 1] as const).map(player => ({ player, ...ratings.summary(player, step) })));

  function showLoss(step: number) {
    ratings.select(step);
    body.scrollTop = 0;
  }

  function jump() {
    params.detail = null;
    game.setPosition(step);
  }
</script>

<div class="analysis num">
  {#if total}
    <nav aria-label="浏览着法分析" style:--track-dot={entry && entry.grade !== 'unrated' ? trackColor(entry) : 'var(--fg-3)'}>
      <div class="status" title={status}>
        <span class={{ complete: complete && !ratings.pending }} role="status">
          {#if complete && !ratings.pending}<Icon name="check" size={14}/>{/if}
          {#if ratings.pending && complete}
            {ratings.paused ? '已暂停' : '更新中'} · 余 {ratings.pending} 步
          {:else}
            {ratings.paused ? '已暂停' : ratings.pending ? '分析中' : '已分析'} {ratings.count} / {total}
          {/if}
        </span>
        <span class="key" title="未评包含尚未分析和评级未定。已证表示实着与最优结果均已证明。"><i></i>未评<i></i>估计<i></i>已证</span>
      </div>
      <StepNavigator value={step} min={1} max={total} onselect={step => ratings.select(step)}
        previous="查看上一步评级" next="查看下一步评级" label="查看评级步数"
        title="灰色表示未评或未定，金色表示估计，青色表示评级已证。切换步骤不会移动棋盘。"
        detail={!entry ? '未分析' : entry.grade === 'unrated' ? '评级未定' : entry.exact ? '评级已证' : '估计评级'}>
        {#snippet track()}<span class="fill" style:background={progress}></span>{/snippet}
      </StepNavigator>
      <button class="minor jump" onclick={jump} title="回看到第 {step} 步">回看<Icon name="arrow" size={14}/></button>
    </nav>
  {/if}

  <div class="body scroll-y" bind:this={body}>
    {#if !total}
      <div class="empty">
        {#if ratings.permission}
          <p>{ratings.permission}</p>
        {:else if !game.track.max}
          <p>有落子后，可以分析其中一步或整条分支。</p>
        {:else if ratings.hidden}
          <p>{raw['auto'] === 'each' ? '已开启逐手分析，评级将在终局后显示。' : '评级将在终局后开放。'}提前查看会显示其他可选落点的优劣。</p>
          <button onclick={() => prefs.setRating({ live: true })}>允许对局中显示评级</button>
        {:else}
          <p>当前回看位置还没有可分析的落子。</p>
        {/if}
      </div>
    {:else}
      {#key step}
        <RatingChoices {step} {entry} bind:overview/>
      {/key}
      {#if ratings.issue || ratings.error}
        <p class="tone-error" role="alert">{ratings.issue || ratings.error}</p>
      {/if}

      <details>
        <summary>
          <Icon name="down" size={15}/>本步计算
          <span>{entry ? formatElapsed(entry.analysis.elapsedMs) + ' · 已证 ' + entry.analysis.proved + ' / ' + entry.choices.length + ' 个落点'
            : ratings.waiting(step) ? '等待结果' : '尚未分析'}</span>
        </summary>
        {#if entry}
          <dl>
            <dt>初看与复查</dt><dd>{search || '无需估算'}</dd>
            <dt>终局求解</dt><dd>{entry.analysis.nodes ? formatCount(entry.analysis.nodes) + ' 个节点' : '未搜索'}</dd>
            {#if entry.analysis.nodes}
              <dt>启用优化</dt><dd>α–β 剪枝{features.length ? ' · ' + features.join(' · ') : ''}
                {#if entry.analysis.searched && entry.analysis.searched < entry.choices.length}
                  · 对称合并后搜索 {entry.analysis.searched} 个落点
                {/if}
              </dd>
            {/if}
          </dl>
        {:else}
          <p>可以单独分析第 {step} 步，也可以一次分析本分支的全部落子。</p>
        {/if}
      </details>

      <details>
        <summary>
          <Icon name="down" size={15}/>分支统计<small>至第 {step} 步</small>
          <span class="averages">平均损失{#each stats as stat}<Mark player={stat.player} inline/>{points(stat.average)}{/each}</span>
        </summary>
        <div class="stats">
          <div class="heading"><span>棋手</span><span>已分析</span><span>计分</span><span>已证</span><span>平均损失</span><span>最大损失</span></div>
          {#each stats as stat}
            <div>
              <span><Mark player={stat.player} inline/></span>
              <span>{stat.analyzed}</span><span>{stat.count}</span><span>{stat.exact}</span>
              <span>{points(stat.average)}</span>
              {#if stat.turn}
                <button class="minor" title={'查看第 ' + stat.turn + ' 步'} onclick={() => showLoss(stat.turn)}>
                  {lossText(stat.highest)}<Icon name="arrow" size={13}/>
                </button>
              {:else}
                <span>{stat.count ? '0.0' : '—'}</span>
              {/if}
            </div>
          {/each}
        </div>
        <p>统计本分支第 1 至 {step} 步。点击最大损失查看对应着法。强制、同结果和未定的着法不计入平均损失。</p>
      </details>
    {/if}

    <details>
      <summary>
        <Icon name="down" size={15}/>评级图例
        <span><RatingMark grade="best" exact={false} size={16}/>估计<RatingMark grade="best" exact size={16}/>已证</span>
      </summary>
      <RatingGuide/>
    </details>
  </div>

  <footer>
    <div class="shortcuts">
      <button class="minor" aria-label="着法分析设置" title="调整着法评级" onclick={() => params.editAi('rating', 'marks')}>
        <Icon name="adjust" size={17}/>
      </button>
      <button class="minor method" title={'分析方法 · ' + ratings.engine} onclick={() => params.editAi('rating', 'method')}>
        <strong class="truncate">{ratings.engine}</strong>
      </button>
      <button class="minor budget" title="调整用时与求解" onclick={() => params.editAi('rating', 'budget')}>
        {timeLabel(raw)}
      </button>
    </div>
    {#if ratings.pending}
      <button onclick={() => ratings.stop()}>取消分析</button>
      <button class="primary" onclick={() => ratings.pause()}>
        <Icon name={ratings.paused ? 'play' : 'pause'} size={14}/>{ratings.paused ? '继续分析' : '暂停分析'}
      </button>
    {:else if total}
      <button disabled={!!ratings.issue} onclick={() => ratings.start(step)}>{entry ? '重评本步' : '分析本步'}</button>
      <button class="primary" disabled={!!ratings.issue} onclick={() => ratings.start('branch')}>
        {complete ? '重评本分支' : ratings.count ? '分析剩余步骤' : '分析本分支'}
      </button>
    {/if}
  </footer>
</div>

<style>
  .analysis {
    --pad: 16px;
    --unrated: var(--line-strong);
    --estimate: #c89830;
    --proven: var(--accent);
    display: flex; flex-direction: column; min-height: 0; font-size: var(--fs-sm);
  }
  :global(.dark) .analysis { --estimate: #edbd52; }
  nav, .status > span, summary, summary span, footer, footer button { display: flex; align-items: center; }
  nav, footer { flex: none; padding: 10px var(--pad); gap: 8px; }
  nav { border-bottom: 1px solid var(--line); background: var(--surface-2); }
  .status {
    flex: none; width: 130px; color: var(--fg-2); line-height: 1.3;
    border-right: 1px solid var(--line-strong); padding-right: 10px; white-space: nowrap;
  }
  .status > span { justify-content: center; gap: 4px; }
  .status .key { font-size: 11px; gap: 3px; margin-top: 2px; }
  .key i { width: 7px; height: 7px; border-radius: 2px; background: var(--unrated); }
  .key i:nth-child(2) { background: var(--estimate); margin-left: 4px; }
  .key i:last-child { background: var(--proven); margin-left: 4px; }
  .complete { color: var(--accent-strong); }
  .fill { flex: 1; }
  .jump { font-size: var(--fs-sm); }
  .body { padding-inline: var(--pad); overflow-anchor: none; }
  .empty { display: grid; gap: 12px; justify-items: start; padding-block: 18px; }
  p { color: var(--fg-2); margin: 0; }
  .tone-error { color: var(--danger); margin-bottom: 12px; }
  details { border-top: 1px solid var(--line); }
  summary {
    cursor: pointer; list-style: none; gap: 7px; min-height: 42px; font-size: var(--fs-md);
    font-weight: 600; color: var(--fg); transition: color var(--dur);
  }
  summary::-webkit-details-marker { display: none; }
  summary:hover, details[open] summary { color: var(--accent-strong); }
  summary > :global(.chevron) { transition: transform var(--dur) var(--settle); }
  details:not([open]) summary > :global(.chevron) { transform: rotate(-90deg); }
  summary small { font-size: var(--fs-xs); font-weight: 400; color: var(--fg-3); white-space: nowrap; }
  summary span {
    flex: none; margin-left: auto; font-size: var(--fs-xs); font-weight: 400;
    color: var(--fg-2); gap: 6px;
  }
  summary span :global(svg) { margin-left: 6px; }
  details::details-content {
    block-size: 0; overflow: hidden; opacity: 0; interpolate-size: allow-keywords;
    transition: block-size var(--reveal) var(--settle), opacity var(--dur), content-visibility var(--reveal) allow-discrete;
  }
  details[open]::details-content { block-size: auto; opacity: 1; }
  details p { margin: 6px 0 14px; font-size: var(--fs-xs); color: var(--fg-3); }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 7px 16px; margin: 2px 0 14px; }
  dt { color: var(--fg-3); }
  dd { margin: 0; text-align: right; }
  .stats > div {
    display: grid; grid-template-columns: .8fr 1fr .8fr .8fr 1.3fr 1.5fr; align-items: center;
    justify-items: end; padding-inline: 8px; height: 32px; border-bottom: 1px solid var(--line);
  }
  .stats > div > :first-child { justify-self: start; }
  .stats .heading { font-size: var(--fs-xs); background: var(--surface-2); color: var(--fg-2); }
  .stats button { margin-right: -3px; padding-inline: 3px; font-size: inherit; }
  footer { border-top: 1px solid var(--line); }
  footer button { justify-content: center; white-space: nowrap; gap: 5px; height: 34px; }
  footer .primary { width: 111px; }
  .shortcuts {
    display: flex; align-items: center; min-width: 0; margin-right: auto; margin-left: -5px;
  }
  .shortcuts button { font-size: var(--fs-sm); padding-inline: 5px; }
  .method { min-width: 0; }
  .budget { color: var(--fg-2); font-weight: 400; }
  @container (max-width: 530px) {
    .analysis { --pad: 12px; }
    nav, footer { gap: 4px; padding-block: 8px; }
    footer button { padding: 6px 9px; }
    footer .primary { width: 99px; }
    nav { flex-wrap: wrap; }
    .status {
      display: flex; flex: 1 1 100%; justify-content: space-between;
      padding-right: 0; border: 0; font-size: var(--fs-xs);
    }
    .status .key { margin: 0; }
    .shortcuts button { font-size: var(--fs-xs); padding-inline: 4px; }
    .stats > div { font-size: var(--fs-xs); }
  }
  @container (max-width: 420px) {
    .analysis { --pad: 10px; }
    footer { flex-wrap: wrap; }
    .shortcuts { flex: 1 1 100%; }
    .shortcuts .budget { margin-left: auto; }
    footer > button { flex: 1; }
    summary small { font-size: 11px; }
    .jump :global(svg) { display: none; }
    summary { font-size: var(--fs-sm); }
    summary span { gap: 3px; }
    .stats > div { padding-inline: 3px; }
    .stats .heading { font-size: 11px; }
  }
  @container (max-width: 378px) {
    .averages { display: none; }
    .stats > div { grid-template-columns: .8fr 1.1fr .8fr .8fr 1.3fr 1.5fr; }
    footer button { padding: 6px; font-size: var(--fs-xs); }
    .stats button { margin: 0; padding: 2px 0; }
  }
</style>
