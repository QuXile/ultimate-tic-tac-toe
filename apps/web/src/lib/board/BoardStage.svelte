<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import { position, routingName, sameLine, victoryLabels, METRICS, type Archive, type Move } from '@uttt/core';
  import Board from './Board.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import { playerName } from '../settings/format';
  import { game } from '../game.svelte';
  import { createAIHost } from '../host';
  import { mctsEstimateMs } from '../ai/mctsCost';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';

  let { covered }: { covered: boolean } = $props();
  const touch = new MediaQuery('(hover: none) and (pointer: coarse)');
  const room = game.room;
  const snap = $derived(game.projection);
  const archive = $derived(snap.archive);
  const grid = $derived(snap.grid);
  const rule = $derived(game.rule);
  const summary = $derived.by(() => {
    const goals = game.goals;
    const wins = victoryLabels(goals);
    const order = goals.ranking.map(key => METRICS[key]).join(' → ');
    const ending = goals.limit ? goals.limit + ' 手' : '终局';
    return [wins.length ? wins.join('或') + '即胜' : '', order ? ending + '比' + order : ''].filter(Boolean).join(' · ');
  });
  const description = $derived(rule.describeSettings(archive.config.settings));
  const restricted = $derived(!archive.cursor && snap.legal.length < grid.cells * grid.boards);
  const review = $derived(game.reviewing);
  const canAsk = $derived(!game.hintUnavailable);
  let route = $state<string | null>(null);
  let frame: HTMLDivElement;
  let zoom = $state(false);
  let showTargets = $state(false);
  const mapping = $derived(routingName(archive.config.settings['routing']));
  const oneBoard = $derived(snap.view.selectable.length === 1 ? snap.view.selectable[0] : undefined);
  const owner = $derived(oneBoard === undefined ? null : snap.view.boardOwners[oneBoard] ?? null);
  const advisor = $derived(game.hintSeat);
  const engine = $derived(game.seatLabel('hint', advisor));
  const editingHint = $derived(params.panel === 'hint');
  let request = $state.raw<Archive | null>(null);
  let dismissed = $state.raw<Archive | null>(null);
  let revealed = $state(false);
  let lastCost: { by: typeof advisor; settings: Archive['config']['settings']; ms: number } | undefined;
  let answer = $state.raw<{ at: Archive; by: typeof advisor; move: Move } | null>(null);
  const current = $derived(canAsk && samePosition(request));
  const keepAdvisor = $derived(current || (prefs.options.hintDelayMs !== null && !room.hintRestriction &&
    !game.notStarted && !snap.outcome && archive.config.seats.some(seat => seat.kind === 'human')));
  const advisorHost = $derived(keepAdvisor ? createAIHost(rule.meta.id) : null);
  const asking = $derived(current && revealed);
  const suggestion = $derived(asking && answer?.at === request && answer.by === advisor ? answer.move : null);

  function samePosition(at: Archive | null) {
    return at?.cursor === archive.cursor && at.config.settings === archive.config.settings && sameLine(at, archive);
  }

  function dismiss() {
    if (!review) dismissed = archive;
    request = null;
  }

  function showAdvice() {
    if (!current) request = archive;
    revealed = true;
  }

  function estimatedCost() {
    const { aiId, settings } = advisor;
    if (settings['mode'] === 'policy') return 0;
    if (settings['budget'] !== 'work') return Number(settings['timeLimitMs'] ?? 0);
    const last = lastCost?.by === advisor && lastCost.settings === archive.config.settings ? lastCost.ms : 0;
    const simulation = aiId === 'mcts' || aiId === 'dual' ? mctsEstimateMs(settings, snap.rates[archive.cursor]) : 0;
    return Math.max(last, simulation ?? 0);
  }

  $effect(() => {
    if (game.notStarted) dismissed = null;
    if (asking) return;
    const delay = prefs.options.hintDelayMs;
    if (request && !current) request = null;
    if (delay === null || !canAsk || review || game.speculating || samePosition(dismissed)) {
      request = null;
      return;
    }
    if (snap.run !== 'playing') return;
    const remaining = delay - game.snap.clockMs;
    if (remaining <= 0) showAdvice();
    else if (!request && remaining <= estimatedCost() + 100) {
      revealed = false;
      request = archive;
    }
  });

  $effect(() => {
    const host = advisorHost;
    return () => host?.dispose();
  });

  $effect(() => {
    answer = null;
    if (!current || !request || !advisorHost) return;
    const at = request;
    const by = advisor;
    const state = position(rule, at, rule.grid(at.config.settings), at.cursor);
    const start = performance.now();
    const pending = advisorHost.request({
      state, player: rule.current(state), aiId: by.aiId, settings: by.settings, ruleSettings: at.config.settings,
    });
    let active = true;
    pending.result.then(move => {
      if (!active) return;
      if (!move) return dismiss();
      lastCost = { by, settings: at.config.settings, ms: performance.now() - start };
      answer = { at, by, move };
    }).catch(error => {
      if (active) {
        dismiss();
        params.warn(error instanceof Error ? error.message : '这一步暂时无法给出建议。');
      }
    });
    return () => { active = false; pending.cancel(); };
  });

  $effect(() => {
    if (!zoom) return;
    const selector = suggestion ? `[data-cell="${suggestion.board}-${suggestion.cell}"]`
      : oneBoard === undefined ? '.macro' : '.board.playable';
    const target = frame.querySelector(selector);
    if (!target) return;
    const follow = new ResizeObserver(() => {
      const box = frame.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      frame.scrollBy(
        rect.left - box.left + (rect.width - frame.clientWidth) / 2,
        rect.top - box.top + (rect.height - frame.clientHeight) / 2,
      );
    });
    follow.observe(frame);
    follow.observe(target);
    return () => follow.disconnect();
  });

  const vacancy = '空缺，点击座位或打开观战席入座';
  const hint = $derived(
    room.offline ? '连接中断，正在重连' :
    room.hostAway ? '等待房主重连' :
    game.previewBoard ? `正在预览第 ${game.previewBoard.step} 步，移开后恢复` :
    asking ? `${engine} 正在分析…` :
    review ? `回看${game.otherBranch ? '分支 ' + game.branchName + ' · ' : ''}第 ${archive.cursor} 步` :
    snap.outcome && snap.view.endReason ? snap.view.endReason + '，本局立即结算' :
    game.liveTrial && snap.outcome ? '推演已结束，可撤销或退出推演' :
    snap.outcome ? '本局已结束，可在棋谱中回看' :
    game.liveTrial ? (snap.run === 'paused' ? '推演已暂停' : !room.mayPropose ? '正在观看共同推演' : '推演中 · 可替双方试走') :
    room.vacancy.length ? vacancy :
    room.waiting ? '等待棋手重连' :
    game.aiBlock ? (room.guest ? '等待房主调整' : '请在「对局」中调整') + playerName(game.aiBlock.player) + '设置' :
    room.guest && snap.run === 'idle' ? '等待房主开始对局' :
    snap.run === 'idle' && game.seats[snap.current]?.seat.kind === 'ai' ? '点击「开始」，AI 将先落子' :
    snap.run === 'idle' && restricted ? `首步可选 ${snap.legal.length} 格，点击「开始」后可在圆点处落子` :
    snap.run === 'idle' ? '点击「开始」，任选一格落子' :
    snap.run === 'paused' ? '对局已暂停' :
    snap.thinking || snap.staged ? '等待 AI 落子' :
    room.spectator ? `正在观战 · 等待 ${room.occupant(snap.current)?.name ?? 'AI'} 落子` :
    !room.controls(snap.current) ? '等待对方落子' :
    showTargets ? `${mapping} · 数字代表目标宫` :
    touch.current && owner === null ? '长按预览去向，轻点落子' :
    ''
  );
</script>

<section class="table" inert={covered} aria-label="棋盘" style:--aspect={(grid.cols / grid.rows) ** 2}>
  <div class="board-head">
    <button class="label" title={description}
      onclick={() => params.togglePanel('rules')}>
      <Icon name="board" size={19}/><strong>{game.ruleName}</strong><Icon name="down" size={14}/>
    </button>
    <span class="dims num" title={description}>{grid.cols}×{grid.rows}<span>&nbsp;· 宫内连 {grid.k} · {summary}</span></span>
    <div class="advice" role="group" aria-label="落子建议">
      <button title={game.hintUnavailable ?? (asking ? '收起本手建议' : `${engine} · 分析当前局面`)}
        class={{ active: asking, busy: asking && !suggestion }}
        disabled={!canAsk} aria-pressed={asking} onclick={asking ? dismiss : showAdvice}>
        <Icon name="hint"/>{asking ? '收起建议' : '落子建议'}
      </button>
      <button title="落子建议设置 · {engine}" aria-label="落子建议设置" aria-expanded={editingHint}
        class={{ active: editingHint }} onclick={() => params.togglePanel('hint')}>
        <Icon name="adjust" size={16}/>
      </button>
    </div>
    {#if !room.guest}
      <button title="重置棋盘" aria-label="重置棋盘"
        disabled={game.notStarted || room.locked} onclick={() => game.resetBoard()}><Icon name="reset"/></button>
    {/if}
    <button title={zoom ? '还原棋盘' : '放大棋盘'} aria-label={zoom ? '还原棋盘' : '放大棋盘'} aria-pressed={zoom} class={{ active: zoom }}
      onclick={() => zoom = !zoom}><Icon name={zoom ? 'shrink' : 'expand'} size={19}/></button>
  </div>
  <div class={['board-frame', { zoom }]} bind:this={frame}
    style:--w="{grid.cols ** 2 * 40 + 60}px" style:--h="{grid.rows ** 2 * 40 + 60}px">
    <div class="space">
      <Board {suggestion} {engine} {showTargets} onRoute={value => route = value} />
    </div>
  </div>
  <div class={['route', { target: !!route || asking || !!game.previewBoard }]}>
    <span role="status">
      {#if route || hint}
        <Icon name={asking && !route ? 'hint' : 'route'} size={17}/>
        {#if !route && hint === vacancy}{#each room.vacancy as player}<Mark {player} inline/>{/each}{/if}{route ?? hint}
      {:else if owner !== null}
        <span class="owner"><Mark player={owner}/><span class="sr-only">{playerName(owner)}</span></span>
        方拥有该宫，本手仍可落子
      {:else}
        <i style:color="var(--mark-{snap.current})"></i>本手
        <i class="dashed" style:color="var(--mark-{1 - snap.current})"></i>下一手
        <span class="mapping">{mapping}</span>
      {/if}
    </span>
    {#if review}
      <button class="future" aria-label="回看时显示未来的落子" aria-pressed={prefs.options.showAhead}
        title={prefs.options.showAhead ? '隐藏这一步之后的落子' : '用浅色显示这一步之后的落子'}
        onclick={() => game.applyOptions({ showAhead: !prefs.options.showAhead })}>
        <Icon name={prefs.options.showAhead ? 'eye' : 'eyeOff'} size={16}/>后续落子
      </button>
      <button onclick={() => game.goLive()}>{game.otherBranch ? game.liveTrial ? '回到推演' : '回到实战' : '回到最新'}<Icon name="arrow" size={14}/></button>
    {:else if !snap.outcome && !asking && (showTargets || snap.run !== 'idle' || archive.config.settings['routing'] !== 'same')}
      <button aria-pressed={showTargets} title="在可选格中显示对方下一手的目标宫号"
        onclick={() => showTargets = !showTargets}>{showTargets ? '隐藏宫号' : '显示宫号'}</button>
    {/if}
  </div>
</section>
<style>
  .table {
    container-type: inline-size;
    display: flex; flex-direction: column; justify-content: center;
    min-height: 0; min-width: 0; gap: clamp(8px, 1.6vh, 18px);
  }
  .board-head, .route, .route > span, button { display: flex; align-items: center; gap: 7px; }
  .board-head, .route {
    flex: none; margin-inline: auto;
    width: clamp(min(405px, 100%), (100dvh - 200px) * var(--aspect), 100%);
  }
  .board-head { min-height: 36px; gap: 4px; white-space: nowrap; }
  .dims, .label strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .board-head > button { flex-shrink: 0; }
  .dims { font-size: 13px; color: var(--fg-3); margin-right: auto; }
  button { padding: 8px; height: 34px; font-size: 13px; font-weight: 550; color: var(--fg-2); background: transparent; border: 0; }
  button.label { max-width: 37%; color: var(--fg); font-size: 16px; margin-left: -5px; }
  .label :global(svg) { flex-shrink: 0; }
  .label :global(svg:first-child) { color: var(--accent); }
  button:hover:not(:disabled) { color: var(--accent-strong); background: var(--surface); }
  .advice {
    display: flex; align-items: center; flex: none; background: var(--surface);
    border: 1px solid var(--line); border-radius: var(--r-sm);
  }
  .advice button { height: 32px; border-radius: calc(var(--r-sm) - 1px) 0 0 calc(var(--r-sm) - 1px); }
  .advice button + button { border-radius: 0 calc(var(--r-sm) - 1px) calc(var(--r-sm) - 1px) 0; border-left: 1px solid var(--line); }
  .advice button:focus-visible { outline-offset: -2px; }
  button.active, .advice button:hover:not(:disabled), .route button { background: var(--accent-soft); color: var(--accent-strong); }
  @media (prefers-reduced-motion: no-preference) {
    .busy :global(svg) { animation: thinking 900ms ease-in-out infinite alternate; }
  }
  @keyframes thinking { to { opacity: .4; } }
  .board-frame { width: 100%; aspect-ratio: var(--aspect); min-width: 0; min-height: 0; }
  .space { width: 100%; height: 100%; }
  .zoom {
    container-type: size; align-self: center; overflow: auto; overscroll-behavior: contain;
    width: min(100%, max(var(--w), 155cqw * var(--aspect)));
    height: min(100cqw, max(var(--h), 155cqw / var(--aspect)));
    border-radius: var(--r-md);
  }
  .zoom .space {
    --wide: max(min(145cqw, 145cqh * var(--aspect)), min(var(--w), var(--h) * var(--aspect)));
    width: max(100%, var(--wide));
    height: max(100%, var(--wide) / var(--aspect));
  }
  .route :global(svg), .route button { flex-shrink: 0; }
  .route { justify-content: space-between; min-height: 32px; color: var(--fg-3); font-size: 13px; line-height: 1.25; }
  .target { color: var(--accent-strong); font-weight: 600; }
  .route > span { min-width: 0; text-wrap: pretty; }
  .route > span:only-child { margin-inline: auto; }
  .owner { width: 16px; height: 16px; flex-shrink: 0; }
  i { width: 15px; height: 15px; border: 2px solid; border-radius: 3px; }
  i.dashed { border-style: dashed; margin-left: 9px; }
  .mapping { border-left: 1px solid var(--line-strong); margin-left: 6px; padding-left: 12px; }
  .route button { height: 28px; white-space: nowrap; padding: 4px 8px; }
  .route .future { margin-left: auto; }
  .route .future[aria-pressed=false] { color: var(--fg-2); background: var(--surface); }
  .route button:hover { box-shadow: inset 0 0 0 1px var(--accent); }
  @media (max-width: 740px), (max-aspect-ratio: 1/1) {
    .board-head, .route { width: 100%; }
    .table { gap: 8px; }
    .board-frame { max-height: min(56dvh, 700px); }
    .route { font-size: 12px; }
  }
  @media (min-width: 700px) and (max-aspect-ratio: 1/1) {
    .board-head, .route { width: clamp(min(405px, 100%), min(56dvh, 700px) * var(--aspect), 100%); }
  }
  @media (min-width: 741px) and (max-height: 560px) {
    .table { position: sticky; top: 8px; height: max(288px, 100dvh - var(--topbar-h) - 16px); gap: 4px; }
    .route { font-size: 12px; }
  }
  @container (max-width: 490px) {
    .dims span { display: none; }
  }
  @container (max-width: 430px) {
    button.label { font-size: 14px; }
    .board-head { gap: 0; }
    button, .dims { font-size: 12px; gap: 4px; }
    button { padding: 6px; }
  }
  @container (max-width: 336px) {
    .dims span { display: none; }
    .route { gap: 4px; }
    .route button { padding-inline: 5px; }
  }
  @container (max-width: 309px) { .label :global(svg:first-child) { display: none; } }
</style>
