<script lang="ts">
  import { victoryLabels, METRICS } from '@uttt/core';
  import Board, { type BoardNote } from './Board.svelte';
  import BoardStatus from './BoardStatus.svelte';
  import Icon from '../Icon.svelte';
  import { game } from '../game.svelte';
  import { ratings } from '../ai/ratings.svelte';
  import { analysis } from '../match/analysisView.svelte';
  import { params } from '../params.svelte';

  let { covered }: { covered: boolean } = $props();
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
  const canAsk = $derived(!ratings.unavailable);
  let note = $state.raw<BoardNote | null>(null);
  let frame: HTMLDivElement;
  let zoom = $state(false);
  let showTargets = $state(false);
  const analyzing = $derived(params.analyzing);
  const selectable = $derived(analyzing ? analysis.board.view.selectable : snap.view.selectable);
  const oneBoard = $derived(selectable.length === 1 ? selectable[0] : undefined);
  const editingHint = $derived(params.panel === 'rating' &&
    (params.detail?.name === 'suggestions' || params.detail?.name === 'hintContent'));
  const asking = $derived(ratings.asking);
  const engine = $derived(ratings.engine);

  const location = $derived((analyzing ? '分析' : '对局') + game.branchName + '/' + game.track.cursor);
  let beforePreview: { location: string; left: number; top: number } | undefined;
  $effect(() => {
    if (!zoom) {
      beforePreview = undefined;
      return;
    }
    const preview = game.previewStep, current = location;
    // 预览只临时移动放大视口。连续跨行时保留最初的手动位置，确认选步或切换分支后才跟随新光标。
    const restore = preview === null && beforePreview?.location === current ? beforePreview : undefined;
    if (preview === null) beforePreview = undefined;
    else beforePreview ??= { location: current, left: frame.scrollLeft, top: frame.scrollTop };
    const last = preview ?? ((analyzing || game.reviewing || snap.displayOutcome) && game.track.cursor);
    const selector = last ? '.cell.last' : !analyzing && ratings.pick ? '.cell.suggested'
      : oneBoard === undefined ? '.macro' : '.board.playable';
    const target = frame.querySelector(selector);
    if (!target) return;
    let first = true;
    const follow = new ResizeObserver(() => {
      if (first && restore) {
        first = false;
        frame.scrollTo(restore.left, restore.top);
        return;
      }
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
</script>

<section class="table" inert={covered} aria-label={analyzing ? '分析棋盘' : '棋盘'} style:--aspect={(grid.cols / grid.rows) ** 2}>
  <div class="board-head">
    <button class="label" title={description}
      onclick={() => params.openPanel('rules')}>
      <Icon name="board" size={19}/><strong>{game.ruleName}</strong><Icon name="down" size={14}/>
    </button>
    <span class="dims num" title={description}>{grid.cols}×{grid.rows}<span>&nbsp;· 宫内连 {grid.k} · {summary}</span></span>
    {#if analyzing}
      <div class="context num">
        {#if analysis.boardStep}
          <span>第 {analysis.boardStep} 步<span class="before">落子前</span></span>
          <span class="actual" title="边框标出实着，选择其他落点可对照">实着</span>
          {#if analysis.boardSuggestion !== undefined}
            <span class="actual best" title={analysis.boardSuggestion === analysis.played
              ? '实着也是建议落点' : '蓝色光晕标出建议落点，点选后可与实着对照'}>建议</span>
          {/if}
        {:else}开局{/if}
      </div>
    {:else}
      <div class="advice" role="group" aria-label="落子建议">
        <button title={ratings.unavailable ?? (asking ? '收起本手建议' : `${engine} · 分析当前局面`)}
          class={{ active: asking, busy: asking && !ratings.advice }}
          disabled={!canAsk} aria-pressed={asking} onclick={() => asking ? ratings.dismiss() : ratings.request()}>
          <Icon name="hint"/>{asking ? '收起建议' : '落子建议'}
        </button>
        <button title="落子建议设置 · {engine}" aria-label="落子建议设置" aria-expanded={editingHint}
          class={{ active: editingHint }} onclick={() => params.editAi('rating', 'suggestions')}>
          <Icon name="adjust" size={16}/>
        </button>
      </div>
      {#if !room.guest}
        <button title="重置棋盘" aria-label="重置棋盘"
          disabled={game.notStarted || room.locked} onclick={() => game.resetBoard()}><Icon name="reset"/></button>
      {/if}
    {/if}
    <button title={zoom ? '还原棋盘' : '放大棋盘'} aria-label={zoom ? '还原棋盘' : '放大棋盘'} aria-pressed={zoom} class={{ active: zoom }}
      onclick={() => zoom = !zoom}><Icon name={zoom ? 'shrink' : 'expand'} size={19}/></button>
  </div>
  <div class={['board-frame', { zoom }]} bind:this={frame}
    style:--w="{grid.cols ** 2 * 40 + 60}px" style:--h="{grid.rows ** 2 * 40 + 60}px">
    <div class="space">
      <Board showTargets={!analyzing && showTargets} onRoute={value => { note = value; }} />
    </div>
  </div>
  <BoardStatus {note} bind:showTargets/>
</section>
<style>
  .table {
    --bar-width: clamp(min(405px, 100%), (100dvh - 200px) * var(--aspect), 100%);
    container-type: inline-size;
    display: flex; flex-direction: column; justify-content: center;
    min-height: 0; min-width: 0; gap: clamp(8px, 1.6vh, 18px);
  }
  .board-head, button { display: flex; align-items: center; gap: 7px; }
  .board-head { width: var(--bar-width); margin-inline: auto; flex: none; min-height: 36px; gap: 4px; white-space: nowrap; container-type: inline-size; }
  .dims, .label strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .board-head > button { flex-shrink: 0; }
  .dims { font-size: 13px; color: var(--fg-3); flex: 1; container-type: inline-size; }
  button { padding: 8px; height: 34px; font-size: 13px; font-weight: 550; color: var(--fg-2); background: transparent; border: 0; }
  button.label { max-width: 37%; color: var(--fg); font-size: 16px; margin-left: -5px; }
  .label :global(svg) { flex-shrink: 0; }
  .label :global(svg:first-child) { color: var(--accent); }
  button:hover:not(:disabled) { color: var(--accent-strong); background: var(--surface); }
  .context, .actual { display: flex; flex: none; align-items: center; gap: 12px; color: var(--fg-2); font-size: 13px; }
  .actual { gap: 5px; margin-right: 4px; }
  .actual::before {
    content: ''; width: 13px; height: 13px; border-radius: 3px; box-sizing: border-box;
    background: var(--cell-last-bg); border: 2px solid var(--cell-last-ring);
  }
  .actual.best::before { width: 18px; height: 18px; border: 0; background: var(--suggestion-glow); }
  .advice {
    display: flex; align-items: center; flex: none; background: var(--surface);
    border: 1px solid var(--line); border-radius: var(--r-sm);
  }
  .advice button { height: 32px; border-radius: calc(var(--r-sm) - 1px) 0 0 calc(var(--r-sm) - 1px); }
  .advice button + button { border-radius: 0 calc(var(--r-sm) - 1px) calc(var(--r-sm) - 1px) 0; border-left: 1px solid var(--line); }
  .advice button:focus-visible { outline-offset: -2px; }
  button.active, .advice button:hover:not(:disabled) { background: var(--accent-soft); color: var(--accent-strong); }
  @media (prefers-reduced-motion: no-preference) {
    .context, .advice, .actual.best { transition: opacity var(--dur) var(--ease); }
    @starting-style {
      .context, .advice, .actual.best { opacity: .4; }
    }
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
  @media (max-width: 740px), (max-aspect-ratio: 1/1) {
    .table { --bar-width: 100%; gap: 8px; }
    .board-frame { max-height: min(56dvh, 700px); }
  }
  @media (min-width: 700px) and (max-aspect-ratio: 1/1) {
    .table { --bar-width: clamp(min(405px, 100%), min(56dvh, 700px) * var(--aspect), 100%); }
  }
  @media (min-width: 741px) and (max-height: 560px) {
    .table { position: sticky; top: 8px; height: max(288px, 100dvh - var(--topbar-h) - 16px); gap: 4px; }
  }
  @container (max-width: 200px) {
    .dims span { display: none; }
  }
  @container (max-width: 430px) {
    button.label { font-size: 14px; }
    .board-head { gap: 0; }
    .context { gap: 7px; }
    .context, .actual { font-size: 12px; }
    button, .dims { font-size: 12px; gap: 4px; }
    button { padding: 6px; }
  }
  @container (max-width: 380px) {
    .context:has(.best) .before { display: none; }
    .actual { gap: 3px; margin-right: 0; }
  }
  @container (max-width: 309px) { .label :global(svg:first-child) { display: none; } }
</style>
