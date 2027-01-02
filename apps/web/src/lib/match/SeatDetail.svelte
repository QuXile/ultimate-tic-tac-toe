<script lang="ts">
  import { METRICS, metricCounts, scoring, searchPlan, seatIssue, formatElapsed, type Player, type Seat } from '@uttt/core';
  import SearchDetails from '../ai/SearchDetails.svelte';
  import { choiceSummary } from '../ai/library';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import { params } from '../params.svelte';
  import { ratings } from '../ai/ratings.svelte';
  import RatingStats from './RatingStats.svelte';
  import Icon from '../Icon.svelte';
  import SeatBadge from './SeatBadge.svelte';
  import { activeSettings, describeAi } from '../settings/presets';
  import { playerName } from '../settings/format';
  import Mark from '../Mark.svelte';

  let { player, seat }: { player: Player; seat: Seat } = $props();

  const hands = $derived(game.projection.branchHands[player]);
  const moves = $derived(game.rows.filter(row => row.player === player && !row.ahead));
  const last = $derived(moves.at(-1));
  const steps = $derived((game.reviewing ? moves.length + ' / ' + hands : moves.length) + ' 步');
  const stats = $derived(ratings.summary(player, game.track.cursor));
  const times = $derived(moves.flatMap(row => row.thinkingMs === null ? [] : [row.thinkingMs]));
  const total = $derived(times.reduce((sum, ms) => sum + ms, 0));
  const partial = $derived(times.length > 0 && times.length < moves.length);
  const current = $derived(game.position);
  const parts = $derived(scoring(current.goals).parts);
  const owned = $derived(game.projection.view.boardOwners.flatMap((owner, b) => owner === player ? [b + 1] : []));
  const limited = $derived(game.projection.view.boardBan.filter(ban => ban === player || ban === 'both').length);
  const hasDetails = $derived(!!last || owned.length > 0 || limited > 0);
  const holder = $derived(game.shared && !game.reviewing && seat.kind === 'human' ? game.room.occupant(player) : undefined);
  const title = $derived((game.room.guest || !game.seatsEditable ? '查看' : '调整') + playerName(player) + '座位设置');
  const ai = $derived.by(() => {
    if (seat.kind !== 'ai') return;
    const issue = seatIssue(seat, game.seatModels);
    if (issue) return { method: issue, warning: true };
    const factory = game.rule.ais.find(item => item.id === seat.aiId)!;
    const id = seat.aiId;
    const params = describeAi(activeSettings(factory.settings(), seat.settings));
    if (id === 'mcts' || id === 'minimax') {
      return { params, plan: searchPlan(game.seatModels.profile, id, seat.settings['strategy']) } as const;
    }
    if (id !== 'gnn') return;
    const value = String(seat.settings['model'] ?? 'auto');
    const info = choiceSummary(game.seatModels, value, 'seat');
    return {
      method: [factory.name, value === 'auto' ? '自动匹配' : '手动指定', info.detail].join(' · '),
      warning: info.warning, params,
    };
  });
</script>

<div class="identity">
  <div class="name">
    <strong><Mark {player} inline/>{game.seatLabel(player, seat)}</strong>
    <SeatBadge {seat} {holder} detail/>
  </div>
  <button class="minor" aria-label="座位设置" {title} onclick={() => params.editAi(player)}>
    <Icon name="adjust" size={16}/>
  </button>
</div>
{#if ai}
  {#if ai.method}<p class={{ warning: ai.warning }}>{ai.method}</p>{/if}
  {#if ai.params}<p class="search num">{ai.params}</p>{/if}
  {#if ai.plan}<SearchDetails plan={ai.plan}/>{/if}
{:else if seat.kind === 'human' && game.shared && !game.reviewing && !holder && !game.room.sitDisabled}
  <p>点空位{game.room.sitLabel}。</p>
{/if}
<div class="stats num">
  {#if times.length}
    <div>
      <small>{game.reviewing ? '当前 / 总步数' : '已落子'}</small>
      <b>{steps}</b>
    </div>
    <div><small>累计用时</small><b>{formatElapsed(total)}</b></div>
    <div><small>平均每步</small><b>{formatElapsed(total / times.length)}</b></div>
  {:else}
    <span>{game.reviewing ? '当前 ' + steps : last ? '已落子 ' + steps : '尚未落子'}</span>
    {#if moves.length}<small>无计时记录</small>
    {:else if !hasDetails && parts.length}<b class="total">总分 {current.scores[player]} 分</b>{/if}
  {/if}
</div>
{#if hasDetails}
  <dl class="num">
    {#if parts.length}
      <dt>总分</dt><dd class="total">{current.scores[player]} 分</dd>
      {#each parts as { key, metric }}
        {const count = $derived(metricCounts(current, metric)[player])}
        <dt>{METRICS[metric]}</dt><dd>{count} × {current.goals[key]} 分 = {count * current.goals[key]} 分</dd>
      {/each}
    {/if}
    {#if !game.goals.localWeight}<dt>{METRICS.local}</dt><dd>{current.local[player]} 条</dd>{/if}
    {#if game.goals.crossK && !game.goals.crossWeight}<dt>{METRICS.cross}</dt><dd>{current.spanning[player]} 条</dd>{/if}
    {#if !game.goals.macroWeight && game.goals.ranking.includes('macro')}
      <dt>{METRICS.macro}</dt><dd>{metricCounts(current, 'macro')[player]} 条</dd>
    {/if}
    {#if game.goals.ownership !== 'none'}<dt>归属宫</dt><dd>{owned.length ? '第 ' + owned.join('、') + ' 宫' : '暂无'}</dd>{/if}
    {#if limited}<dt>不得落子</dt><dd>{limited} 宫 · 不含满宫</dd>{/if}
    {#if last}<dt>最近落子</dt><dd>第 {last.step} 步 · {last.text}</dd>{/if}
  </dl>
{/if}
{#if moves.length}
  <section class="ratings">
    <div class="section-head">
      <strong>着法评级</strong>
      {#if stats.analyzed}
        <button class="minor" onclick={() => ratings.inspect(stats.last)}>查看分析<Icon name="arrow" size={14}/></button>
      {/if}
    </div>
    {#if ratings.hidden}
      <p class="note">{ratings.permission || (prefs.rating['visibility'] === 'off'
        ? '评级已关闭，可在「分析」页开启。' : '终局后显示评级。')}</p>
    {:else if !stats.analyzed}
      <p class="note">{ratings.pending ? '分析中…' : '暂无评级'}</p>
    {:else}
      <p class="note">已分析 {stats.analyzed} / {moves.length} 步</p>
      <RatingStats {stats} onselect={step => ratings.inspect(step)}/>
    {/if}
  </section>
{/if}
{#if game.reviewing || partial}
  <p class="note">{game.reviewing ? '统计至第 ' + game.track.cursor + ' 步。' : ''}{partial ? '仅 ' + times.length + ' 步有计时记录。' : ''}</p>
{/if}

<style>
  .identity, .name, .name strong { display: flex; align-items: center; gap: 6px; }
  .identity { align-items: flex-start; }
  .identity button { flex: none; width: 32px; height: 32px; justify-content: center; }
  .name { flex-wrap: wrap; min-width: 0; min-height: 32px; color: var(--fg); font-size: 16px; overflow-wrap: anywhere; }
  .name :global(.preset) { max-width: 100%; white-space: normal; }
  p { color: var(--fg-2); margin: 4px 0 0; line-height: 1.55; text-wrap: balance; overflow-wrap: anywhere; }
  .search { color: var(--fg); }
  .warning { color: var(--warn); }
  .stats { display: flex; justify-content: space-between; align-items: center; gap: 8px;
    border-top: 1px solid var(--line); margin-top: 10px; padding-top: 10px; color: var(--fg-2); }
  .stats div { flex: 1; display: grid; gap: 3px; overflow-wrap: anywhere; }
  .stats div:nth-child(2) { text-align: center; }
  .stats div:last-child { text-align: right; }
  b { color: var(--fg); font-size: var(--fs-md); font-weight: 600; }
  small, .note { color: var(--fg-3); font-size: var(--fs-xs); }
  dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 7px 10px; margin: 10px 0 0;
    padding-top: 10px; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
  dt { color: var(--fg-2); }
  dd { text-align: right; margin: 0; }
  .ratings { border-top: 1px solid var(--line); padding-top: 10px; margin-top: 14px; }
  .minor { margin-left: auto; margin-right: -5px; font-size: inherit; }
  .total { font-weight: 650; color: var(--accent-strong); }
</style>
