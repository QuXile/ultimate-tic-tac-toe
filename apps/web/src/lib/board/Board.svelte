<script module lang="ts">
  import {
    asBoardId, asCellId, describeMove, ordinalOf, position, routingOf, ruleById,
    type Grid, type Move,
  } from '@uttt/core';
  import { banLabel } from '../decide/gate';
  import type { CellView, Snap } from '../decide';
  import { playerName } from '../settings/format';

  type Group = readonly CellView[];

  function groupRenderer() {
    let previous: readonly Group[] = [];
    return (cells: Group, grid: Grid) => {
      const result: Group[] = [];
      for (let board = 0; board < grid.boards; board++) {
        const offset = board * grid.cells;
        const old = previous[board];
        const same = old?.length === grid.cells && old.every((a, i) => {
          const b = cells[offset + i]!;
          return a === b || (a.step === b.step && a.player === b.player &&
            a.hollow === b.hollow && a.ahead === b.ahead && a.last === b.last &&
            a.legal === b.legal && a.available === b.available);
        });
        result.push(same ? old : cells.slice(offset, offset + grid.cells));
      }
      previous = result;
      return result;
    };
  }

  function moveOf(cell: CellView): Move {
    return { board: asBoardId(cell.board), cell: asCellId(cell.cell) };
  }

  function stepTitle(cell: CellView): string {
    return `第 ${cell.step} 步` + (cell.hollow ? '，推演落子' : '') + (cell.ahead ? '，尚未走到' : '');
  }

  function cellSpeech(cell: CellView): string {
    const name = describeMove(moveOf(cell));
    if (cell.player === null) return name + (cell.legal ? '，可落子' : '，空格');
    return `${name}，${playerName(cell.player)}，${stepTitle(cell)}`;
  }

  function routeFrom(archive: Snap['archive'], grid: Grid) {
    const rule = ruleById(archive.config.ruleId);
    const state = position(rule, archive, grid, archive.cursor);
    const player = rule.current(state);
    return (cell: CellView, engine?: string) => {
      const move = moveOf(cell);
      const next = rule.apply(state, grid, move);
      const legal = rule.legal(next, grid);
      const targets = new Set<number>();
      for (const candidate of legal) targets.add(candidate.board);
      const parts = [(engine ? `${engine} 建议` : '') + describeMove(move)];
      const previous = state.owners[move.board];
      const owner = next.owners[move.board];
      if (previous !== owner) parts.push(owner === null ? '解除本宫归属' : previous === null ? '获得本宫归属' : '转移本宫归属');
      const gained = next.scores[player] - state.scores[player];
      const lost = state.scores[player ? 0 : 1] - next.scores[player ? 0 : 1];
      if (gained) parts.push(`得 ${gained} 分`);
      if (lost) parts.push(`对方减 ${lost} 分`);
      if (!legal.length) {
        const after = rule.view(next, grid, []);
        if (after.endReason) parts.push(after.endReason);
        const outcome = rule.outcome(next, grid);
        parts.push(outcome?.kind === 'win' ? outcome.winner === player ? '本步获胜' : '本步落败'
          : outcome?.kind === 'draw' ? '和棋' : '本局结束');
      } else {
        parts.push(targets.size === 1
          ? `对方到${ordinalOf(legal[0]!.board)}宫${engine ? '，可选 ' + legal.length + ' 格' : ''}`
          : `对方可选 ${targets.size} 个宫`);
      }
      return { targets, message: parts.join(' · ') };
    };
  }
</script>

<script lang="ts">
  import { game } from '../game.svelte';
  import Mark from '../Mark.svelte';
  import {
    boardMetrics, dotPath, entryCell, gridPaths, nextFocus, scorePaths, STEP_MIN_CELL_PX, winningPaths,
  } from './geometry';

  let { suggestion, engine, showTargets, onRoute }: {
    engine: string;
    suggestion: Move | null;
    showTargets: boolean;
    onRoute: (message: string | null) => void;
  } = $props();

  const projection = $derived(game.projection);
  const archive = $derived(projection.archive);
  const grid = $derived(projection.grid);
  const preview = $derived(game.previewBoard);
  const mapping = $derived(archive.config.settings['routing']);
  const targets = $derived(routingOf(grid, mapping));
  const view = $derived(preview?.view ?? projection.view);
  const boards = $derived(preview?.boards ?? game.boards);
  const cells = $derived(preview?.cells ?? game.cells);
  const trial = $derived(preview?.trial ?? game.speculating);
  const current = $derived(preview?.current ?? projection.current);
  const group = groupRenderer();
  const groups = $derived(group(cells, grid));

  let width = $state(0);
  let height = $state(0);
  const metrics = $derived(boardMetrics(width, height, grid.cols, grid.rows));
  const showSteps = $derived(metrics.cellPx >= STEP_MIN_CELL_PX);
  const scores = $derived(scorePaths(view, grid, metrics, game.goals.crossK));
  const victories = $derived(game.goals.winMacro ? winningPaths(view, { ...grid, k: game.goals.macroK }, metrics) : []);

  const opening = $derived(!preview && !archive.cursor && projection.legal.length < cells.length);
  const idle = $derived(projection.run === 'idle' && !preview);
  const gridLines = $derived(gridPaths(grid.cols, grid.rows).fine);
  let aim = $state<number | null>(null);
  let touchStart: number | null = null;
  const predict = $derived(routeFrom(archive, grid));
  const advised = $derived(!preview && suggestion ? cells[suggestion.board * grid.cells + suggestion.cell] : null);
  const advice = $derived(advised ? predict(advised, engine) : null);
  const hover = $derived(!preview && aim !== null ? cells[aim] : null);
  const route = $derived(hover?.legal && hover !== advised ? predict(hover) : advice);
  $effect(() => {
    const ban = hover && !hover.legal ? boards[hover.board]?.ban : null;
    onRoute(hover && ban != null ? `第 ${hover.board + 1} 宫${banLabel(ban)}` : route?.message ?? null);
  });

  let canvas: HTMLDivElement;
  let nav = $state<number | null>(null);
  const entry = $derived(entryCell(cells, grid));
  const tabbable = $derived(nav !== null && nav < cells.length ? nav : entry);

  function keydown(event: KeyboardEvent, cell: CellView) {
    const index = nextFocus(cell, grid, event.key, event.ctrlKey || event.metaKey);
    if (index === undefined) return;
    event.preventDefault();
    const board = Math.floor(index / grid.cells);
    const button = canvas.querySelector<HTMLElement>(`[data-board="${board}"], [data-cell="${board}-${index % grid.cells}"]`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    nav = index;
    aim = cells[index]?.legal ? index : null;
  }

  function press(event: PointerEvent, cell: CellView) {
    touchStart = event.pointerType === 'touch' && cell.legal ? event.timeStamp : null;
    if (touchStart !== null) aim = cell.index;
  }

  function choose(event: MouseEvent, cell: CellView) {
    aim = null;
    if (event.detail && touchStart !== null && event.timeStamp - touchStart >= 400) return;
    game.play(cell.board, cell.cell);
  }

  function jump(event: MouseEvent | KeyboardEvent, step: number) {
    event.stopPropagation();
    event.preventDefault();
    game.setPosition(step);
  }
</script>

<div class="canvas" bind:this={canvas} bind:clientWidth={width} bind:clientHeight={height}>
  <div
    class={['macro', {
      focused: view.selectable.length > 0 && view.selectable.length < grid.boards,
      compact: !showSteps,
    }]}
    style:width="{metrics.macroW}px"
    style:height="{metrics.macroH}px"
    style:--outer="{metrics.outer}px"
    style:--inner="{metrics.inner}px"
    style:--cell="{metrics.cellPx}px"
    style:--cols={grid.cols}
    style:--rows={grid.rows}
  >
    {#each groups as groupCells, board}
      {const info = $derived(boards[board]!)}
      {const owner = $derived(info.owner)}
      {const ban = $derived(info.ban)}
      {const diagram = $derived(!showTargets && (idle || !info.playable && groupCells.every(cell => cell.player === null)))}
      {const aimed = $derived(hover?.board === board && (hover.legal || hover === advised) ? hover.index : -1)}
      <div
        class={['board', {
          playable: info.playable,
          owned: info.owner !== null,
          drawn: ban === 'full' && owner === null && !view.lines && !view.flatLines,
        }]}
        data-ban={ban === null || ban === 'full' ? undefined : ban}
        style:--turn={info.playable ? `var(--mark-${current})` : undefined}
        style:--turn-ink={showTargets && info.playable ? `var(--ink-${current})` : undefined}
      >
        {#if route && route.targets.size < grid.boards && route.targets.has(board)}
          <svg class={['destination', { free: route.targets.size > 1 }]} style:--next="var(--mark-{1 - current})" aria-hidden="true">
            <rect width="100%" height="100%"/>
          </svg>
        {/if}
        {#if diagram}
          {const focus = $derived(groupCells[tabbable - board * grid.cells])}
          {const at = $derived(focus ?? groupCells[0]!)}
          {const mask = $derived(opening ? groupCells.reduce((m, c) => c.available ? m | 1 << c.cell : m, 0) : 0)}
          {#if idle && showSteps}<span class="index num" aria-hidden="true">{board + 1}</span>{/if}
          <button class="diagram" data-board={board} tabindex={focus ? 0 : -1} aria-disabled="true"
            aria-label={idle ? describeMove(moveOf(at)) + (at.available ? `，首步可选，指向第 ${targets[at.cell]! + 1} 宫` : '，首步受限') : cellSpeech(at)}
            onkeydown={e => keydown(e, at)} onclick={() => game.play(board, at.cell)}
            onfocusin={() => nav = at.index} onfocusout={() => nav = null}>
            <svg viewBox="0 0 {grid.cols} {grid.rows}" preserveAspectRatio="none" fill="none" aria-hidden="true">
              <path d={gridLines} stroke="var(--divider)" vector-effect="non-scaling-stroke"/>
              {#if mask}
                <path class="starts" d={dotPath(mask, grid.cols)} stroke-linecap="round" vector-effect="non-scaling-stroke"/>
              {/if}
              {#if focus}
                <rect x={focus.cell % grid.cols} y={Math.floor(focus.cell / grid.cols)} width="1" height="1" stroke-width="4" vector-effect="non-scaling-stroke"/>
              {/if}
            </svg>
          </button>
        {:else}
          {#each groupCells as cell}
            {const advisedHere = $derived(advised?.index === cell.index)}
            {const dest = $derived(cell.available && !preview && cell.player === null ? targets[cell.cell]! + 1 : null)}
            <button
              type="button"
              class={['cell', {
                playable: cell.legal,
                last: cell.last,
                topRight: cell.cell === grid.cols - 1,
                bottomLeft: cell.cell === grid.cells - grid.cols,
                ghost: aimed === cell.index,
                suggested: advisedHere,
                opening: opening && cell.available,
              }]}
              data-destination={showTargets && dest ? dest : undefined}
              data-cell="{cell.board}-{cell.cell}"
              tabindex={cell.index === tabbable ? 0 : -1}
              aria-disabled={cell.legal ? undefined : 'true'}
              aria-label={cellSpeech(cell) + (owner !== null ? `，本宫归${playerName(owner)}` : '')
                + (ban === null ? '' : '，' + (owner === null ? '本宫' : '') + banLabel(ban))
                + (dest ? `，指向第 ${dest} 宫` : '') + (advisedHere ? `，${engine} 建议` : '')}
              onpointerdown={event => press(event, cell)}
              oncontextmenu={event => { if (touchStart !== null) event.preventDefault(); }}
              onclick={event => choose(event, cell)}
              onkeydown={event => keydown(event, cell)}
              onfocusin={event => {
                nav = cell.index;
                if (event.currentTarget.matches(':focus-visible')) aim = cell.index;
              }}
              onfocusout={() => { nav = null; aim = null; }}
              onpointerover={event => { if (event.pointerType !== 'touch') aim = cell.index; }}
              onpointerout={() => { aim = null; }}
            >
              {#if advisedHere}
                {const col = $derived(cell.cell % grid.cols)}
                <svg class="bulb" viewBox={showSteps ? '0 0 32 32' : '3 5 26 26'} aria-hidden="true"
                  style:--dx={col === 0 ? 1 : col === grid.cols - 1 ? -1 : 0}
                  style:--dy={cell.cell < grid.cols ? 1 : cell.cell >= grid.cells - grid.cols ? -1 : 0}
                  fill="none" stroke="currentColor"
                  stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                  {#if showSteps}<path class="rays" d="M16 2v2M6.5 5.5 8 7M24 7l1.5-1.5M2 14h2m24 0h2"/>{/if}
                  <path fill="currentColor" d="M12.5 22C12.5 19 9 18 9 14a7 7 0 1 1 14 0c0 4-3.5 5-3.5 8Z"/>
                  <path stroke="var(--surface)" stroke-width="1.7" d="m13.5 14.5 2.5 2.4 2.5-2.4M16 17v4"/>
                  <path d="M13 25.5h6M14.7 29h2.6"/>
                </svg>
              {:else if aimed === cell.index}
                <span class="slot"><Mark player={current} hollow={trial} /></span>
              {:else if cell.player !== null}
                <span class={['slot', { ahead: cell.ahead }]}>
                  <Mark player={cell.player} hollow={cell.hollow} />
                </span>
              {/if}

              {#if showSteps && cell.step !== null}
                <span
                  class={['step num', { hollow: cell.hollow, ahead: cell.ahead }]}
                  role="button"
                  tabindex="-1"
                  title={stepTitle(cell)}
                  aria-label="跳到第 {cell.step} 步"
                  onclick={event => jump(event, cell.step!)}
                  onkeydown={event => {
                    if (event.key === 'Enter' || event.key === ' ') jump(event, cell.step!);
                  }}
                >{cell.step}</span>
              {/if}
            </button>
          {/each}
        {/if}

        {#if info.owner !== null}
          <span class="watermark" aria-hidden="true"><Mark player={info.owner} /></span>
        {/if}
        {#if ban !== null && ban !== 'full'}
          <svg class="ban" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
            {#if ban === 'both'}
              <circle cx="12" cy="12" r="9" />
              <path d="M5.7 5.7 18.3 18.3" />
            {:else}
              {#if ban === 0}<path d="M4 4l11 11M15 4 4 15" stroke-width="3" />
              {:else}<circle cx="9.5" cy="9.5" r="6.8" stroke-width="2.9" />{/if}
              <circle cx="17.5" cy="17.5" r="6" fill="currentColor" stroke="var(--paper)" stroke-width="1.5" />
              <path d="M14.8 17.5h5.4" stroke="var(--surface)" stroke-width="1.9" />
            {/if}
          </svg>
        {/if}
      </div>
    {/each}

    {#if scores.length || victories.length}
      <svg class="lines" viewBox="0 0 {metrics.macroW} {metrics.macroH}" aria-hidden="true">
        {#each scores as line}
          <polyline points={line.points} class="mark-{line.player}" />
        {/each}
        {#each victories as line}
          <polyline points={line.points} class="halo" />
          <polyline points={line.points} class="victory mark-{line.player}" />
        {/each}
      </svg>
    {/if}
  </div>
</div>

<style>
  .canvas {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    contain: layout size;
  }

  .macro,
  .board {
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
    position: relative;
  }

  .macro {
    --corner: clamp(2px, calc(var(--cell) * .085), 6px);
    --stroke: clamp(2px, calc(var(--cell) * .075), 5px);
    --rim: clamp(1.5px, calc(var(--cell) * .045), 3px);
    gap: var(--outer);
    padding: var(--outer);
    border-radius: calc(var(--corner) + var(--outer));
    background: var(--board-rail);
    box-shadow: var(--shadow-1);
    isolation: isolate;
    user-select: none;
  }

  .board {
    --paper: var(--surface);
    --divider: var(--board-line);
    gap: var(--inner);
    min-width: 0;
    min-height: 0;
    background: var(--divider);
    border-radius: var(--corner);
    overflow: hidden;
    contain: layout paint;
  }

  .focused .board:not(.playable) { --paper: var(--surface-2); }
  .focused .board.playable {
    --paper: color-mix(in srgb, var(--turn) 13%, var(--surface));
    --divider: color-mix(in srgb, var(--turn) 38%, var(--surface));
  }

  .board::before {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    pointer-events: none;
    z-index: 1;
  }
  .focused .board.playable::before {
    content: '';
    box-shadow: inset 0 0 0 var(--rim) var(--turn);
  }
  .destination {
    --offset: calc(var(--rim) / 2);
    position: absolute;
    top: var(--offset);
    left: var(--offset);
    width: calc(100% - 2 * var(--offset));
    height: calc(100% - 2 * var(--offset));
    overflow: visible;
    pointer-events: none;
    z-index: 1;
    fill: color-mix(in srgb, var(--next) 5%, transparent);
    stroke: var(--next);
    stroke-width: var(--rim);
    stroke-dasharray: calc(var(--rim) * 3.2) calc(var(--rim) * 1.8);
  }
  .destination.free { opacity: .7; fill: none; }
  .destination rect { rx: max(0px, var(--corner) - var(--offset)); }
  .focused .board.playable .destination {
    --offset: calc(var(--rim) * 1.5 + 1px);
    fill: none;
  }
  .board[data-ban="0"] { --ban: var(--ink-0); }
  .board[data-ban="1"] { --ban: var(--ink-1); }
  .board[data-ban="both"] { --ban: var(--fg-2); }
  .board[data-ban]:not(.playable)::before {
    content: '';
    --stripe: color-mix(in srgb, var(--ban) 10%, transparent);
    background: repeating-linear-gradient(135deg, transparent 0 7px, var(--stripe) 7px 9px);
  }
  .ban {
    position: absolute;
    bottom: var(--rim);
    right: var(--rim);
    width: clamp(11px, calc(var(--cell) * .32), 23px);
    color: var(--ban);
    border-radius: 3px;
    background: var(--paper);
    pointer-events: none;
    z-index: 2;
  }
  .board.owned:not(.playable) .slot { opacity: 0.56; }
  .board.drawn .slot { opacity: 0.38; }

  .watermark {
    position: absolute;
    inset: 16%;
    pointer-events: none;
    opacity: 0.29;
  }

  .playable .watermark { opacity: 0.12; }

  .board .cell,
  .board .cell:hover {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    background: var(--paper);
    transition: background-color var(--dur) var(--ease);
    cursor: default;
    transform: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
  }

  .diagram, .diagram:hover:not(:disabled) {
    position: absolute; inset: calc(var(--inner) / -2); margin: 0; padding: 0; border: 0;
    background: var(--paper); border-radius: 0; cursor: default; outline: 0; transition: none;
  }
  .diagram svg { width: 100%; height: 100%; display: block; }
  .diagram .starts { stroke: var(--turn); stroke-width: clamp(4px, calc(var(--cell) * .17), 10px); opacity: .8; }
  .diagram:focus-visible rect { stroke: var(--accent); }
  .index {
    position: absolute;
    top: 3%;
    left: 4.5%;
    z-index: 1;
    color: var(--fg-3);
    font-size: clamp(10px, calc(var(--cell) * .19), 14px);
    opacity: .67;
    pointer-events: none;
  }
  .board .cell:first-of-type { border-top-left-radius: var(--corner); }
  .board .cell.topRight { border-top-right-radius: var(--corner); }
  .board .cell.bottomLeft { border-bottom-left-radius: var(--corner); }
  .board .cell:last-of-type { border-bottom-right-radius: var(--corner); }
  .board .cell.playable { cursor: pointer; }
  .board .cell.ghost {
    background: color-mix(in srgb, var(--turn) 23%, var(--surface));
    box-shadow: inset 0 0 0 var(--rim) var(--turn);
  }
  .board .cell:is(.ghost, .suggested)::after { display: none; }
  .ghost .slot { opacity: .58; }
  .bulb {
    position: absolute;
    z-index: 1;
    width: clamp(20px, 62%, 58px);
    max-width: 76%;
    color: var(--accent);
    pointer-events: none;
    background: radial-gradient(closest-side, color-mix(in srgb, currentColor 16%, transparent), transparent);
  }
  .compact.focused .bulb {
    --shift: min(1.75px, calc(var(--cell) * .125));
    max-width: 70%;
    translate: calc(var(--dx) * var(--shift)) calc(var(--dy) * var(--shift));
  }
  @media (prefers-reduced-motion: no-preference) {
    .bulb { animation: arrive var(--dur) ease-out, breathe 2.6s ease-in-out infinite; }
    .rays { animation: shine 2.6s ease-in-out infinite; }
  }
  @keyframes breathe { 50% { transform: scale(1.09); } }
  @keyframes shine { 0%, 100% { opacity: .45; } 50% { opacity: 1; } }
  @keyframes arrive { from { opacity: 0; } }
  .last .slot { animation: place 150ms ease-out; }
  @keyframes place { from { opacity: .4; transform: scale(.74); } }
  .board .cell:focus-visible { outline: 2px solid var(--accent-strong); outline-offset: -2px; }
  .board .cell.ghost:focus-visible { outline: none; }

  .board .cell.last {
    background: var(--cell-last-bg);
    box-shadow: inset 0 0 0 var(--rim) var(--cell-last-ring);
  }

  .focused .cell.playable::after,
  .cell.opening::after {
    content: '';
    position: absolute;
    width: clamp(3px, calc(var(--cell) * 0.095), 8px);
    aspect-ratio: 1;
    border-radius: 50%;
    background: var(--turn);
    opacity: .52;
  }

  .cell.opening::after {
    width: clamp(4px, calc(var(--cell) * .17), 10px);
    opacity: .8;
  }
  .board .cell[data-destination]::after {
    content: attr(data-destination);
    width: auto;
    aspect-ratio: auto;
    background: transparent;
    color: var(--turn-ink);
    opacity: .92;
    font-size: clamp(8px, calc(var(--cell) * .38), 20px);
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  .slot {
    position: absolute;
    inset: 14%;
    pointer-events: none;
  }

  .compact .slot { inset: 7%; }
  .compact .slot :global(.mark.hollow > *) { stroke-width: 1.15; }
  .board .cell .slot.ahead { opacity: var(--stone-ghost-opacity); }

  .step {
    position: absolute;
    top: max(6%, var(--rim));
    left: max(6%, var(--rim));
    padding: 0.08em 0.2em;
    border-radius: 2px;
    font-variant-numeric: tabular-nums;
    font-size: clamp(8px, calc(var(--cell) * 0.16), 12px);
    font-weight: 600;
    line-height: 1.15;
    color: var(--fg-2);
    background: var(--surface-veil);
  }

  .step.hollow { color: var(--status-spec); background: var(--status-spec-soft); }
  .step.ahead { opacity: 0.45; }
  .step[role='button'] { cursor: pointer; }
  .step[role='button']:hover {
    color: var(--accent-strong);
    background: var(--surface);
    text-decoration: underline;
    opacity: 1;
  }

  .lines {
    pointer-events: none;
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 2;
    fill: none;
    stroke-linejoin: round;
    stroke-linecap: round;
    stroke-width: var(--stroke);
  }

  .mark-0 { stroke: var(--mark-0); }
  .mark-1 { stroke: var(--mark-1); }
  .lines polyline { opacity: 0.65; }
  .lines .halo { stroke-width: calc(2.2 * var(--stroke)); stroke: var(--surface); opacity: 0.86; }
  .lines .victory { stroke-width: calc(1.4 * var(--stroke)); opacity: 1; }

  @media (prefers-reduced-motion: reduce) {
    .last .slot { animation: none; }
  }
</style>
