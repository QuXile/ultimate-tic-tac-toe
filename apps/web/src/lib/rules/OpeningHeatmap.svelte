<script lang="ts">
  import type { Snippet } from 'svelte';
  import {
    asBoardId, asCellId, fairnessRates, flatIndex, formatCount, formatPercent1, symmetricPositions, type Grid, type WinRateBudget,
  } from '@uttt/core';
  import { openingScore, percentages, precision } from '../decide/rate';
  import { MIN_OPENING_SAMPLES, masksForStarts, openingResult, rankOpenings } from '../decide/opening';
  import { gridPaths } from '../board/geometry';
  import { params } from '../params.svelte';
  import type { AnalysisSnapshot } from '../ai/fairness';
  import { prefs } from '../prefs.svelte';
  import { game } from '../game.svelte';
  import Mark from '../Mark.svelte';
  import RateBar from '../RateBar.svelte';

  let { grid, masks, selected, hover, report, budget, status, onselect, onapply }: {
    grid: Grid; masks: readonly number[] | null; selected: number;
    hover?: { board: number; cell?: number }; report: AnalysisSnapshot; budget: WinRateBudget;
    status: Snippet; onselect: (index: number) => void; onapply?: (masks: number[]) => void;
  } = $props();

  const pattern = $props.id();
  const width = $derived(grid.cols ** 2);
  const height = $derived(grid.rows ** 2);
  const total = $derived(width * height);
  const squares = $derived.by(() => {
    const cells = [], byLocation: number[] = [];
    for (let i = 0; i < total; i++) {
      const board = Math.floor(i / grid.cells), cell = i % grid.cells;
      const n = flatIndex(grid, asBoardId(board), asCellId(cell));
      const x = n % width, y = Math.floor(n / width);
      byLocation[n] = i;
      cells.push({ board, cell, x, y, box: `M${x} ${y}h1v1h-1Z` });
    }
    return { cells, byLocation };
  });
  const lines = $derived(gridPaths(width, height, grid.cols, grid.rows));
  const excluded = $derived(squares.cells.map(s => masks && !(masks[s.board]! & 1 << s.cell)));
  const slashes = $derived(squares.cells.map(({ x, y }, i) => {
    if (!excluded[i]) return '';
    return prefs.colorBlind ? `M${x + .58} ${y + .92}l.34-.34` : `M${x + .21} ${y + .79}l.58-.58`;
  }).join(''));
  const tools = $derived(params.ruleTools);
  const map = $derived(rankOpenings(grid, report));
  const bands = $derived(Array.from(map.shades, ([shade, cells]) => ({
    shade, path: cells.map(i => squares.cells[i]!.box).join(''),
  })));
  const complete = $derived(report.covered === total);
  const choice = $derived(tools.choice);
  const picks = $derived(complete ? map[choice] : []);
  const suggested = $derived(masksForStarts(grid, picks));
  const applied = $derived(picks.length > 0 && masks?.every((v, b) => v === suggested[b]));
  let inspect = $state<number>();
  const board = $derived(hover && hover.board < grid.boards ? hover.board : Math.floor(selected / grid.cells));
  const whole = $derived(hover && hover.cell === undefined);
  const marked = $derived(board * grid.cells + (hover?.cell !== undefined && hover.cell < grid.cells ? hover.cell : selected % grid.cells));
  const current = $derived(whole ? map.local[board]![0] ?? marked : inspect !== undefined && inspect < total ? inspect : marked);
  const square = $derived(squares.cells[current]!);
  const label = $derived(`第 ${square.board + 1} 宫第 ${square.cell + 1} 格`);
  const availability = $derived(!masks ? '待选格' : excluded[current] ? '受限' : '可选');
  const boards = $derived(whole ? [...new Set((report.symmetry[current] ?? [current]).map(i => Math.floor(i / grid.cells)))] : []);
  const editing = $derived(hover?.cell !== undefined && tools.symmetry && !!onapply);
  const linked = $derived.by(() => {
    if (whole) return boards.flatMap(b => map.local[b]!);
    if (editing) return [...new Set(symmetricPositions(grid, board, square.cell))];
    if (hover) return report.symmetry[current] ?? [];
    return inspect === undefined && picks.includes(current) ? picks : [];
  });
  const outlines = $derived(linked.map(i => {
    if (i === current) return '';
    const s = squares.cells[i]!;
    return `M${s.x + .1} ${s.y + .1}h.8v.8h-.8Z`;
  }).join(''));

  function choose(kind: 'best' | 'even') {
    tools.choice = kind;
    onselect(map[kind][0]!);
  }

  function locate(event: MouseEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.floor((event.clientX - box.left) * width / box.width);
    const y = Math.floor((event.clientY - box.top) * height / box.height);
    return squares.byLocation[Math.max(0, Math.min(height - 1, y)) * width + Math.min(width - 1, Math.max(0, x))];
  }

  const direct = $derived(budget.neural?.mode === 'value');
  const continuous = $derived(!direct && !prefs.options.heatmapTolerance);
  const point = $derived(report.points[current]);
  const result = $derived(openingResult(point));
  const rate = $derived(result ? percentages(result) : null);
  const tally = $derived(point?.tally);
</script>

<div class="visual">
  {@render status()}
  <div class="detail">
    <div class="legend"><span>偏<Mark inline player={1}/></span><i></i><span>均衡</span><i></i><span>偏<Mark inline player={0}/></span></div>
    <div class="map" style:--aspect={Math.max(.4, Math.min(1.7, width / height))}
      role="img" aria-label="首步热力图，已评 {report.covered} / {total} 格"
      onpointermove={event => { if (event.pointerType === 'mouse') inspect = locate(event); }}
      onpointerleave={() => inspect = undefined}>
      <svg viewBox="0 0 {width} {height}" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <pattern id={pattern} width="1" height="1" patternUnits="userSpaceOnUse">
            <circle cx=".5" cy=".5" r=".09" fill="var(--line-strong)"/>
          </pattern>
          {#if prefs.colorBlind}
            {#each [0, 1] as player}
              <pattern id="{pattern}-{player}" width="1" height="1" patternUnits="userSpaceOnUse"
                fill="none" stroke="var(--fg)" stroke-width=".065" stroke-linecap="round">
                {#if player === 0}<path d="M.33 .33l.34 .34m0-.34L.33 .67"/>
                {:else}<circle cx=".5" cy=".5" r=".2"/>{/if}
              </pattern>
            {/each}
          {/if}
        </defs>
        <rect width={width} height={height} fill="url(#{pattern})"/>
        <g class="bands" opacity={bands.length ? 1 : 0}>
          {#each bands as {shade, path} (shade)}
            {const player = $derived(shade >= 0 ? 0 : 1)}
            <path d={path} fill="color-mix(in srgb, var(--mark-{player}) {Math.abs(shade) * (prefs.colorBlind ? 1.3 : 2)}%, var(--surface))"/>
            {#if prefs.colorBlind && shade !== 0}
              <path d={path} fill="url(#{pattern}-{player})"/>
            {/if}
          {/each}
        </g>
        <path d={lines.fine} stroke="var(--board-line)" vector-effect="non-scaling-stroke"/>
        <path d={lines.bold} stroke="var(--board-rail)" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
        {#if slashes}
          <path class="limits" d={slashes} stroke="var(--fg-2)" stroke-linecap="round"
            opacity={tools.showLimits ? .55 : 0} stroke-width="1.25" vector-effect="non-scaling-stroke"/>
        {/if}
        {#each boards as b (b)}
          <rect class="board-focus" x={b % grid.cols * grid.cols + .05} y={Math.floor(b / grid.cols) * grid.rows + .05}
            width={grid.cols - .1} height={grid.rows - .1} fill="none" stroke={b === board ? 'var(--fg)' : 'var(--accent-strong)'}
            stroke-width={b === board ? 2.5 : 2} stroke-dasharray={b === board ? 'none' : '5 3'} vector-effect="non-scaling-stroke"/>
        {/each}
        {#if outlines}
          <path d={outlines} fill="none" stroke="var(--accent-strong)" stroke-width="2" vector-effect="non-scaling-stroke"/>
        {/if}
        {#if !whole || result}
          <rect class="cell-focus" x={square.x + .05} y={square.y + .05} width=".9" height=".9" fill="none" stroke="var(--fg)"
            stroke-dasharray={inspect === undefined ? 'none' : '4 3'} stroke-width="2" vector-effect="non-scaling-stroke"/>
        {/if}
      </svg>
    </div>
    <div class="progress">
      <span>已评 {report.covered} / {total}{direct || continuous ? '' : ' · 达标 ' + report.settled}</span>
      {#if masks}
        <label title="用斜线标记首步不可选的格子"><input type="checkbox" bind:checked={tools.showLimits} disabled={!slashes}/>标出受限格</label>
      {/if}
    </div>
  </div>
  <p class="tone-note"><Mark inline player={0}/> 胜计 1 分，和棋计半分。
    {#if budget.neural}
      {game.modelName(budget.neural.model)}{direct ? '直接预测。' : '先预测，满 ' + MIN_OPENING_SAMPLES + ' 局后显示对弈结果。'}
    {:else}
      {budget.movePlayouts ? 'MCTS 逐手对弈' : 'MCTS 快速模拟'}{continuous ? '，持续采样。' : '，达标即停。'}
    {/if}
    {#if report.groups.length && report.groups.length < total}
      {total} 格按对称性合并为 {report.groups.length} 组{direct ? '，每组预测一次。' : '。'}
    {/if}
  </p>
  <div class="key tone-note"><span>当前查看</span><span>{editing ? '同步修改的位置' : '对称或并列位置'}</span></div>
</div>
<div class="readout">
  <div class="info">
    <div>
      <strong>{label}</strong>
      <span>{whole && result ? '宫内最均衡' : availability}</span>
      <b><Mark inline player={0}/> <span>得分</span> {result ? formatPercent1(openingScore(result)) : '—'}</b>
    </div>
    <RateBar {rate} empty={report.error ? '评估失败' : report.state === 'paused' ? '已暂停' : '等待评估'}/>
    <small>
      {#if result && 'probabilities' in result}
        模型预测{direct ? '' : ' · 已对弈 ' + (tally?.playouts ?? 0) + ' 局'}
      {:else if tally?.playouts}
        {budget.movePlayouts || budget.neural ? `对弈 ${formatCount(tally.playouts)} 局` : `模拟 ${formatCount(tally.playouts)} 次`}
        <span class="precision">{tally.playouts < MIN_OPENING_SAMPLES ? '样本较少' : precision(tally.playouts, fairnessRates(tally).halfWidth!)}</span>
      {:else}尚无读数{/if}
    </small>
  </div>
  <div class="actions">
    <button aria-pressed={choice === 'best'} aria-label="先手得分最高" title="列出先手得分最高的所有起点" disabled={!complete} onclick={() => choose('best')}><Mark inline player={0}/> 得分最高</button>
    <button aria-pressed={choice === 'even'} title="按未舍入的得分比较，与 50% 等距的起点全部列出" disabled={!complete} onclick={() => choose('even')}>最接近均衡</button>
    {#if onapply}
      <button class="primary" disabled={!picks.length || applied} title="将下方起点设为首步可选格"
        onclick={() => { onselect(picks[0]!); onapply?.(suggested); }}>{applied ? '已应用' : '应用'}{picks.length ? ' ' + picks.length + ' 格' : ''}</button>
    {/if}
  </div>
  <div class="picks scroll-y" role="group" aria-label="{choice === 'even' ? '最接近均衡' : '得分最高'}，共 {picks.length} 格">
    {#if complete}
      {#each picks as i (i)}
        {const s = $derived(squares.cells[i]!)}
        <button aria-current={current === i ? 'true' : undefined} onclick={() => onselect(i)}
          aria-label="定位第 {s.board + 1} 宫第 {s.cell + 1} 格">{s.board + 1} 宫 {s.cell + 1} 格</button>
      {/each}
    {:else}
      <p class="tone-note">评完全部起点后，可查看并列结果。</p>
    {/if}
  </div>
</div>

<style>
  .visual, .readout { min-width: 0; }
  .visual { border-top: 1px solid var(--line); padding-top: 14px; }
  .tone-note { margin-top: 8px; }
  .key { display: flex; gap: 14px; }
  .key span { display: inline-flex; gap: 5px; align-items: center; }
  .key span::before { content: ''; width: 10px; height: 10px; border: 2px solid var(--fg); }
  .key span:last-child::before { border-color: var(--accent-strong); }
  .readout { display: grid; align-content: start; gap: 8px; }
  .detail { display: grid; justify-items: center; gap: 8px; }
  .legend, .actions, .progress, .info div, label { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .legend, .actions, .info, .detail .progress { width: 100%; }
  .legend, .progress, .info small { color: var(--fg-2); font-size: var(--fs-xs); }
  .legend i { height: 6px; flex: 1; background: linear-gradient(90deg, var(--mark-1), var(--surface)); }
  .legend i:last-of-type { background: linear-gradient(90deg, var(--surface), var(--mark-0)); }
  label { cursor: pointer; min-height: 24px; }
  label:has(:disabled) { color: var(--fg-3); cursor: default; }
  input { margin: 0; accent-color: var(--primary); }
  .map {
    width: min(100% - 4px, var(--map-height, 324px) * var(--aspect)); aspect-ratio: var(--aspect);
    padding: 0; border: 0; border-radius: 2px; box-shadow: 0 0 0 2px var(--board-rail);
    overflow: hidden; background: var(--surface); touch-action: manipulation;
  }
  .map svg { display: block; width: 100%; height: 100%; pointer-events: none; }
  .bands { transition: opacity var(--reveal) var(--ease); }
  .limits { transition: opacity var(--dur) var(--ease); }
  .info { display: grid; gap: 7px; background: var(--surface-2); border-radius: var(--r-sm); padding: 9px 12px; }
  .info div { white-space: nowrap; }
  .info div > span { color: var(--fg-3); font-size: var(--fs-xs); }
  .info b { margin-left: auto; }
  .precision { display: inline-block; }
  .precision::before { content: '· '; }
  .actions button { flex: 1; min-height: 32px; padding: 4px 1px; font-size: var(--fs-xs); white-space: nowrap; }
  .actions button[aria-pressed] { color: var(--fg-2); }
  .actions button[aria-pressed=true] { border-color: var(--accent); color: var(--accent-strong); background: var(--accent-soft); }
  .picks {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); gap: 4px;
    height: 56px; align-content: start; overscroll-behavior: contain; scrollbar-gutter: auto;
  }
  .picks button { padding: 2px; min-height: 26px; border: 0; color: var(--fg-2); background: var(--surface-2); font-size: var(--fs-xs); white-space: nowrap; }
  .picks button:hover, .picks button[aria-current] { color: var(--accent-strong); background: var(--accent-soft); }
  .picks button:focus-visible { outline-offset: -2px; }
  .picks .tone-note { margin: 0; grid-column: 1 / -1; }
  @container (min-width: 500px) {
    .visual { grid-area: heat; padding: 0 18px 0 0; border: 0; border-right: 1px solid var(--line); align-self: stretch; }
    .readout { grid-area: reading; }
  }
  @container (max-width: 499px) {
    .visual { --map-height: clamp(156px, 94dvh - 620px, 240px); padding-top: 9px; }
    .key { display: none; }
    .detail { gap: 6px; }
    .tone-note { margin-top: 4px; }
  }
  .readout, .detail { container-type: inline-size; }
  @container (max-width: 325px) {
    .info { padding: 7px; font-size: 12px; }
    .actions { gap: 3px; }
    .actions button { font-size: 11px; }
    .info small { min-height: 2lh; }
    .precision { display: block; }
    .precision::before { content: none; }
    .picks { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .picks button { font-size: 11px; word-spacing: -1px; }
  }
  @container (max-width: 278px) {
    .info div { gap: 3px; }
    .info div > span { font-size: 11px; }
    .info b span { display: none; }
    .picks button { padding-inline: 0; word-spacing: -2px; }
  }
  @container (max-width: 260px) {
    .progress { gap: 3px; font-size: 11px; }
    .actions button[aria-pressed] :global(svg) { display: none; }
  }
  @container (max-width: 234px) {
    .info div { font-size: 11px; }
    .picks { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .progress { flex-wrap: wrap; }
  }
</style>
