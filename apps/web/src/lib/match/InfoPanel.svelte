<script lang="ts">
  import { predictionLabel, winRateView } from '../decide/rate';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { saves } from '../saves/saves.svelte';
  import RateBar from '../RateBar.svelte';
  import Mark from '../Mark.svelte';
  import Icon from '../Icon.svelte';
  import SwapSeats from './SwapSeats.svelte';
  import SeatButton from './SeatButton.svelte';
  import SeatDetail from './SeatDetail.svelte';
  import SideDetail from '../SideDetail.svelte';
  import { playerName } from '../settings/format';

  const room = game.room;
  const status = $derived(game.status);
  const primary = $derived(game.primaryAction);
  const review = $derived(game.reviewing);
  const showRates = $derived(!game.winRateOff && !game.notStarted);
  const rate = $derived.by(() => {
    const snap = game.projection;
    if (game.winRate.ready || review || snap.ratesHidden) return game.winRate;
    for (let step = snap.archive.cursor - 1; step >= 0; step--) {
      if (snap.rates[step]) return winRateView(snap, step);
    }
    return game.winRate;
  });
  const pending = $derived(!game.winRate.ready && rate.ready);
  const samples = $derived(game.projection.rates[game.track.cursor]);
  const budget = $derived(prefs.options.winRateBudget);
  const duel = $derived(!!budget.movePlayouts || budget.neural?.mode === 'verify');
  const games = $derived(samples?.playouts ?? 0);
  const method = $derived(samples && 'probabilities' in samples ? predictionLabel(samples)
    : budget.neural?.mode === 'value' ? '直接预测' : '引导搜索');
  const progress = $derived(games > budget.playouts ? `已保留 ${games} 局` : `${games}/${budget.playouts} 局`);
  const versus = $derived(game.stats);
  const myTurn = $derived(game.shared && !review && room.controls(game.projection.current) && status.phase === 'playing'
    && game.seats[game.projection.current]?.seat.kind === 'human');
</script>

<section class="match" aria-label="对局状态">
  <header>
    <div class="turn">
      <h2 aria-live="polite" aria-label={status.speech}>
        {status.headline}
        {#if status.player !== null}<span class="stone"><Mark player={status.player}/></span>{/if}
        {status.headlineSuffix}
        {#if review}<small>回看第 {game.track.cursor} 步</small>
        {:else if game.speculating}<small class="trial"><Icon name="trial" size={14}/>{game.shared ? '共同推演' : '推演'}</small>
        {:else if myTurn}<small>本方落子</small>{/if}
      </h2>
      <div class="details">
        <span class={{ running: game.projection.run === 'playing' && !game.projection.outcome }}>{status.stage}</span>
        {#if status.placement}<span title={status.placementTitle}>{status.placement}</span>{/if}
        {#if versus?.decision}<span>{versus.decision}</span>{/if}
        {#if game.clock.text !== '—'}
          <span class="num" title={game.clock.title}><Icon name="clock" size={15}/>{game.clock.text}</span>
        {/if}
      </div>
    </div>
    {#if game.liveTrial && game.projection.outcome}
      <span class="observer">推演已结束</span>
    {:else if room.guest && !room.canPause}
      <span class="observer">{room.spectator ? '正在观战' : game.projection.outcome ? '本局结束' :
        game.projection.run !== 'playing' ? '等待房主' : ''}</span>
    {:else}
      <button class="primary" disabled={!game.canControl} onclick={() => game.primary()}>
        <Icon name={primary.kind === 'pause' ? 'pause' : primary.kind === 'restart' ? 'reset' : 'play'} size={16}/>
        {primary.label}
      </button>
    {/if}
  </header>
  {#if game.aiBlock}
    {const issue = $derived(game.aiBlock)}
    <div class="blocked tone-error">
      <span role="alert">{issue.message}</span>
      <button class="minor" onclick={() => params.togglePanel(issue.player)}>
        {room.guest || !game.seatsEditable ? '查看' : '调整'}{playerName(issue.player)}<Icon name="chevronRight" size={14}/>
      </button>
    </div>
  {:else if status.blocked}
    <p class="tone-error" role="alert">{status.blocked}</p>
  {/if}
  {#if saves.writeError && !room.guest && !game.notStarted}
    <p class="tone-error" role="alert">未能保存对局，请在关闭页面前导出。
      <button onclick={() => game.exportCurrentSave()}>导出存档</button>
    </p>
  {/if}
  <div class={['score num', { versus: !!versus, combined: !!versus?.extra }]}>
    <div class="labels">
      <span class="players">棋手<SwapSeats/></span>
      <span title="当前分支的总落子数">{review ? '总步数' : '步数'}</span>
      {#if versus?.extra}<span>{versus.extra.title}</span>{/if}
      {#if versus}<span>{versus.title}</span>{/if}
      <span class="config">设置</span>
    </div>
    {#each game.seats as row (row.player)}
      <SideDetail name={row.player} title={playerName(row.player) + '详情'} icon="person" width={338} inspect>
        {#snippet trigger(preview)}
          <SeatButton {preview} player={row.player} seat={row.seat} current={row.current && !game.projection.displayOutcome}>
            <span>{row.hands}<span class="sr-only">步</span></span>
            {#if versus?.extra}<span><span class="sr-only">{versus.extra.title}</span>{versus.extra.values[row.player]}</span>{/if}
            {#if versus}<strong><span class="sr-only">{versus.title}</span>{versus.values[row.player]}</strong>{/if}
          </SeatButton>
        {/snippet}
        <SeatDetail player={row.player} seat={row.seat}/>
      </SideDetail>
    {/each}
  </div>
  {#if room.ratesAllowed}
    <div class={['forecast', { detailed: showRates && (duel || budget.neural) }]}>
      {#if !showRates}
        <button class="summary" onclick={() => params.togglePanel('rates')}>
          <Icon name="chart" size={16}/>局面评估
          <span title={game.rateIssue ?? undefined}>{game.rateIssue ? '评估不可用' : game.winRateOff ? '已关闭' : '开局后显示'}</span>
        </button>
      {:else if game.projection.ratesHidden === 'trial' && !rate.ready}
        <button class="trial-rate" title="后续推演也会估算胜率，可在评估设置中关闭"
          onclick={() => game.applyOptions({ showSpecWinRate: true })}>
          <Icon name="chart" size={14}/>开启推演胜率
        </button>
      {:else}
        <button class="odds num" aria-busy={game.winRate.pending}
          title={pending ? '正在评估当前局面，暂时显示上一次结果' : `${game.shared ? '本机评估 · ' : ''}${rate.title}\n点击调整评估设置`}
          onclick={() => params.togglePanel('rates')}>
          <RateBar rate={rate.ready ? rate : null} pending={pending ? `正在评估第 ${game.track.cursor} 步…` : ''}/>
          {#if duel}
            <span class="samples truncate">{samples?.decided ? '本局已结束，无需模拟。' : `${budget.neural ? game.modelName(budget.neural.model) : 'MCTS'} 逐手对弈 · ${progress}${games && games < 30 ? ' · 样本较少' : ''}`}</span>
          {:else if budget.neural}
            <span class="samples truncate">{samples?.decided ? '本局已结束' : game.modelName(budget.neural.model) + ' · ' + method}</span>
          {/if}
        </button>
      {/if}
      <button class="adjust" aria-label="局面评估设置" title="局面评估设置" onclick={() => params.togglePanel('rates')}>
        <Icon name="adjust" size={16}/>
      </button>
    </div>
  {/if}
</section>

<style>
  .match { container-type: inline-size; min-width: 0; padding: var(--panel-y) var(--panel-x) 12px; border-bottom: 1px solid var(--line); }
  header, h2, small, button, .details, .details span, .forecast { display: flex; align-items: center; }
  header { justify-content: space-between; gap: 8px; }
  h2 { margin: 0; gap: 5px; font-size: 22px; line-height: 1.35; font-weight: 650; flex-wrap: wrap; }
  .stone { display: flex; flex: none; width: 23px; height: 23px; }
  h2 .stone { width: 1.22em; height: 1.22em; }
  .observer, small { color: var(--accent-strong); font-size: 13px; font-weight: 600; gap: 4px; margin-left: 6px; }
  small.trial { color: var(--status-spec); }
  .odds { color: var(--fg-3); font-size: 13px; line-height: 20px; }
  .details {
    --space: clamp(7px, 12cqi - 34px, 14px);
    margin-top: 8px; line-height: 22px; color: var(--fg-2); white-space: nowrap;
  }
  .details span:first-child { font-weight: 550; }
  .details :global(svg) { margin-right: 5px; }
  .running { color: var(--accent-strong); }
  .details span + span::before { content: ''; width: 1px; height: 13px; margin-inline: var(--space); background: var(--line-strong); }
  button { justify-content: center; }
  .primary { flex: none; gap: 6px; height: 40px; width: 100px; padding-inline: 5px; font-size: 15px; white-space: nowrap; }
  .turn { min-width: 0; flex: 1; }
  .observer, small { white-space: nowrap; }
  p, .blocked { margin-top: 10px; }
  .blocked { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .blocked button { color: inherit; gap: 2px; padding: 3px 0 3px 4px; }
  .blocked button:hover { background: transparent; text-decoration: underline; }
  .players { display: flex; align-items: center; gap: 7px; white-space: nowrap; }
  .score {
    display: grid; grid-template-rows: auto; grid-auto-rows: 34px; font-size: var(--fs-sm);
    grid-template-columns: minmax(0, 1fr) 24% 32px;
  }
  .versus {
    grid-template-columns: minmax(0, 1fr) clamp(34px, 36% - 76px, 76px) clamp(55px, 40% - 68px, 96px) 32px;
  }
  .combined { grid-template-columns: minmax(0, 1fr) repeat(2, clamp(34px, 12%, 56px)) clamp(62px, 20%, 88px) 32px; }
  .labels {
    display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; text-align: center;
    font-size: 12px; color: var(--fg-3); margin: 12px 0 3px; padding-bottom: 4px; border-bottom: 1px solid var(--line);
  }
  .config { width: 30px; justify-self: end; }
  .score strong { color: var(--fg); font-size: 14px; font-weight: 650; }
  .forecast { margin-top: 3px; padding-top: 8px; border-top: 1px solid var(--line); gap: 10px; min-height: 32px; }
  .forecast button { padding: 0; border: 0; background: transparent; min-height: 32px; }
  .detailed button:not(.adjust) { min-height: 52px; }
  .adjust { flex: none; width: 30px; color: var(--fg-3); }
  .summary, .odds, .trial-rate { flex: 1; min-width: 0; }
  .summary { gap: 7px; color: var(--fg); font-size: 13px; font-weight: 550; }
  .summary :global(svg) { color: var(--accent); }
  .summary span { margin-left: auto; font-size: 12px; color: var(--fg-3); font-weight: 400; }
  .summary:hover:not(:disabled), .trial-rate:hover:not(:disabled), .forecast:hover .adjust { color: var(--accent-strong); }
  .adjust:hover:not(:disabled) { background: var(--accent-soft); }
  button.odds, button.odds:hover {
    flex-direction: column; justify-content: center; gap: 5px;
    background: transparent; font-weight: 400;
  }
  .samples { font-size: 12px; line-height: 16px; }
  .trial-rate { color: var(--accent-strong); gap: 5px; }
  @media (max-height: 760px), (max-width: 1100px) {
    .match { padding-block: 12px 10px; }
    h2 { font-size: 20px; }
    .details { margin-top: 6px; }
    .labels { margin-top: 10px; padding-bottom: 3px; }
    .forecast { padding-top: 6px; }
    .primary { height: 38px; width: 94px; font-size: 14px; }
  }
  @media (min-width: 760px) and (max-aspect-ratio: 1/1) {
    .match { border-bottom: 0; border-right: 1px solid var(--line); padding-block: 24px; }
    .labels { margin-top: 20px; }
    .score { grid-auto-rows: 38px; }
  }
  @container (max-width: 340px) {
    header { display: grid; grid-template: minmax(34px, auto) auto / minmax(0, 1fr) auto; gap: 5px 8px; }
    .turn { display: contents; }
    .details { --space: 10px; grid-area: 2 / 1 / 3 / -1; margin: 0; }
    .primary { height: 34px; }
    .forecast { gap: 6px; }
    h2 { gap: 3px; font-size: 19px; }
    small { margin-left: 2px; font-size: 12px; }
  }
  @container (max-width: 305px) {
    .combined { grid-template-columns: minmax(0, 1fr) 32px 32px 58px 28px; }
    .combined .players :global(svg) { display: none; }
    header { column-gap: 5px; }
    h2 { font-size: 18px; }
    .primary { width: 78px; gap: 4px; padding-inline: 3px; }
    .primary :global(svg) { display: none; }
  }
  @media (min-width: 741px) and (min-height: 561px) and (max-height: 650px) {
    .match { padding-block: 8px; }
    .labels { margin: 4px 0 2px; padding: 0; }
    .score { grid-auto-rows: 32px; }
    .forecast { margin-top: 2px; padding-top: 0; }
    @container (width > 340px) { .details { margin-top: 4px; } }
  }
</style>
