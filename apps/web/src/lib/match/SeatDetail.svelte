<script lang="ts">
  import { GRADE_NAMES, METRICS, metricCounts, scoring, resolveStrategy, STRATEGIES, strategyFamily, strategyStatus, formatElapsed, type Player, type Seat } from '@uttt/core';
  import { game } from '../game.svelte';
  import { ratings } from '../ai/ratings.svelte';
  import { lossText, points } from './ratingText';
  import RatingMark from './RatingMark.svelte';
  import Icon from '../Icon.svelte';
  import SeatBadge from './SeatBadge.svelte';
  import { activeSettings, describeAi } from '../settings/presets';
  import Mark from '../Mark.svelte';

  let { player, seat }: { player: Player; seat: Seat } = $props();

  const hands = $derived(game.projection.branchHands[player]);
  const moves = $derived(game.rows.filter(row => row.player === player && !row.ahead));
  const last = $derived(moves.at(-1));
  const stats = $derived(ratings.summary(player, game.track.cursor));
  const times = $derived(moves.flatMap(row => row.thinkingMs === null ? [] : [row.thinkingMs]));
  const total = $derived(times.reduce((sum, ms) => sum + ms, 0));
  const current = $derived(game.position);
  const parts = $derived(scoring(current.goals).parts);
  const owned = $derived(game.projection.view.boardOwners.flatMap((owner, b) => owner === player ? [b + 1] : []));
  const limited = $derived(game.projection.view.boardBan.filter(ban => ban === player || ban === 'both').length);
  const holder = $derived(game.shared && !game.reviewing && seat.kind === 'human' ? game.room.occupant(player) : undefined);
  const ai = $derived.by(() => {
    if (seat.kind !== 'ai') return;
    const factory = game.rule.ais.find(item => item.id === seat.aiId)!;
    const model = game.seatModels.available.find(m => m.id === seat.settings['model']);
    const family = factory.id, profile = game.seatModels.profile;
    const strategy = strategyFamily(family) && resolveStrategy(profile, family, seat.settings['strategy']);
    const method = strategy && strategyFamily(family) ? STRATEGIES[strategy][1] +
      (strategyStatus(profile, family, strategy) === 'untested' ? '（未验证）' : '') : null;
    return {
      params: describeAi(activeSettings(factory.settings(), seat.settings)),
      method: factory.id === 'gnn' ? model ? model.heads === 'value' ? '纯价值模型' : '双头模型' : '模型不可用' : method,
      description: factory.description,
    };
  });
</script>

<div class="identity">
  <Mark {player} inline/>
  <strong>{game.seatLabel(player, seat)}</strong>
  <SeatBadge {seat} {holder} detail/>
</div>
{#if ai}
  <p>{ai.description}</p>
  {#if ai.method || ai.params}
    <p class="search">{[ai.method, ai.params].filter(Boolean).join(' · ')}</p>
  {/if}
{:else if game.shared && !game.reviewing && !holder}
  <p>座位空缺，{game.room.needsApproval ? '申请后等待房主同意。' : '点击棋手栏即可入座。'}</p>
{/if}
<div class="stats">
  <div>
    <small>{game.reviewing ? '当前 / 总步数' : '已落子'}</small>
    <b>{moves.length}{game.reviewing ? ' / ' + hands : ''} 步</b>
  </div>
  <div><small>累计用时</small><b>{times.length ? formatElapsed(total) : '—'}</b></div>
  <div><small>平均每步</small><b>{times.length ? formatElapsed(total / times.length) : '—'}</b></div>
</div>
<dl>
  {#if parts.length}
    <dt>总分</dt><dd class="total">{current.scores[player]} 分</dd>
    {#each parts as { key, metric }}
      {const count = $derived(metricCounts(current, metric)[player])}
      <dt>{METRICS[metric]}</dt><dd>{count} × {current.goals[key]} 分 = {count * current.goals[key]} 分</dd>
    {/each}
  {/if}
  {#if !game.goals.localWeight}<dt>宫内线数</dt><dd>{current.local[player]} 条</dd>{/if}
  {#if game.goals.crossK && !game.goals.crossWeight}<dt>跨宫线数</dt><dd>{current.spanning[player]} 条</dd>{/if}
  {#if !game.goals.macroWeight && game.goals.ranking.includes('macro')}
    <dt>大盘线数</dt><dd>{metricCounts(current, 'macro')[player]} 条</dd>
  {/if}
  {#if game.goals.ownership !== 'none'}<dt>归属宫</dt><dd>{owned.length ? '第 ' + owned.join('、') + ' 宫' : '暂无'}</dd>{/if}
  {#if limited}<dt>不得落子</dt><dd>{limited} 宫 · 不含满宫</dd>{/if}
  <dt>最近落子</dt><dd>{last ? '第 ' + last.step + ' 步 · ' + last.text : '暂无'}</dd>
</dl>
{#if moves.length}
  <section class="ratings">
    <div class="section-head">
      <strong>着法评级</strong>
      {#if stats.analyzed}
        <button class="minor" onclick={() => ratings.inspect(stats.last)}>查看分析<Icon name="arrow" size={14}/></button>
      {/if}
    </div>
    {#if ratings.hidden}
      <p class="note">{ratings.permission || '对局中已隐藏，终局后可查看。'}</p>
    {:else if !stats.analyzed}
      <p class="note">{ratings.pending ? '分析中，等待本方结果。' : '暂无评级，可在棋谱的「着法分析」中分析。'}</p>
    {:else}
      <div class="line"><span>已分析 {stats.analyzed} / {moves.length} 步</span><span>已证 {stats.exact} 步 · 妙手 {stats.brilliant} · 皇冠 {stats.tempo}</span></div>
      <div class="grades">
        {#each stats.grades as { grade, count, exact }}
          <div title={'共 ' + count + ' 步，已证 ' + exact + ' 步'}>
            <RatingMark {grade} exact={exact === count} size={17}/>{GRADE_NAMES[grade]}<b>{count}</b>
          </div>
        {/each}
      </div>
      <dl>
        <dt>平均损失</dt><dd>{stats.count ? points(stats.average) + ' 分 · 计入 ' + stats.count + ' 步' : '暂无可计分的步骤'}</dd>
        {#if stats.turn}
          <dt>最大损失</dt><dd><button class="minor" onclick={() => ratings.inspect(stats.turn)}>
            第 {stats.turn} 步 · {lossText(stats.highest)} 分<Icon name="arrow" size={14}/>
          </button></dd>
        {/if}
      </dl>
    {/if}
  </section>
{/if}
{#if game.reviewing || times.length !== moves.length}
  <p class="note">{game.reviewing ? '统计至第 ' + game.track.cursor + ' 步。' : ''}{times.length !== moves.length ? '用时仅统计有计时记录的落子。' : ''}</p>
{/if}

<style>
  .identity { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; color: var(--fg); font-size: 16px; }
  strong { overflow-wrap: anywhere; }
  p { color: var(--fg-2); margin: 8px 0 0; line-height: 1.65; }
  .search { color: var(--accent-strong); }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 14px 0;
    padding-block: 10px; border-block: 1px solid var(--line); }
  .stats div { display: grid; gap: 3px; }
  .stats div:nth-child(2) { text-align: center; }
  .stats div:last-child { text-align: right; }
  b { font-size: var(--fs-md); font-weight: 600; }
  small, .note { color: var(--fg-3); font-size: var(--fs-xs); }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 7px 10px; margin: 0; }
  dt { color: var(--fg-2); }
  dd { text-align: right; margin: 0; font-variant-numeric: tabular-nums; }
  .ratings { border-top: 1px solid var(--line); padding-top: 10px; margin-top: 14px; }
  .ratings dl { align-items: center; }
  .line { display: flex; justify-content: space-between; gap: 5px; flex-wrap: wrap; color: var(--fg-2);
    font-size: var(--fs-xs); margin-top: 5px; }
  .grades { margin: 10px 0; display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px 12px; }
  .grades > div { background: var(--surface-2); padding: 5px 8px; border-radius: var(--r-sm); display: flex; align-items: center; gap: 7px; }
  .grades b, .minor { margin-left: auto; }
  .minor { margin-right: -5px; font-size: inherit; }
  .total { font-weight: 650; color: var(--accent-strong); }
</style>
