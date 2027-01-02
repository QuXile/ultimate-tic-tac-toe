<script module lang="ts">
  import {
    asBoardId, asCellId, describeMove, position, routingOf, ruleById,
    type BoardBan, type Grid, type Move,
  } from '@uttt/core';
  import { previewMove } from './preview';
  import { banLabel } from '../decide/gate';
  import type { CellView, Snap } from '../decide';
  import { playerName } from '../settings/format';

  export type BoardNote = {
    kind: 'preview' | 'suggestion' | 'ban';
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
        if (old?.length !== grid.cells) {
          result.push(cells.slice(offset, offset + grid.cells));
          continue;
        }
        // 回看时一个宫里通常只改一两格，复用其余格，避免逐格重建标记和读屏文本。
        let next: CellView[] | undefined;
        for (let i = 0; i < grid.cells; i++) {
          const a = old[i]!, b = cells[offset + i]!;
          if (a === b || a.step === b.step && a.player === b.player &&
              a.hollow === b.hollow && a.ahead === b.ahead && a.last === b.last &&
              a.legal === b.legal && a.available === b.available) continue;
          (next ??= old.slice())[i] = b;
        }
        result.push(next ?? old);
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
    return (cell: CellView) => previewMove(state, moveOf(cell));
  }
</script>

<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { ratings } from '../ai/ratings.svelte';
  import { pickLabel, sharesPick } from '../decide/rate';
  import { prefs } from '../prefs.svelte';
  import MoveMarks from '../match/MoveMarks.svelte';
  import Candidate from './Candidate.svelte';
  import { banMarkMode, boardMarkMode } from '../match/marks';
  import { analysis } from '../match/analysisView.svelte';
  import { params } from '../params.svelte';
  import { candidateReading, gradeText } from '../match/ratingText';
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
  const analyzing = $derived(params.analyzing);
  const preview = $derived(analyzing ? analysis.board : game.previewBoard);
  const showPoints = $derived(analyzing && analysis.boardStep > 0);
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
  // 每格边长连同分隔线容纳整数个周期，让斜纹跨格对齐。小格减少条数。
  const pitch = $derived(metrics.cellPx + metrics.inner);
  const hatchPeriod = $derived(pitch * Math.SQRT1_2 / Math.max(1, Math.min(6, Math.floor(pitch / 9))));
  const showSteps = $derived(metrics.cellPx >= STEP_MIN_CELL_PX);
  const badgeSize = $derived(Math.min(18, Math.max(10, Math.round(metrics.cellPx * .22))));
  function playedBadge(cell: CellView) {
    // 分析页的实着是落子前的空格，随候选在中央绘制。淡色的未来落子不能提前显示评级。
    if (!cell.step || cell.ahead) return;
    const rating = ratings.entries[cell.step - 1];
    const mode = rating && boardMarkMode(rating, cell.last ? 'current' : 'history', prefs.rating);
    if (rating && mode) return { rating, mode };
  }
  const tags = $derived.by(() => {
    if (!showSteps) return [];
    return cells.flatMap(cell => {
      if (!cell.step) return [];
      return [{ cell, step: cell.step, badge: playedBadge(cell), ...metrics.topLeft(cell.board, cell.cell) }];
    });
  });
  const scores = $derived(scorePaths(view, grid, metrics, game.goals.crossK));
  const victories = $derived(game.goals.winMacro ? winningPaths(view, { ...grid, k: game.goals.macroK }, metrics) : []);

  // 只为同一分支的新落子播放落子动效。回看直接强调目标格，不逐手重放经过的棋子。
  const reviewing = $derived(game.reviewing || !!preview);
  const cursor = $derived(archive.cursor);
  const length = $derived(game.rows.length);
  const branch = $derived(archive.branch);
  const round = $derived(game.room.view ? game.room.view.code + '/' + game.room.view.round : archive.config.settings);
  let previous: { round: typeof round; branch: string; cursor: number; length: number } | undefined;
  let placing = $state(false);
  let locating = $state(false);
  $effect.pre(() => {
    const changed = !prefersReducedMotion.current && game.previewStep === null &&
      previous?.round === round && previous.branch === branch && cursor !== previous.cursor;
    const append = changed && !reviewing && previous && cursor === previous.cursor + 1 && length > previous.length;
    placing = !!append;
    locating = changed && !append;
    previous = { round, branch, cursor, length };
  });

  const focused = $derived(view.selectable.length > 0 && view.selectable.length < grid.boards);
  const opening = $derived(!preview && !archive.cursor && projection.legal.length < cells.length);
  const idle = $derived(projection.run === 'idle' && !preview);
  const gridLines = $derived(gridPaths(grid.cols, grid.rows).fine);
  let pointing = $state<number | null>(null);
  let keyed = $state<number | null>(null);
  const aim = $derived(pointing ?? keyed);
  let mouse = $state(false);
  let touchStart: number | null = null;
  let pressedAt: string | undefined;
  function pressKey() {
    return (analyzing ? 'analysis' : 'game') + projection.run + game.turnKey;
  }
  const predict = $derived(routeFrom(archive, grid));
  const pick = $derived(analyzing ? analysis.pick : ratings.hint.pick);
  const recommendation = $derived(pick ? pickLabel(pick, prefs.rating) : '落子建议');
  const advised = $derived(!analyzing && !preview && ratings.hint.id !== undefined ? cells[ratings.hint.id] : null);
  const suggestedId = $derived(analyzing ? analysis.boardSuggestion : advised?.index);
  const advice = $derived(ratings.hint.pick && advised ? predict(advised) : null);
  const candidateMode = $derived(game.room.ratesAllowed ? prefs.appSettings['hintMarks'] : 'off');
  const candidates = $derived.by(() => {
    if (analyzing) return analysis.boardChoices;
    if (preview || !ratings.hint.choices || candidateMode === 'off') return;
    return new Map(ratings.hint.choices.map(c => [c.actual.id, c]));
  });
  const showMarks = $derived(!!candidates?.size && (candidateMode !== 'off' || analyzing && !!prefs.rating['boardCurrent']));
  const numeric = $derived(prefs.rating['candidateStyle'] === 'score' && metrics.cellPx >= 46);
  const candidateFont = $derived(Math.min(16, Math.max(10, metrics.cellPx * .19)));
  const drawLimit = $derived(Math.min(9, Math.floor(metrics.cellPx * .76 / candidateFont)));
  const both = $derived(!!prefs.rating['bothMarks'] && metrics.cellPx >= 36);
  const ties = $derived(analyzing ? analysis.ties : ratings.hint.choices?.filter(c => sharesPick(c, pick)).length ?? 0);
  const aimStep = $derived(aim !== null ? cells[aim]?.step : null);
  // 密集棋盘不铺满角标，只保留当前着和正在查看的格子。
  const compactCurrent = $derived(!showSteps && !analyzing ? cells.find(c => c.last) : undefined);
  const compactRatings = $derived.by(() => {
    if (showSteps) return [];
    const aimed = aim !== null ? cells[aim] : undefined;
    return [compactCurrent, aimed !== compactCurrent ? aimed : undefined].flatMap(cell => {
      if (!cell?.step) return [];
      const badge = playedBadge(cell);
      if (!badge || cell !== aimed && badge.mode !== 'always') return [];
      const size = cell === aimed ? Math.min(16, metrics.cellPx * .72) : metrics.cellPx * .45;
      return [{ rating: badge.rating, step: cell.step, size, ...metrics.topLeft(cell.board, cell.cell) }];
    });
  });
  let focusedBadge = $state<number>();
  const hover = $derived(!preview && aim !== null ? cells[aim] : null);
  const compare = $derived(game.previewCandidate ??
    (analyzing && game.previewStep === null && analysis.comparing ? analysis.focus : -1));
  const inspecting = $derived(analyzing && game.previewStep === null && analysis.focus !== analysis.chosen ? analysis.focus : aim);
  const route = $derived(analyzing && game.previewStep === null ? analysis.route :
    hover?.legal && (hover !== advised || !advice) ? predict(hover) : advice);

  function describe(cell: CellView, result: ReturnType<typeof predict>, suggested: boolean): BoardNote {
    const choice = candidates?.get(cell.index);
    const mode = choice && boardMarkMode(choice, 'candidate', prefs.rating, candidateMode, suggested);
    const grade = mode === 'always' || mode === 'hover' && aim === cell.index ? choice : undefined;
    const label = grade && (ties > 1 && sharesPick(grade, ratings.hint.pick)
      ? ties + (grade.exact ? ' 处并列 · ' : ' 处同分 · ') : '') + gradeText(grade, prefs.rating);
    const action = !suggested && clickHint ? '点击' + clickHint : '';
    return {
      kind: suggested ? 'suggestion' : 'preview',
      move: result.move, destination: result.destination, next: result.targets.size > 0,
      detail: [result.effects, label, action].filter(Boolean).join(' · '),
    };
  }
  const suggestion = $derived(advised && advice ? describe(advised, advice, true) : null);
  const inspection = $derived.by((): BoardNote | null => {
    if (!hover || hover === advised && advice) return null;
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
  const entry = $derived((analyzing ? cells.find(c => c.last)?.index : undefined) ?? entryCell(cells, grid));
  const tabbable = $derived(nav !== null && nav < cells.length ? nav : entry);

  function keydown(event: KeyboardEvent, cell: CellView) {
    mouse = false;
    if (event.key === ' ' || event.key === 'Enter') {
      if (event.repeat || game.previewStep !== null) event.preventDefault();
      else {
        pressedAt = pressKey();
        touchStart = null;
      }
      return;
    }
    const reset = analyzing && game.previewStep === null && analysis.resetComparison(event);
    const index = reset ? entry : nextFocus(cell, grid, event.key, event.ctrlKey || event.metaKey);
    if (index === undefined) return;
    event.preventDefault();
    const board = Math.floor(index / grid.cells);
    const button = canvas.querySelector<HTMLElement>(`[data-board="${board}"], [data-cell="${board}-${index % grid.cells}"]`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    nav = index;
    pointing = null;
    keyed = index;
    if (analyzing && game.previewStep === null) analysis.navigate(analysis.byId.has(index) ? index : undefined);
  }

  function press(event: PointerEvent, cell: CellView) {
    pressedAt = pressKey();
    touchStart = event.pointerType === 'touch' && cell.legal ? event.timeStamp : null;
    if (touchStart !== null) { mouse = false; pointing = cell.index; }
  }

  function choose(event: MouseEvent, cell: CellView) {
    mouse = false;
    pointing = null;
    const key = pressedAt;
    pressedAt = undefined;
    if ((event.detail || key !== undefined) && key !== pressKey()) return;
    if (event.detail && touchStart !== null && event.timeStamp - touchStart >= 400) return;
    if (analyzing) {
      if (game.previewStep === null && analysis.byId.has(cell.index))
        analysis.pin(cell.index === analysis.chosen ? undefined : cell.index);
      return;
    }
    game.play(cell.board, cell.cell);
  }
</script>

{#snippet banIcon(ban: BoardBan)}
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
{/snippet}

<div class="canvas" bind:this={canvas} bind:clientWidth={width} bind:clientHeight={height}>
  <div
    class={['macro macro-grid', {
      focused, analyzing, reviewing, placing, locating,
      compact: !showSteps,
      showMarks,
      crowded: showMarks && (candidates?.size ?? 0) > grid.cells,
    }]}
    style:width="{metrics.macroW}px"
    style:height="{metrics.macroH}px"
    style:--outer="{metrics.outer}px"
    style:--inner="{metrics.inner}px"
    style:--cell="{metrics.cellPx}px"
    style:--hatch-period="{hatchPeriod}px"
    style:--cols={grid.cols}
    style:--rows={grid.rows}
  >
    {#each groups as groupCells, board}
      {const info = $derived(boards[board]!)}
      {const owner = $derived(info.owner)}
      {const ban = $derived(info.ban)}
      {const banMode = $derived(banMarkMode(ban, current, prefs.rating['banStyle']))}
      {const diagram = $derived(!banMode && !showTargets && !groupCells.some(c => c.legal) && (idle || !info.playable && groupCells.every(cell => cell.player === null)))}
      {const aimed = $derived(hover?.board === board && (hover.legal || hover === advised) ? hover.index : -1)}
      {const inspected = $derived(inspecting !== null && Math.floor(inspecting / grid.cells) === board ? inspecting : -1)}
      {const compared = $derived(Math.floor(compare / grid.cells) === board ? compare : -1)}
      {const boardTab = $derived(Math.floor(tabbable / grid.cells) === board ? tabbable : -1)}
      <div
        class={['board board-grid', {
          targeted: focused && info.playable,
          playable: info.playable,
          hatched: banMode === 'hatch',
        }]}
        data-ban={banMode && ban}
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
          {const focus = $derived(groupCells[boardTab - board * grid.cells])}
          {const at = $derived(focus ?? groupCells[0]!)}
          {const mask = $derived(opening ? groupCells.reduce((m, c) => c.available ? m | 1 << c.cell : m, 0) : 0)}
          <button class="diagram" data-board={board} tabindex={focus ? 0 : -1} aria-disabled="true"
            aria-label={idle ? describeMove(moveOf(at)) + (at.available ? `，首步可选，指向第 ${targets[at.cell]! + 1} 宫` : '，首步受限') : cellSpeech(at)}
            onpointerdown={e => press(e, at)} onkeydown={e => keydown(e, at)} onclick={e => choose(e, at)}
              onfocusin={() => nav = at.index} onfocusout={() => { nav = keyed = null; }}>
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
            {const suggested = $derived(suggestedId === cell.index)}
            {const choice = $derived(candidates?.get(cell.index))}
            {const inspectable = $derived(analyzing && !!choice && game.previewStep === null)}
            {const mode = $derived(choice && boardMarkMode(choice, analyzing && cell.last ? 'current' : 'candidate', prefs.rating, candidateMode, suggested))}
            {const candidate = $derived(choice && (mode === 'always' || mode === 'hover' && inspected === cell.index)
              ? candidateReading(choice, prefs.rating, both, numeric, drawLimit) : undefined)}
            {const stacked = $derived(!!candidate?.result && !!(candidate.ai || candidate.score))}
            {const dest = $derived(cell.available && !preview && cell.player === null ? targets[cell.cell]! + 1 : null)}
            <button
              type="button"
              class={['cell', {
                playable: cell.legal,
                inspectable,
                compared: compared === cell.index,
                suggested,
                unmarked: showPoints && cell.available && !cell.ahead && !candidate,
                last: cell.last,
                topRight: cell.cell === grid.cols - 1,
                bottomLeft: cell.cell === grid.cells - grid.cols,
                ghost: aimed === cell.index,
                graded: !!candidate,
                stacked,
                numbered: showSteps && !!cell.step,
                opening: opening && cell.available,
              }]}
              data-destination={showTargets && dest ? dest : undefined}
              data-cell="{cell.board}-{cell.cell}"
              tabindex={cell.index === boardTab ? 0 : -1}
              aria-disabled={cell.legal || inspectable ? undefined : 'true'}
              aria-pressed={inspectable ? analysis.chosen === cell.index : undefined}
              aria-label={(analyzing && cell.last ? describeMove(moveOf(cell)) + '，第 ' + analysis.boardStep + ' 步实着' : cellSpeech(cell)) + (owner !== null ? `，本宫归${playerName(owner)}` : '')
                + (ban === null ? '' : '，' + (owner === null ? '本宫' : '') + banLabel(ban))
                + (dest ? `，指向第 ${dest} 宫` : '') + (suggested ? `，${recommendation}` + (ties > 1 ? `，${ties} 着并列` : '') : '')
                + (clickHint && cell.legal ? '，可' + clickHint : '')
                + (candidate && choice ? '，' + gradeText(choice, prefs.rating) : '')
                + (inspectable ? '，对照此着' : '')}
              onpointerdown={event => press(event, cell)}
              oncontextmenu={event => { if (touchStart !== null) event.preventDefault(); }}
              onclick={event => choose(event, cell)}
              onkeydown={event => keydown(event, cell)}
              onfocusin={event => {
                nav = cell.index;
                if (event.currentTarget.matches(':focus-visible')) {
                  mouse = false;
                  pointing = null;
                  keyed = cell.index;
                  if (inspectable) analysis.navigate(cell.index);
                }
              }}
              onfocusout={() => { nav = keyed = null; if (analyzing) analysis.navigate(); }}
              onpointerenter={event => {
                if (event.pointerType === 'touch') return;
                mouse = event.pointerType === 'mouse';
                pointing = cell.index;
              }}
              onpointermove={event => {
                if (event.pointerType !== 'mouse') return;
                mouse = true;
                pointing = cell.index;
                if (inspectable) analysis.hover(cell.index);
              }}
              onpointerleave={() => {
                if (pointing === cell.index) pointing = null;
                if (keyed !== null) mouse = false;
                if (inspectable) analysis.hover();
              }}
            >
              {#if candidate}
                <span class="candidate">
                  <Candidate reading={candidate} cell={metrics.cellPx} font={candidateFont} {numeric} {stacked}/>
                </span>
              {:else if suggested}
                <svg class="bulb" viewBox={showSteps ? '0 0 32 32' : '3 5 26 26'} aria-hidden="true"
                  fill="none" stroke="currentColor"
                  stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                  {#if showSteps}<path class="rays" d="M16 2v2M6.5 5.5 8 7M24 7l1.5-1.5M2 14h2m24 0h2"/>{/if}
                  <path fill="currentColor" d="M12.5 22C12.5 19 9 18 9 14a7 7 0 1 1 14 0c0 4-3.5 5-3.5 8Z"/>
                  <path stroke="var(--bulb-cut, var(--surface))" stroke-width="1.7" d="m13.5 14.5 2.5 2.4 2.5-2.4M16 17v4"/>
                  <path d="M13 25.5h6M14.7 29h2.6"/>
                </svg>
              {/if}
              {#if aimed === cell.index && (!suggested || candidate)}
                <span class="slot"><Mark player={current} hollow={trial} /></span>
              {:else if cell.player !== null}
                <span class={['slot', { ahead: cell.ahead }]}>
                  <Mark player={cell.player} hollow={cell.hollow} />
                </span>
              {:else if banMode === 'icons' && !candidate && !suggested && !cell.last && compared !== cell.index}
                {@render banIcon(ban)}
              {/if}
            </button>
          {/each}
        {/if}

        {#if owner !== null}
          {#key owner}
            <span class="watermark" aria-hidden="true">
              <Mark player={owner} />
            </span>
          {/key}
        {/if}
        {#if banMode === 'corner' || banMode === 'hatch'}{@render banIcon(ban)}{/if}
      </div>
    {/each}

    {#if scores.length || victories.length}
      <svg class="lines" viewBox="0 0 {metrics.macroW} {metrics.macroH}" aria-hidden="true">
        {#each scores as line (line.key)}
          <polyline points={line.points} class="mark-{line.player}" />
        {/each}
        {#each victories as line (line.key)}
          <polyline points={line.points} class="halo" />
          <polyline points={line.points} class="victory mark-{line.player}" />
        {/each}
      </svg>
    {/if}
    {#each tags as { cell, step, badge, x, y } (step)}
      <div class={['tags', { future: showMarks && cell.ahead && cell.available,
          active: cell.last || aimStep === step }]} role="group" style:left={x + 'px'} style:top={y + 'px'}
        onpointerenter={e => { if (e.pointerType === 'mouse') pointing = cell.index; }}
        onpointerleave={() => { if (pointing === cell.index) pointing = null; }}>
        <button type="button" class={['step num', { hollow: cell.hollow, ahead: cell.ahead }]}
          title={stepTitle(cell)} tabindex="-1" aria-label="跳到第 {step} 步" onclick={() => game.setPosition(step)}>{step}</button>
        {#if badge && (badge.mode === 'always' || aimStep === step || focusedBadge === step)}
          {const label = $derived('第 ' + step + ' 步 · ' + gradeText(badge.rating, prefs.rating))}
          <button type="button" class={['rating', { subdued: !cell.last && aimStep !== step }]} title={label} aria-label={label + '，查看分析'}
            onfocus={e => { if (e.currentTarget.matches(':focus-visible')) focusedBadge = step; }}
            onblur={() => focusedBadge = undefined}
            onclick={() => ratings.inspect(step)}>
            <!-- 角标与步号分列，两侧留出内边距和聚焦放大的余量。 -->
            <MoveMarks entry={badge.rating} {step} size={badgeSize}
              available={metrics.cellPx - 17 - Math.max(2, String(step).length) * 7}/>
          </button>
        {/if}
      </div>
    {/each}
    {#each compactRatings as { rating, step, size, x, y } (step)}
      <span class="compact-rating" style:left={x + metrics.cellPx + 'px'} style:top={y + 'px'}>
        <MoveMarks entry={rating} {step} {size} available={metrics.cellPx}/>
      </span>
    {/each}
  </div>
</div>

<style>
  .compact-rating {
    display: flex; position: absolute; z-index: 3; pointer-events: none;
    transform: translateX(-100%); background: var(--surface); border-radius: 4px;
  }
  .tags {
    position: absolute; z-index: 3; width: var(--cell); pointer-events: none;
    display: flex; justify-content: space-between; align-items: flex-start;
    padding: var(--badge-inset) clamp(1px, var(--cell) * .1 - 2px, var(--badge-inset)) 0;
  }
  .tags button {
    pointer-events: auto; position: relative; flex: none; min-height: 0; border: 0;
    transition: transform var(--dur) var(--settle), background-color var(--dur), color var(--dur), opacity var(--quick);
  }
  .rating { display: flex; padding: 0; border-radius: 5px; background: transparent; }
  .rating.subdued:not(:hover, :focus-visible) { opacity: .72; }
  .rating:hover, .rating:focus-visible { transform: scale(1.14); }
  .tags .step {
    font-size: clamp(7px, var(--cell) * .17 + 1px, 15px); line-height: 1.15;
    font-weight: 600; min-width: 1.1em; padding: 0 .1em; border-radius: 3px;
    color: var(--fg-2); background: transparent; opacity: .56;
  }
  .tags.active .step { opacity: 1; }
  .step.hollow { color: var(--status-spec); background: var(--status-spec-soft); }
  .step.ahead { color: var(--fg-3); font-weight: 400; }
  .tags .step:hover, .tags .step:focus-visible {
    color: var(--accent-strong); opacity: 1; background: var(--accent-soft); transform: scale(1.1); text-decoration: underline;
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
    --stroke: clamp(2px, calc(var(--cell) * .075), 5px);
    --badge-inset: calc(var(--rim) + 1.5px);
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
  .board[data-ban="0"] { --ban: var(--ink-0); --hatch: var(--mark-0); }
  .board[data-ban="1"] { --ban: var(--ink-1); --hatch: var(--mark-1); --angle: 45deg; }
  .board[data-ban="both"] { --ban: var(--fg-2); --hatch: var(--fg); --strength: 12%; }
  .hatched > .cell:not(:has(> *), .last, .compared) {
    background-image: repeating-linear-gradient(var(--angle, 135deg),
      transparent 0 calc(var(--hatch-period) - 1.6px),
      color-mix(in srgb, var(--hatch) var(--strength, 21%), transparent) calc(var(--hatch-period) - 1.1px) calc(var(--hatch-period) - .5px),
      transparent var(--hatch-period));
  }
  .ban { position: absolute; pointer-events: none; color: var(--ban); }
  .cell > .ban { width: clamp(10px, 27%, 22px); opacity: .8; }
  .board > .ban {
    bottom: var(--rim);
    right: var(--rim);
    width: clamp(10px, calc(var(--cell) * .255), 20px);
    border-radius: 3px;
    background: var(--paper);
    z-index: 2;
  }
  .watermark {
    position: absolute; pointer-events: none;
    inset: -18%; opacity: .13;
    display: grid; place-items: center;
  }
  .watermark :global(.mark) { position: absolute; }
  .board .cell {
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    transition: none;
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
  .board .cell:is(.ghost, .suggested, .graded)::after { display: none; }
  .ghost .slot { opacity: .4; }
  .candidate {
    position: absolute; z-index: 2; display: inline-flex; pointer-events: none;
    transition: opacity var(--quick);
  }
  .crowded .cell:not(.last, .compared, .suggested, .ghost, :hover, :focus-visible) .candidate { opacity: .73; }

  /* 光晕以格心为圆心，独立于读数的行数和宽度。 */
  .suggested .candidate { inset: 0; align-items: center; justify-content: center; }
  .suggested .candidate::before {
    content: ''; position: absolute; z-index: -1; inset: 0;
    background: var(--suggestion-glow); opacity: .76;
  }
  .ghost .slot { z-index: 2; }
  .board .cell.ghost.graded .slot {
    inset: auto var(--rim) var(--rim) auto;
    width: 30%; height: 30%; opacity: .85;
  }
  .destination:not(.free), .ghost .slot { animation: arrive var(--quick) var(--ease); }
  @media (prefers-reduced-motion: no-preference) {
    .macro:not(.reviewing) .candidate { animation: arrive var(--dur) var(--ease); }
    .suggested .candidate::before { animation: glow 2.6s ease-in-out infinite; }
    .bulb { animation: recommend var(--reveal) var(--settle); }
  }
  @keyframes glow {
    0%, 100% { opacity: .48; }
    50% { opacity: 1; }
  }
  @keyframes recommend { from { opacity: .1; scale: .86; } }
  .analyzing.compact .cell:is(.last, .compared) { --rim: 2px; }
  .analyzing .cell.inspectable { cursor: pointer; }
  .board .cell.compared {
    background: var(--accent-soft);
    box-shadow: inset 0 0 0 var(--rim) var(--accent);
  }
  .analyzing .cell.unmarked::after {
    content: ''; width: 10%; aspect-ratio: 1; border-radius: 50%;
    background: var(--turn); opacity: .43;
  }
  .analyzing .cell.unmarked:is(.last, .compared)::after { display: none; }
  /* 给居中的候选留出空间，后续落子仍可通过淡色棋子和步号辨认。 */
  .board .cell.graded .slot.ahead {
    inset: auto var(--rim) var(--rim) auto;
    width: 28%; height: 28%; translate: none;
  }
  .board .cell.graded.stacked .slot {
    inset: auto 0 0 auto; width: 22%; height: 22%;
  }
  /* 小格没有步号，浅色后续棋子放在角落，避免遮住中央标记。 */
  .compact .cell.graded .slot.ahead {
    inset: auto -3% -3% auto;
    width: 39%; height: 39%; --stone-ghost-opacity: .43;
  }
  .compact .graded .ahead :global(.mark:not(.hollow) > *) {
    vector-effect: non-scaling-stroke; stroke-width: 1;
  }
  .tags.future { padding: clamp(1px, var(--cell) * .045, 3.5px); }
  .tags.future .step { font-size: clamp(7px, var(--cell) * .16, 11px); padding: 0 1px; }
  .showMarks .lines, .showMarks .ban { opacity: .64; }
  .bulb {
    position: absolute; pointer-events: none; z-index: 2;
    width: 52%; max-width: 46px; padding: 4%; box-sizing: border-box;
    --bulb-cut: var(--accent-strong);
    color: var(--surface); background: var(--bulb-cut); border-radius: 50%;
    box-shadow: 0 0 0 calc(var(--cell) * .056) color-mix(in srgb, var(--accent) 15%, transparent);
    transition: scale var(--quick) var(--settle);
  }
  .compact .bulb { width: 64%; }
  .ghost .bulb { scale: 1.06; }
  @keyframes arrive { from { opacity: 0; } }
  /* 只过渡光标附近的格子，切换可下范围时不逐格动画。 */
  .macro:not(.reviewing) .cell:is(.ghost, .last), .analyzing .cell.compared {
    transition: background-color var(--quick) var(--ease);
  }
  .board .cell:focus-visible { outline: 2px solid var(--accent-strong); outline-offset: -2px; }
  .board .cell.ghost:focus-visible { outline: none; }

  .board .cell.last { background: var(--cell-last-bg); }
  /* 实着在宫边时，保持四条边连续可见。 */
  .cell.last::before {
    content: ''; position: absolute; inset: 0; z-index: 2; pointer-events: none;
    border-radius: inherit; box-shadow: inset 0 0 0 var(--rim) var(--cell-last-ring);
  }
  .focused .cell.playable::after,
  .cell.opening::after {
    content: '';
    position: absolute;
    width: clamp(3px, calc(var(--cell) * .105), 9px);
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
  /* 对方禁落时，当前方仍可下。给居中的禁落图标留出空间。 */
  .board .cell:has(> .ban)::after { position: absolute; top: var(--rim); right: var(--rim); }
  .board .cell:is(.graded, .suggested, :has(> .ban))[data-destination]:not(.ghost)::after {
    display: block; position: absolute; z-index: 2; top: var(--rim); right: var(--rim);
    font-size: clamp(8px, calc(var(--cell) * .18), 13px);
    padding-inline: 1px; border-radius: 2px; background: var(--paper); opacity: 1;
  }
  .compact .board .cell:is(.graded, .suggested, :has(> .ban))[data-destination]:not(.ghost)::after { top: 0; right: 0; }
  .slot {
    position: absolute;
    inset: 8%; z-index: 1;
    pointer-events: none;
  }

  .numbered:not(.ghost) .slot {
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
  .lines polyline { opacity: 0.65; }
  .lines .halo { stroke-width: calc(2.2 * var(--stroke)); stroke: var(--surface); opacity: 0.86; }
  .lines .victory { stroke-width: calc(1.4 * var(--stroke)); opacity: 1; }

  .placing .last .slot { animation: place var(--dur) var(--settle); }
  .placing .tags.active .step, .macro:not(.reviewing) .tags .rating { animation: icon-in var(--dur) var(--settle); }
  @media (prefers-reduced-motion: no-preference) {
    .locating .cell.last::before { animation: locate-cell var(--emphasis) var(--settle); }
    .locating .cell.last > :is(.slot, .candidate, .bulb),
    .locating .cell.compared > .candidate { animation: locate-mark var(--reveal) var(--settle); }
    .locating .tags.active .step { animation: icon-in var(--reveal) var(--settle); }
    .placing .board.targeted::before { transition: opacity var(--dur) var(--ease); }
    /* 按连线的格号复用节点，只让新线从中心展开，保留色弱模式的虚线。 */
    .placing .watermark, .placing .lines polyline {
      transition: transform var(--reveal) var(--settle), opacity var(--reveal) var(--ease);
    }
    .placing .lines polyline { transform-box: fill-box; transform-origin: center; }
    .placing .lines :is(.halo, .victory) { transition-duration: var(--emphasis); }
    @starting-style {
      .placing .board.targeted::before { opacity: .4; }
      .placing .watermark { transform: scale(.92); opacity: 0; }
      .placing .lines polyline { transform: scale(.25); opacity: .18; }
    }
  }
  @keyframes locate-cell {
    from { transform: scale(.74); background: var(--cell-last-bg); opacity: .48; }
    48% { transform: scale(.97); box-shadow: inset 0 0 0 calc(var(--rim) * 1.6) var(--cell-last-ring); }
  }
  @keyframes locate-mark {
    from { opacity: .52; scale: .84; }
    65% { scale: 1.045; }
  }
  @keyframes place {
    from { opacity: .54; transform: scale(.72); }
    62% { transform: scale(1.05); }
  }
</style>
