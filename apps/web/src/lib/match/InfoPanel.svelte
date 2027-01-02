<script lang="ts">
  import { ratings } from '../ai/ratings.svelte';
  import { compactVerdict } from '../decide/rate';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import RateBar from '../RateBar.svelte';
  import Mark from '../Mark.svelte';
  import Icon from '../Icon.svelte';
  import SwapSeats from './SwapSeats.svelte';
  import SeatButton from './SeatButton.svelte';
  import PanelError from '../PanelError.svelte';
  import SideDetail from '../SideDetail.svelte';
  import { playerName } from '../settings/format';

  const room = game.room;
  const status = $derived(game.status);
  const issue = $derived(!game.reviewing && game.aiBlock);
  const primary = $derived(game.primaryAction);
  const review = $derived(game.reviewing);
  const rate = $derived(ratings.rate);
  const pending = $derived(ratings.waiting(game.track.cursor));
  const manual = $derived((rate?.source === 'missing' || !!rate?.proofOnly) && !ratings.issue && !ratings.pending && !pending);
  const empty = $derived(rate?.bound && !rate.ready ? (rate.bound.propagated ? '反推已证' : '已证') + ' · ' + compactVerdict(rate) :
    rate?.proofOnly ? rate.label :
    ratings.issue ? '选择评估方法' : pending ? ratings.paused ? '分析已暂停' : '分析中…' :
    manual && ratings.error ? '重试' : prefs.rating['auto'] === 'end' && !ratings.ended ? (manual ? '提前分析' : '终局后分析') :
    manual ? '分析当前局面' : rate?.label || '尚未分析');
  const versus = $derived(game.stats);
  const myTurn = $derived(game.shared && !review && room.controls(game.projection.current) && status.phase === 'playing'
    && game.seats[game.projection.current]?.seat.kind === 'human');
</script>

<section class="match" aria-label="对局状态">
  <header>
    <div class="turn">
      <h2 class={{ finished: !!game.projection.displayOutcome && !review }} aria-live="polite" aria-label={status.speech}>
        {status.headline}
        {#if status.player !== null}<span class="stone"><Mark player={status.player}/></span>{/if}
        {status.headlineSuffix}
        {#if review}<small>回看第 {game.track.cursor} 步</small>
        {:else if game.speculating}<small class="trial"><Icon name="trial" size={14}/>{game.shared ? '共同推演' : '推演'}</small>
        {:else if myTurn}<small>本方落子</small>{/if}
      </h2>
      <div class="details">
        {#if status.blocked || issue && game.aiIssues.length > 1}
          <button class={['minor issue', { stopped: !!status.blocked }]} title={status.blocked || undefined}
            aria-haspopup="dialog" aria-controls="message-panel" aria-expanded={params.messagesOpen}
            disabled={room.connecting} onclick={() => params.messagesOpen = !params.messagesOpen}>
            <Icon name="caution" size={14}/>{status.blocked ? '查看中断原因' : '双方 AI 不可用'}
          </button>
        {:else if issue}
          <button class="minor issue" title={issue.message} onclick={() => params.editAi(issue.player)}>
            <Icon name="caution" size={14}/>{game.seatAccess.editable ? '调整' : '查看'}{playerName(issue.player)} AI
          </button>
        {:else}
          <span class={{ running: game.projection.run === 'playing' && !game.projection.outcome }}>{status.stage}</span>
        {/if}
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
      <button class="primary" disabled={!game.canControl} title={room.awaitingSubstitute ? '等待代下请求处理完毕' : undefined}
        onclick={() => game.primary()}>
        {#key primary.kind}
          <Icon name={primary.kind === 'pause' ? 'pause' : primary.kind === 'restart' ? 'reset' : 'play'} size={16}/>
        {/key}
        {primary.label}
      </button>
    {/if}
  </header>
  <div class={['score num', { versus: !!versus, combined: !!versus?.extra }]}>
    <div class="labels">
      <span class="players">棋手<SwapSeats/></span>
      <span title="当前分支的总落子数">{review ? '总步数' : '步数'}</span>
      {#if versus?.extra}<span>{versus.extra.title}</span>{/if}
      {#if versus}<span>{versus.title}</span>{/if}
      <span class="config">设置</span>
    </div>
    {#each game.seats as row (row.player)}
      <SideDetail name={row.player} title={playerName(row.player) + '详情'} icon="person" width={338}>
        {#snippet trigger(preview)}
          <SeatButton {preview} player={row.player} seat={row.seat} current={row.current && !game.projection.displayOutcome}>
            <span>{row.hands}<span class="sr-only">步</span></span>
            {#if versus?.extra}<span><span class="sr-only">{versus.extra.title}</span>{versus.extra.values[row.player]}</span>{/if}
            {#if versus}<strong><span class="sr-only">{versus.title}</span>{versus.values[row.player]}</strong>{/if}
          </SeatButton>
        {/snippet}
        {#await import('./SeatDetail.svelte') then { default: SeatDetail }}
          <SeatDetail player={row.player} seat={row.seat}/>
        {:catch error}
          <PanelError name="棋手详情" {error}/>
        {/await}
      </SideDetail>
    {/each}
  </div>
  {#if room.ratesAllowed}
    <div class="forecast">
      {#if !rate || game.notStarted}
        <button class="summary" onclick={() => params.showSettings('evaluation', 'odds')}>
          <Icon name="chart" size={16}/>局面分析
          <span>{!rate ? '胜率已关闭' : '开局后显示胜率'}</span>
        </button>
      {:else if rate.source === 'hidden'}
        <span class="summary">{rate.label}</span>
      {:else}
        <button class="odds num" aria-busy={pending}
          aria-label={rate.proofOnly ? rate.label : undefined}
          title={(rate.ready || rate.proofOnly ? rate.title : ratings.issue || ratings.error || rate.label) +
            (manual ? '\n点击分析当前局面' : ratings.issue ? '\n点击选择评估方法' : '\n点击调整胜率显示')}
          onclick={() => manual ? ratings.start(game.track.cursor || 1) :
            ratings.issue ? params.editAi('rating', 'method') : params.showSettings('evaluation', 'odds')}>
          <RateBar rate={rate.ready ? rate : null} {empty}/>
        </button>
      {/if}
      <button class="adjust" aria-label="局面分析设置" title="局面分析设置" onclick={() => params.editAi('rating', 'method')}>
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
  .finished { transform-origin: left center; animation: result-in var(--emphasis) var(--settle); }
  @keyframes result-in { from { opacity: .7; scale: .94; } }
  .stone { display: flex; flex: none; width: 23px; height: 23px; }
  h2 .stone { width: 1.22em; height: 1.22em; }
  .observer, small { color: var(--accent-strong); font-size: var(--fs-sm); font-weight: 600; gap: 4px; margin-left: 6px; }
  small.trial { color: var(--status-spec); }
  .odds { color: var(--fg-3); font-size: var(--fs-sm); line-height: 20px; }
  .details {
    --space: clamp(7px, 12cqi - 34px, 14px);
    margin-top: 8px; line-height: 22px; color: var(--fg-2); white-space: nowrap;
  }
  .details span:first-child { font-weight: 550; transition: color var(--dur); }
  .details :global(svg) { margin-right: 5px; }
  .running { color: var(--accent-strong); }
  .details > span:not(:first-child)::before { content: ''; width: 1px; height: 13px; margin-inline: var(--space); background: var(--line-strong); }
  button { justify-content: center; }
  .primary { flex: none; gap: 6px; height: 40px; width: 100px; padding-inline: 5px; font-size: var(--fs-title); white-space: nowrap; }
  .primary :global(svg) { animation: icon-in var(--dur) var(--settle); }
  .turn { min-width: 0; flex: 1; }
  .observer, small { white-space: nowrap; animation: appear var(--dur) var(--ease); }
  .issue, .issue:hover:not(:disabled) { color: var(--issue, var(--warn)); }
  .issue { height: 22px; padding: 0; gap: 3px; font-size: inherit; }
  .issue.stopped { --issue: var(--danger); }
  .issue:hover:not(:disabled) { background: transparent; text-decoration: underline; }
  .players { display: flex; align-items: center; gap: 7px; white-space: nowrap; }
  .score {
    display: grid; grid-template-rows: auto; grid-auto-rows: 34px; font-size: var(--fs-sm);
    grid-template-columns: minmax(0, 1fr) 24% 32px;
  }
  .versus {
    grid-template-columns: minmax(0, 1fr) clamp(38px, 36% - 76px, 76px) clamp(55px, 40% - 68px, 96px) 32px;
  }
  .combined { grid-template-columns: minmax(0, 1fr) repeat(2, clamp(38px, 12%, 56px)) clamp(62px, 20%, 88px) 32px; }
  .labels {
    display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; text-align: center;
    font-size: var(--fs-xs); color: var(--fg-3); margin: 12px 0 3px; padding-bottom: 4px; border-bottom: 1px solid var(--line);
  }
  .config { width: 30px; justify-self: end; }
  .score strong { color: var(--fg); font-size: var(--fs-md); font-weight: 650; }
  .forecast { margin-top: 3px; padding-top: 8px; border-top: 1px solid var(--line); gap: 10px; min-height: 32px; }
  .forecast button { padding: 0; border: 0; background: transparent; min-height: 32px; }
  .adjust { flex: none; width: 30px; color: var(--fg-3); }
  .summary, .odds { flex: 1; min-width: 0; }
  .summary { gap: 7px; color: var(--fg); font-size: var(--fs-sm); font-weight: 550; }
  .summary :global(svg) { color: var(--accent); }
  .summary span { margin-left: auto; font-size: var(--fs-xs); color: var(--fg-3); font-weight: 400; }
  button.summary:hover:not(:disabled), .forecast:hover .adjust { color: var(--accent-strong); }
  .adjust:hover:not(:disabled) { background: var(--accent-soft); }
  button.odds, button.odds:hover {
    flex-direction: column; justify-content: center; gap: 5px;
    background: transparent; font-weight: 400;
  }
  @media (max-height: 760px), (max-width: 1100px) {
    .match { padding-block: 12px 10px; }
    h2 { font-size: 20px; }
    .details { margin-top: 6px; }
    .labels { margin-top: 10px; padding-bottom: 3px; }
    .forecast { padding-top: 6px; }
    .primary { height: 38px; width: 94px; font-size: var(--fs-md); }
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
    small { margin-left: 2px; font-size: var(--fs-xs); }
  }
  @container (max-width: 305px) {
    .combined { grid-template-columns: minmax(0, 1fr) 38px 32px 58px 28px; }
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
