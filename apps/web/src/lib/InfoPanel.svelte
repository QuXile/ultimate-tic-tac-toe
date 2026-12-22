<script lang="ts">
  import { formatPercent1 } from '@uttt/core';
  import { ratePct, winRateView } from './decide';
  import { game } from './game.svelte';
  import { params } from './params.svelte';
  import { prefs } from './prefs.svelte';
  import { saves } from './saves.svelte';
  import { playerName } from './settings/format';
  import Mark from './Mark.svelte';
  import Icon from './Icon.svelte';
  import SwapSeats from './SwapSeats.svelte';
  import SeatButton from './SeatButton.svelte';

  const players = [0, 1] as const;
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
  const duel = $derived(!!budget.movePlayouts);
  const games = $derived(samples?.playouts ?? 0);
  const stats = $derived(game.stats);
  const versus = $derived(stats?.kind === 'versus' ? stats : null);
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
  {#if status.blocked}<p class="tone-error">{status.blocked}</p>{/if}
  {#if saves.writeError && !room.guest && !game.notStarted}
    <p class="tone-error" role="alert">未能保存对局，请在关闭页面前导出。
      <button onclick={() => game.exportCurrentSave()}>导出存档</button>
    </p>
  {/if}
  <div class={['score num', { versus: !!versus }]}>
    <div class="labels">
      <span class="players">棋手<SwapSeats/></span>
      <span title="当前分支的总落子数">{review ? '总步数' : '步数'}</span>
      {#if versus}<span>{versus.title}</span>{/if}
      <span class="config">设置</span>
    </div>
    {#each game.seats as row (row.player)}
      <SeatButton player={row.player} seat={row.seat} current={row.current && !game.projection.displayOutcome}>
        <span>{row.hands}<span class="sr-only">步</span></span>
        {#if versus}<strong><span class="sr-only">{versus.title}</span>{versus.values[row.player]}</strong>{/if}
      </SeatButton>
    {/each}
  </div>
  {#if stats?.kind === 'rows'}
    {#each stats.rows as item}<div class="stat">{item.label}<b>{item.value}</b></div>{/each}
  {/if}
  {#if room.ratesAllowed}
    <div class={['forecast', { duel }]}>
      {#if !showRates}
        <button class="summary" onclick={() => params.togglePanel('rates')}>
          <Icon name="chart" size={16}/>局面评估
          <span>{game.winRateOff ? '已关闭' : '开局后显示'}</span>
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
          {#each players as player}
            {const pct = $derived(ratePct(rate, player))}
            <strong aria-hidden={pending} class={{ right: player === 1 }} style:color="var(--ink-{player})">
              <span class="stone"><Mark {player}/></span>
              <span class="sr-only">{playerName(player)}胜率</span>
              {pct === null ? '—' : formatPercent1(pct / 100)}
            </strong>
          {/each}
          <span class="draw" aria-hidden={pending}>
            {#if rate.ready}和<span class="sr-only">棋概率</span> {formatPercent1(rate.draws / 100)}{:else}评估中…{/if}
          </span>
          {#if pending}<span class="pending">正在评估第 {game.track.cursor} 步…</span>{/if}
          <span class={['split', { ready: rate.ready }]} aria-hidden="true">
            <i style:flex-grow={rate.p0}></i><i style:flex-grow={rate.draws}></i><i style:flex-grow={rate.p1}></i>
          </span>
          {#if duel}
            <span class="samples">{samples?.decided ? '本局已结束，无需模拟。' : `逐手对弈 · ${games}/${budget.playouts} 局${games && games < 30 ? ' · 样本较少' : ''}`}</span>
          {/if}
        </button>
      {/if}
      <button class="adjust" aria-label="评估设置" title="评估设置 · MCTS" onclick={() => params.togglePanel('rates')}>
        <Icon name="adjust" size={16}/>
      </button>
    </div>
  {/if}
</section>

<style>
  .match { container-type: inline-size; min-width: 0; padding: var(--panel-y) var(--panel-x) 12px; border-bottom: 1px solid var(--line); }
  header, h2, small, button, .details, .details span, .forecast, .odds strong, .stat { display: flex; align-items: center; }
  header, .stat { justify-content: space-between; gap: 8px; }
  h2 { margin: 0; gap: 5px; font-size: 22px; line-height: 1.35; font-weight: 650; flex-wrap: wrap; }
  .stone { display: flex; flex: none; width: 23px; height: 23px; }
  h2 .stone { width: 1.22em; height: 1.22em; }
  .observer, small { color: var(--accent-strong); font-size: 13px; font-weight: 600; gap: 4px; margin-left: 6px; }
  small.trial { color: var(--status-spec); }
  .stat, .odds { color: var(--fg-3); font-size: 13px; line-height: 20px; }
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
  p { margin-top: 10px; }
  .players { display: flex; align-items: center; gap: 7px; }
  .score {
    display: grid; grid-template-rows: auto; grid-auto-rows: 34px; font-size: var(--fs-sm);
    grid-template-columns: minmax(max-content, 2.4fr) minmax(42px, 1.6fr) minmax(32px, 1fr);
    --name-width: calc(100cqi - 84px);
  }
  .versus {
    grid-template-columns: minmax(max-content, 1.3fr) minmax(42px, 1fr) minmax(60px, 1fr) minmax(32px, .7fr);
    --name-width: calc(100cqi - 142px);
  }
  .labels {
    display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; text-align: center;
    font-size: 12px; color: var(--fg-3); margin: 12px 0 3px; padding-bottom: 4px; border-bottom: 1px solid var(--line);
  }
  .config { width: 30px; justify-self: end; }
  .score strong { color: var(--fg); font-size: 14px; font-weight: 650; }
  .forecast { margin-top: 3px; padding-top: 8px; border-top: 1px solid var(--line); gap: 10px; min-height: 32px; }
  .forecast button { padding: 0; border: 0; background: transparent; min-height: 32px; }
  .duel button:not(.adjust) { min-height: 52px; }
  .adjust { flex: none; width: 30px; color: var(--fg-3); }
  .summary, .odds, .trial-rate { flex: 1; min-width: 0; }
  .summary { gap: 7px; color: var(--fg); font-size: 13px; font-weight: 550; }
  .summary :global(svg) { color: var(--accent); }
  .summary span { margin-left: auto; font-size: 12px; color: var(--fg-3); font-weight: 400; }
  .summary:hover:not(:disabled), .trial-rate:hover:not(:disabled), .forecast:hover .adjust { color: var(--accent-strong); }
  .adjust:hover:not(:disabled) { background: var(--accent-soft); }
  button.odds, button.odds:hover {
    display: grid; grid-template-columns: repeat(3, 1fr); align-items: center;
    row-gap: 5px; background: transparent; font-weight: 400;
  }
  .odds strong { gap: 4px; font-size: 14px; font-weight: 650; }
  .odds .stone { width: 18px; height: 18px; }
  .odds .right { grid-area: 1 / 3; flex-direction: row-reverse; }
  .draw { text-align: center; grid-area: 1 / 2; transition: color var(--dur); }
  .samples { grid-column: 1 / -1; font-size: 12px; line-height: 16px; }
  .odds strong:first-of-type { grid-area: 1 / 1; }
  .pending { grid-area: 1 / 1 / 2 / -1; background: var(--surface); z-index: 1; animation: wait 120ms 240ms backwards; }
  @keyframes wait { from { opacity: 0; } }
  .odds:hover .draw, .trial-rate { color: var(--accent-strong); gap: 5px; }
  .split { display: flex; grid-column: 1 / -1; height: 6px; background: var(--line-strong); border-radius: 2px; overflow: hidden; }
  .split.ready i { transition: flex-grow 300ms cubic-bezier(.22, .61, .36, 1); }
  i:first-child { background: var(--mark-0); }
  i:last-child { background: var(--mark-1); }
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
    header { column-gap: 5px; }
    h2 { font-size: 18px; }
    .primary { width: 78px; gap: 4px; padding-inline: 3px; }
    .primary :global(svg) { display: none; }
    .odds strong { gap: 2px; font-size: 13px; }
    .draw { font-size: 12px; }
  }
  @media (min-width: 741px) and (min-height: 561px) and (max-height: 650px) {
    .match { padding-block: 8px; }
    .labels { margin: 4px 0 2px; padding: 0; }
    .score { grid-auto-rows: 32px; }
    .forecast { margin-top: 2px; padding-top: 0; }
    @container (width > 340px) { .details { margin-top: 4px; } }
  }
</style>
