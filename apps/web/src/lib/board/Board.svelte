<script module lang="ts">
  import {
    asBoardId, asCellId, describeMove, ordinalOf, position, routingOf, ruleById,
    type Grid, type Move,
  } from '@uttt/core';
  import { banLabel } from '../decide/gate';
  import type { CellView, Snap } from '../decide';
  import { playerName } from '../settings/format';

  export type BoardNote = {
    kind: 'preview' | 'suggestion' | 'tentative' | 'ban';
    next?: boolean;
    move: string;
    destination?: string;
    detail?: string;
  };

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
    return (cell: CellView) => {
      const move = moveOf(cell);
      const next = rule.apply(state, grid, move);
      const legal = rule.legal(next, grid);
      const targets = new Set<number>();
      for (const candidate of legal) targets.add(candidate.board);
      const parts = [];
      let destination: string;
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
        destination = outcome?.kind === 'win' ? outcome.winner === player ? '本步获胜' : '本步落败'
          : outcome?.kind === 'draw' ? '和棋' : '本局结束';
      } else {
        destination = targets.size === 1 ? ordinalOf(legal[0]!.board) + '宫' : targets.size === grid.boards ? '任意宫' : '可选 ' + targets.size + ' 宫';
      }
      return { targets, move: describeMove(move), destination, effects: parts.join(' · ') };
    };
  }
</script>

<script lang="ts">
  import { ratings } from '../ai/ratings.svelte';
  import { prefs } from '../prefs.svelte';
  import RatingMark from '../match/RatingMark.svelte';
  import { gradeText, isKeyMove } from '../match/ratingText';
  import { game } from '../game.svelte';
  import Mark from '../Mark.svelte';
  import {
    boardMetrics, dotPath, entryCell, gridPaths, nextFocus, scorePaths, STEP_MIN_CELL_PX, winningPaths,
  } from './geometry';

  let { showTargets, onRoute }: {
    showTargets: boolean;
    onRoute: (note: BoardNote | null) => void;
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
  const replacing = $derived(!preview && game.aiTurn && game.room.canSubstitute && projection.run !== 'idle');
  const clickHint = $derived(preview ? '' : game.reviewing ? '新建分支并落子' :
    replacing ? (projection.run === 'playing' ? '暂停并确认代下' : '替 AI 落一子') :
    projection.run === 'idle' ? '开始并落子' : projection.run === 'paused' ? '继续并落子' : '');
  const group = groupRenderer();
  const groups = $derived(group(cells, grid));

  let width = $state(0);
  let height = $state(0);
  const metrics = $derived(boardMetrics(width, height, grid.cols, grid.rows));
  const showSteps = $derived(metrics.cellPx >= STEP_MIN_CELL_PX);
  const badgeSize = $derived(Math.min(22, Math.max(10, Math.round(metrics.cellPx * .29))));
  const tags = $derived.by(() => {
    if (!showSteps) return [];
    const mode = prefs.rating['board'];
    return cells.flatMap(cell => {
      if (!cell.step) return [];
      const grade = !cell.ahead && mode !== 'off' && (mode !== 'last' || cell.last) ? ratings.entries[cell.step - 1] : undefined;
      const rating = grade && (mode !== 'key' || isKeyMove(grade)) ? grade : undefined;
      return [{ cell, step: cell.step, rating, ...metrics.topLeft(cell.board, cell.cell) }];
    });
  });
  const scores = $derived(scorePaths(view, grid, metrics, game.goals.crossK));
  const victories = $derived(game.goals.winMacro ? winningPaths(view, { ...grid, k: game.goals.macroK }, metrics) : []);

  const focused = $derived(view.selectable.length > 0 && view.selectable.length < grid.boards);
  const opening = $derived(!preview && !archive.cursor && projection.legal.length < cells.length);
  const idle = $derived(projection.run === 'idle' && !preview);
  const gridLines = $derived(gridPaths(grid.cols, grid.rows).fine);
  let aim = $state<number | null>(null);
  let mouse = $state(false);
  let touchStart: number | null = null;
  let pressedAt: string | undefined;
  function pressKey() {
    return projection.run + game.turnKey;
  }
  const predict = $derived(routeFrom(archive, grid));
  const tentative = $derived(ratings.pick?.grade === 'unrated');
  const recommendation = $derived(ratings.engine + (tentative ? ' 暂选' : ' 建议'));
  const advised = $derived(!preview && ratings.pick ? cells[ratings.pick.actual.id] : null);
  const advice = $derived(advised ? predict(advised) : null);
  const mode = $derived(game.room.ratesAllowed ? prefs.appSettings['hintMarks'] : 'off');
  const candidates = $derived.by(() => {
    if (preview || !ratings.advice || mode === 'off') return;
    return new Map(ratings.advice.filter(c => mode !== 'key' || isKeyMove(c)).map(c => [c.actual.id, c]));
  });
  const ties = $derived(ratings.advice?.filter(c => c.grade === 'best' && c.exact === ratings.pick?.exact).length ?? 0);
  const hover = $derived(!preview && aim !== null ? cells[aim] : null);
  const route = $derived(hover?.legal && hover !== advised ? predict(hover) : advice);

  function describe(cell: CellView, result: ReturnType<typeof predict>, suggested: boolean): BoardNote {
    const grade = candidates?.get(cell.index);
    const label = grade && (grade.grade === 'best' && grade.exact === ratings.pick?.exact && ties > 1 ? `${ties} 处并列 · ` : '') + gradeText(grade);
    const action = !suggested && clickHint ? '点击' + clickHint : '';
    return {
      kind: suggested ? tentative ? 'tentative' : 'suggestion' : 'preview',
      move: result.move, destination: result.destination, next: result.targets.size > 0,
      detail: [result.effects, label, action].filter(Boolean).join(' · '),
    };
  }
  const suggestion = $derived(advised && advice ? describe(advised, advice, true) : null);
  const inspection = $derived.by((): BoardNote | null => {
    if (!hover || hover === advised) return null;
    if (hover.legal && route) return describe(hover, route, false);
    const ban = boards[hover.board]?.ban;
    return ban != null ? { kind: 'ban', move: '第 ' + (hover.board + 1) + ' 宫', detail: banLabel(ban) } : null;
  });

  // 棋盘立即跟手，只等指针停稳再换文字。切换局面时不能沿用旧提示。
  let settled = $state.raw<{ cells: Group; note: BoardNote | null }>();
  $effect(() => {
    const next = { cells, note: inspection };
    if (!mouse) { settled = next; return; }
    const timer = setTimeout(() => settled = next, next.note ? 85 : 120);
    return () => clearTimeout(timer);
  });
  $effect(() => { onRoute(settled?.cells === cells ? settled.note ?? suggestion : suggestion); });

  let canvas: HTMLDivElement;
  let nav = $state<number | null>(null);
  const entry = $derived(entryCell(cells, grid));
  const tabbable = $derived(nav !== null && nav < cells.length ? nav : entry);

  function keydown(event: KeyboardEvent, cell: CellView) {
    mouse = false;
    if (event.key === ' ' || event.key === 'Enter') {
      if (event.repeat) event.preventDefault();
      else {
        pressedAt = pressKey();
        touchStart = null;
      }
      return;
    }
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
    pressedAt = pressKey();
    touchStart = event.pointerType === 'touch' && cell.legal ? event.timeStamp : null;
    if (touchStart !== null) { mouse = false; aim = cell.index; }
  }

  function choose(event: MouseEvent, cell: CellView) {
    mouse = false;
    aim = null;
    const key = pressedAt;
    pressedAt = undefined;
    if ((event.detail || key !== undefined) && key !== pressKey()) return;
    if (event.detail && touchStart !== null && event.timeStamp - touchStart >= 400) return;
    game.play(cell.board, cell.cell);
  }
</script>

<div class="canvas" bind:this={canvas} bind:clientWidth={width} bind:clientHeight={height}>
  <div
    class={['macro', {
      focused,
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
      {const diagram = $derived(!showTargets && !groupCells.some(c => c.legal) && (idle || !info.playable && groupCells.every(cell => cell.player === null)))}
      {const aimed = $derived(hover?.board === board && (hover.legal || hover === advised) ? hover.index : -1)}
      <div
        class={['board board-grid', {
          targeted: focused && info.playable,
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
        {#if idle && showSteps}<span class="index num" aria-hidden="true">{board + 1}</span>{/if}
        {#if diagram}
          {const focus = $derived(groupCells[tabbable - board * grid.cells])}
          {const at = $derived(focus ?? groupCells[0]!)}
          {const mask = $derived(opening ? groupCells.reduce((m, c) => c.available ? m | 1 << c.cell : m, 0) : 0)}
          <button class="diagram" data-board={board} tabindex={focus ? 0 : -1} aria-disabled="true"
            aria-label={idle ? describeMove(moveOf(at)) + (at.available ? `，首步可选，指向第 ${targets[at.cell]! + 1} 宫` : '，首步受限') : cellSpeech(at)}
            onpointerdown={e => press(e, at)} onkeydown={e => keydown(e, at)} onclick={e => choose(e, at)}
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
            {const candidate = $derived(candidates?.get(cell.index))}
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
                graded: !!candidate,
                numbered: showSteps && !!cell.step,
                opening: opening && cell.available,
              }]}
              data-destination={showTargets && dest ? dest : undefined}
              data-cell="{cell.board}-{cell.cell}"
              tabindex={cell.index === tabbable ? 0 : -1}
              aria-disabled={cell.legal ? undefined : 'true'}
              aria-label={cellSpeech(cell) + (owner !== null ? `，本宫归${playerName(owner)}` : '')
                + (ban === null ? '' : '，' + (owner === null ? '本宫' : '') + banLabel(ban))
                + (dest ? `，指向第 ${dest} 宫` : '') + (advisedHere ? `，${recommendation}` : '')
                + (clickHint && cell.legal ? '，可' + clickHint : '')
                + (candidate ? '，' + gradeText(candidate) : '')}
              onpointerdown={event => press(event, cell)}
              oncontextmenu={event => { if (touchStart !== null) event.preventDefault(); }}
              onclick={event => choose(event, cell)}
              onkeydown={event => keydown(event, cell)}
              onfocusin={event => {
                nav = cell.index;
                if (event.currentTarget.matches(':focus-visible')) { mouse = false; aim = cell.index; }
              }}
              onfocusout={() => { nav = null; aim = null; }}
              onpointerenter={event => {
                if (event.pointerType === 'touch') return;
                mouse = event.pointerType === 'mouse';
                aim = cell.index;
              }}
              onpointerleave={() => { if (aim === cell.index) aim = null; }}
            >
              {#if candidate}
                <span class="candidate">
                  <RatingMark grade={candidate.grade} exact={candidate.exact} brilliant={candidate.brilliant} tempo={candidate.tempo} size={showSteps ? badgeSize : Math.min(16, metrics.cellPx * (advisedHere ? .43 : .72))}/>
                </span>
              {/if}
              {#if advisedHere}
                <svg class="bulb" viewBox={showSteps ? '0 0 32 32' : '3 5 26 26'} aria-hidden="true"
                  fill="none" stroke="currentColor"
                  stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                  {#if showSteps}<path class="rays" d="M16 2v2M6.5 5.5 8 7M24 7l1.5-1.5M2 14h2m24 0h2"/>{/if}
                  <path fill="currentColor" d="M12.5 22C12.5 19 9 18 9 14a7 7 0 1 1 14 0c0 4-3.5 5-3.5 8Z"/>
                  <path stroke="var(--bulb-cut, var(--surface))" stroke-width="1.7" d="m13.5 14.5 2.5 2.4 2.5-2.4M16 17v4"/>
                  <path d="M13 25.5h6M14.7 29h2.6"/>
                </svg>
              {:else if aimed === cell.index}
                <span class="slot"><Mark player={current} hollow={trial} /></span>
              {:else if cell.player !== null}
                <span class={['slot', { ahead: cell.ahead }]}>
                  <Mark player={cell.player} hollow={cell.hollow} />
                </span>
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
    {#each tags as { cell, step, rating, x, y } (step)}
      <div class="tags" style:left={x + 'px'} style:top={y + 'px'}>
        <button type="button" class={['step num', { hollow: cell.hollow, ahead: cell.ahead }]}
          title={stepTitle(cell)} tabindex="-1" aria-label="跳到第 {step} 步" onclick={() => game.setPosition(step)}>{step}</button>
        {#if rating}
          {const label = $derived('第 ' + step + ' 步 · ' + gradeText(rating))}
          <button type="button" class="rating" title={label} aria-label={label + '，查看评级'}
            aria-haspopup="dialog" onclick={() => ratings.inspect(step)}>
            <RatingMark grade={rating.grade} exact={rating.exact} brilliant={rating.brilliant} tempo={rating.tempo} size={badgeSize}/>
          </button>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .tags {
    position: absolute; z-index: 3; width: var(--cell); pointer-events: none;
    display: flex; justify-content: space-between; align-items: flex-start;
    padding: var(--badge-inset) clamp(1px, var(--cell) * .1 - 2px, var(--badge-inset)) 0;
  }
  .tags button {
    pointer-events: auto; position: relative; flex: none; padding: 0; min-height: 0; border: 0;
    transition: transform var(--dur) var(--settle), background-color var(--dur), color var(--dur);
  }
  .rating { border-radius: 50%; box-shadow: 0 0 0 1px var(--surface); }
  .rating:hover, .rating:focus-visible { transform: scale(1.14); }
  .tags .step {
    font-size: clamp(7px, var(--cell) * .2 + 2px, 12px); line-height: 1.17;
    font-weight: 600; min-width: 1.24em; padding: .07em clamp(0px, var(--cell) * .1 - 3px, .19em);
    color: var(--fg-2); background: var(--surface); border-radius: 3px;
  }
  .step.hollow { color: var(--status-spec); background: var(--status-spec-soft); }
  .step.ahead { color: var(--fg-3); font-weight: 400; background: var(--surface-2); }
  .tags .step:hover, .tags .step:focus-visible {
    color: var(--accent-strong); background: var(--accent-soft); transform: scale(1.1); text-decoration: underline;
  }
  @media (pointer: coarse) {
    .rating::before {
      content: '';
      position: absolute;
      inset: -1px -1px auto auto;
      width: min(28px, var(--cell) * .5);
      height: min(28px, var(--cell) - 2px);
    }
  }

  .canvas {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    contain: layout size;
  }

  .macro {
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
    position: relative;
    --corner: clamp(2px, calc(var(--cell) * .085), 6px);
    --stroke: clamp(2px, calc(var(--cell) * .075), 5px);
    --rim: clamp(1.5px, calc(var(--cell) * .045), 3px);
    --badge-inset: calc(var(--rim) + 1.5px);
    gap: var(--outer);
    padding: var(--outer);
    border-radius: calc(var(--corner) + var(--outer));
    background: var(--board-rail);
    box-shadow: var(--shadow-1);
    isolation: isolate;
    user-select: none;
  }

  .focused .board:not(.playable) { --paper: var(--surface-2); }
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

  .board .cell {
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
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
  .board .cell.playable { cursor: pointer; }
  .board .cell:is(.ghost, .suggested)::after { display: none; }
  .ghost .slot { opacity: .58; }
  .candidate {
    position: absolute; z-index: 2; top: var(--badge-inset); right: var(--badge-inset); pointer-events: none;
    border-radius: 50%; background: var(--surface);
  }
  .compact .cell:not(.suggested) .candidate { top: auto; right: auto; }
  .compact .suggested .candidate { top: 0; right: 0; }
  .compact .board .graded::after, .compact .graded .slot { display: none; }
  .cell.ghost .bulb { color: var(--accent-strong); scale: 1.12; }
  .cell.ghost .candidate { scale: 1.06; }
  .bulb {
    position: absolute;
    z-index: 1;
    width: clamp(20px, 62%, 58px);
    max-width: 76%;
    color: var(--accent);
    pointer-events: none;
    background: radial-gradient(closest-side, color-mix(in srgb, currentColor 16%, transparent), transparent);
  }
  .compact .cell .bulb {
    --bulb-cut: var(--accent-strong);
    color: var(--surface); background: var(--bulb-cut); border-radius: 50%;
    width: 76%;
  }
  @media (prefers-reduced-motion: no-preference) {
    .bulb, .candidate { transition: scale var(--dur) var(--settle); }
    .candidate { animation: arrive var(--dur) ease-out; }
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

  .numbered .slot, .graded.ghost .slot {
    translate: 0 clamp(0px, 6px - var(--cell) * .12, 3px);
  }
  .compact .slot { inset: 7%; }
  .compact .slot :global(.mark.hollow > *) { stroke-width: 1.15; }
  .board .cell .slot.ahead { opacity: var(--stone-ghost-opacity); }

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
  :global(.colorblind) .lines .mark-1 { stroke-dasharray: calc(var(--stroke) * 3) calc(var(--stroke) * 2); }
  :global(.colorblind) .board.owned:not(.playable) .slot:not(.ahead) { opacity: .8; }
  .lines polyline { opacity: 0.65; }
  .lines .halo { stroke-width: calc(2.2 * var(--stroke)); stroke: var(--surface); opacity: 0.86; }
  .lines .victory { stroke-width: calc(1.4 * var(--stroke)); opacity: 1; }

  @media (prefers-reduced-motion: reduce) {
    .last .slot { animation: none; }
  }
</style>
