<script lang="ts">
  import { cellIndex, decodeMove, GRADE_NAMES } from '@uttt/core';
  import { hasSteps } from '../ai/ratingSettings';
  import type { RatedStep } from '../ai/ratings.svelte';
  import { recommendation } from '../decide/rate';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import Mark from '../Mark.svelte';
  import RatingMap from './RatingMap.svelte';
  import RatingMark from './RatingMark.svelte';
  import { assessmentLoss, certainty, explanation, firstChoice, gradeText, lossText, points, resultText, stepEvidence, tempoLabel } from './ratingText';

  let { step, entry, overview = $bindable() }: {
    step: number; entry?: RatedStep; overview: boolean;
  } = $props();

  const row = $derived(game.rows[step - 1]!);
  const player = $derived(row.player);

  const grid = $derived(game.projection.grid);
  const played = $derived.by(() => {
    if (entry) return entry.actual.id;
    const move = decodeMove(row.move);
    return cellIndex(grid, move.board, move.cell);
  });
  const ranked = $derived(entry?.choices ?? []);
  const byId = $derived(new Map(ranked.map(c => [c.actual.id, c])));
  const boards = $derived([...new Set(ranked.map(c => boardOf(c.actual.id)))].sort((a, b) => a - b));
  const first = $derived(entry && firstChoice(entry));
  const pick = $derived(recommendation(ranked));
  const best = $derived(pick?.grade === 'best' ? pick.actual : pick?.best);
  const ties = $derived(ranked.filter(c => c.grade === 'best' && c.exact === pick?.exact).length);
  const preferred = $derived(ranked.filter(c => c.tempo).length);
  const column = $derived(ranked.some(c => c.actual.low > 0 || c.actual.high < 1) ? '估分 / 已证' : '估分');
  const solved = $derived(entry?.analysis.proved === ranked.length);
  let local = $state<number>();
  let hover = $state<number>();
  const focus = $derived(hover ?? played);
  const selected = $derived(byId.get(focus) ?? entry);
  const board = $derived(overview ? boardOf(played) : hover === undefined ? local ?? boardOf(played) : boardOf(hover));
  let table = $state<HTMLDivElement>();

  function boardOf(id: number) { return Math.floor(id / grid.cells); }
  function label(id: number) {
    return boards.length > 1 ? (boardOf(id) + 1) + '宫' + (id % grid.cells + 1) + '格' : (id % grid.cells + 1) + ' 格';
  }

  function show(board?: number) {
    local = board;
    hover = undefined;
    reveal(board === undefined ? played : ranked.find(c => boardOf(c.actual.id) === board)?.actual.id ?? played);
  }

  function preview(id?: number) {
    const next = id !== undefined && byId.has(id) ? id : undefined;
    if (hover === next) return;
    hover = next;
    reveal(next ?? played);
  }

  function zoom(b: number) {
    show(overview && b !== boardOf(played) ? b : undefined);
    overview = !overview;
  }

  function reveal(id: number) {
    if (!table || !ranked.length) return;
    const row = table.children[1 + ranked.findIndex(c => c.actual.id === id)] as HTMLElement;
    if (row && (row.offsetTop < table.scrollTop + table.children[0]!.clientHeight || row.offsetTop + row.offsetHeight > table.scrollTop + table.clientHeight))
      table.scrollTop = row.offsetTop - (table.clientHeight - row.offsetHeight) / 2;
  }
  $effect(() => {
    if (!table || !ranked.length) return;
    const resize = new ResizeObserver(() => reveal(selected?.actual.id ?? played));
    resize.observe(table);
    return () => resize.disconnect();
  });
</script>

<div class="comparison">
  <div class="local">
    <div class="heading">
      <Mark {player} inline/>
      {#if !overview && boards.length > 1 && boards.includes(board)}
        <select aria-label="查看落点所在宫" value={board} onchange={e => show(+e.currentTarget.value)}>
          {#each boards as b}<option value={b}>第 {b + 1} 宫</option>{/each}
        </select>
      {:else}
        <strong class="truncate">{overview ? row.text : '第 ' + (board + 1) + ' 宫'}</strong>
      {/if}
      <div class="segments" role="group" aria-label="棋盘视图" style:--slot={overview ? 0 : 1}>
        <button aria-pressed={overview} aria-label="查看全局图" onclick={() => { if (!overview) zoom(board); }}>全局</button>
        <button aria-pressed={!overview} aria-label="查看局部图" onclick={() => { if (overview) zoom(board); }}>局部</button>
      </div>
    </div>
    <RatingMap {step} {player} {board} {overview} {byId} {played} {focus} onhover={preview} onzoom={zoom}/>
  </div>
  <div class="options">
    <div class="heading">
      <strong>候选落点</strong>{#if entry}<span class="count">{ranked.length}</span>{/if}
      {#if local !== undefined && local !== boardOf(played)}
        <button class="minor return" onclick={() => show(undefined)}>返回实着</button>
      {:else if pick?.tempo}
        <small>{tempoLabel(pick)} {preferred > 1 ? preferred + ' 处并列' : label(pick.actual.id)}</small>
      {:else if best}
        <small>首选 {ties > 1 ? ties + ' 处并列' : label(best.id)}</small>
      {/if}
    </div>
    <div class={['list scroll-y', { packed: ranked.length >= 9 }]} bind:this={table}>
      <div class="line labels">
        <span>落点</span><span>初看</span><span>{solved ? '已证结果' : column}</span><span>损失</span>
      </div>
      {#each ranked as rate (rate.actual.id)}
        {const c = $derived(rate.actual)}
        {const actual = $derived(played === c.id)}
        {const text = $derived(gradeText(rate))}
        <button class={['line option', { active: focus === c.id, played: actual }]}
          title={text + ((c.low > 0 || c.high < 1) && c.estimate !== undefined ? '\nAI 估分 ' + points(c.estimate) : '')}
          aria-pressed={selected?.actual === c}
          onpointerenter={e => { if (e.pointerType === 'mouse') hover = c.id; }}
          onpointerleave={() => hover = undefined} onblur={() => hover = undefined} onfocus={e => { if (e.currentTarget.matches(':focus-visible')) hover = c.id; }}
          onclick={() => hover = c.id}>
          <span class="name">
            <RatingMark grade={rate.grade} exact={rate.exact} brilliant={rate.brilliant} tempo={rate.tempo} size={20}/>
            <span class="sr-only">{text}，</span>
            <span class="spot">
              <span>{label(c.id)}</span>
              {#if actual}<small>实着</small>
              {:else if ties > 1 && rate.grade === 'best' && rate.exact === pick?.exact}<small>并列</small>
              {:else if c === best}<small>首选</small>
              {:else if c === first}<small>初选</small>{/if}
            </span>
          </span>
          <span>{points(c.weak)}</span>
          {#if c.exact}
            <span class={['known', { lost: c.score === 0 }]}>{resultText(c, true)}</span>
          {:else}
            <span>{c.low === .5 || c.high === .5 ? resultText(c) : points(c.estimate)}</span>
          {/if}
          <span>{assessmentLoss(rate)}</span>
        </button>
      {:else}
        <p class="waiting">本步暂无分析结果</p>
      {/each}
    </div>
  </div>
  <div class="verdict">
    {#if entry && selected}
      <div class="headline">
        <RatingMark grade={selected.grade} exact={selected.exact} brilliant={selected.brilliant} tempo={selected.tempo} size={23}/>
        <strong>{selected.actual === entry.actual ? '实着' : label(selected.actual.id)} · {selected.grade === 'unrated' ? '评级未定' : GRADE_NAMES[selected.grade]}{selected.brilliant ? ' · 妙手' : ''}{selected.tempo ? ' · ' + tempoLabel(selected) : ''}</strong>
        <span>{certainty(selected)}</span>
        {#if selected.loss !== null}<b>损失 {assessmentLoss(selected)} 分</b>{/if}
      </div>
      {#key selected.actual.id}
        <p class="scroll-y">
          {explanation(selected, entry.analysis)}
          <small>
            {stepEvidence(selected.actual, hasSteps(prefs.rating), !!(prefs.rating['prove'] || prefs.rating['idleProof']))}
            {#if selected.checks}两次复核损失为 {lossText(selected.checks[0])}、{lossText(selected.checks[1])} 分。{/if}
          </small>
        </p>
      {/key}
    {:else}
      <strong>实着 · {row.text}</strong>
      <p>分析本步，比较落子前的所有合法落点。切换步骤不会移动主棋盘。</p>
    {/if}
  </div>
</div>

<style>
  .comparison {
    --map-height: 280px;
    display: grid; grid-template-columns: min(var(--map-height), 43%) minmax(0, 1fr);
    gap: 14px 18px; padding-block: 14px;
  }
  .local, .options { min-width: 0; }
  .heading, .name, .headline { display: flex; align-items: center; gap: 6px; }
  .heading { height: 30px; margin-bottom: 8px; font-size: var(--fs-md); }
  .segments { width: 96px; margin-left: auto; flex: none; }
  .segments button { min-height: 24px; font-size: var(--fs-xs); }
  .count { color: var(--fg-3); font-size: var(--fs-sm); }
  small { font-size: var(--fs-xs); color: var(--fg-2); }
  .heading small, .return { margin-left: auto; }
  select { padding: 2px 6px; height: 28px; font-weight: 600; font-size: var(--fs-sm); }
  .options, .list { display: flex; flex-direction: column; }
  .options { --columns: minmax(0, 1fr) 13% 27% max(46px, 15%); }
  .list { position: relative; contain: size; min-height: 148px; flex: 1; }
  .line {
    display: grid; align-items: center; grid-template-columns: var(--columns); gap: 4px; text-align: right;
    padding: 0 8px; color: var(--fg); border: 0; border-bottom: 1px solid var(--line); border-radius: 0;
  }
  .line > span:first-child { text-align: left; }
  .labels {
    position: sticky; top: 0; z-index: 1; flex: 0 0 28px;
    font-size: var(--fs-xs); color: var(--fg-2); background: var(--surface-2);
  }
  .option { flex: 1 0 28px; max-height: 40px; font-size: var(--fs-sm); }
  @container (min-width: 571px) {
    .packed .option { flex: 0 0 max(25px, (100% - 28px) / 9); }
  }
  .option.played { box-shadow: inset 3px 0 var(--accent); font-weight: 600; }
  .option.active, .option:hover:not(:disabled) { background: var(--accent-soft); }
  .option:focus-visible { outline-offset: -2px; }
  .name { gap: 5px; }
  .spot { display: flex; flex-wrap: wrap; align-items: center; column-gap: 5px; white-space: nowrap; line-height: 1.13; }
  .name small { font-size: 11px; color: var(--accent-strong); }
  .known { font-variant-numeric: tabular-nums; color: var(--accent-strong); font-size: var(--fs-xs); line-height: 1.15; text-wrap: balance; }
  .known.lost { color: var(--danger); }
  .verdict {
    grid-column: 1 / -1; display: grid; align-content: start; align-items: center; gap: 5px;
    grid-template-rows: minmax(24px, auto) 3lh;
    background: var(--surface-2); border-radius: var(--r-sm); padding: 11px 12px;
  }
  .waiting { margin: auto; color: var(--fg-3); }
  .headline { flex-wrap: wrap; gap: 4px 8px; }
  .headline > span { color: var(--fg-2); font-size: var(--fs-xs); }
  .headline strong, .headline b { font-size: var(--fs-md); }
  .headline b { font-weight: 550; margin-left: auto; white-space: nowrap; }
  .verdict small { color: var(--fg-3); display: block; }
  .verdict p { margin: 0; color: var(--fg-2); align-self: stretch; }
  @container (max-width: 644px) {
    .comparison { column-gap: 12px; }
    .line { padding-inline: 5px; gap: 3px; }
  }
  @container (max-width: 570px) {
    .comparison { grid-template-columns: minmax(0, 1fr); gap: 10px; padding-block: 10px; }
    .local { width: min(100%, 236px); margin: auto; }
    .heading { margin-bottom: 5px; }
    .list { flex: 0 0 232px; }
    .option { flex: 0 0 34px; }
    .headline > span { order: 1; flex-basis: 100%; }
    .verdict { grid-template-rows: minmax(48px, auto) 4lh; }
  }
  @container (max-width: 400px) {
    .verdict { padding-inline: 9px; grid-template-rows: minmax(48px, auto) 5lh; }
    .line { padding-inline: 5px; font-size: var(--fs-xs); }
  }
  @container (max-width: 350px) {
    .options { --columns: minmax(0, 1fr) 33px 75px 43px; }
    .name { gap: 3px; }
    .headline { column-gap: 5px; }
    .headline strong, .headline b { font-size: var(--fs-xs); }
  }
</style>
