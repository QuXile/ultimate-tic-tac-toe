<script lang="ts">
  import { routingName } from '@uttt/core';
  import { MediaQuery } from 'svelte/reactivity';
  import { params } from '../params.svelte';
  import { analysis } from '../match/analysisView.svelte';
  import { solved } from '../match/marks';
  import { aiReading, consequence, gradeText, points, resultText } from '../match/ratingText';
  import { game } from '../game.svelte';
  import { ratings } from '../ai/ratings.svelte';
  import { pickLabel } from '../decide/rate';
  import { prefs } from '../prefs.svelte';
  import { playerName, targetText } from '../settings/format';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import SideDetail from '../SideDetail.svelte';
  import HintDetail from './HintDetail.svelte';
  import type { BoardNote } from './Board.svelte';

  let { note, showTargets = $bindable() }: { note: BoardNote | null; showTargets: boolean } = $props();

  const touch = new MediaQuery('(hover: none) and (pointer: coarse)');
  const room = game.room;
  const snap = $derived(game.projection);
  const review = $derived(game.reviewing);
  const analyzing = $derived(params.analyzing);
  const preview = $derived(analyzing ? null : game.previewBoard);
  const at = $derived(game.previewStep ?? snap.archive.cursor);
  const previewHint = $derived(game.dragStep === null ? '移开棋谱后恢复' : '松开跳转');
  const comparing = $derived(analyzing && game.previewStep === null && analysis.comparing);
  const previewing = $derived(game.previewStep !== null || comparing && analysis.chosen !== analysis.focus);
  const last = $derived(game.rows[at - 1]);
  const reading = $derived.by(() => {
    if (!analyzing || !at || game.previewStep !== null || !analysis.selected) return;
    const { actual } = analysis.selected;
    const estimate = actual.estimate !== undefined ? points(actual.estimate) : '';
    const result = solved(actual) && resultText(actual, true, analysis.distances);
    const verdict = analysis.entry && consequence(analysis.selected, analysis.entry.analysis);
    if (verdict || result) return [verdict, result].filter(Boolean).join(' · ');
    const grade = aiReading(analysis.selected, prefs.rating);
    return estimate || grade ? ['AI', estimate, grade].filter(Boolean).join(' ') : '';
  });
  const view = $derived(preview?.view ?? snap.view);
  const destinations = $derived(view.selectable);
  const single = $derived(destinations.length === 1 ? destinations[0] : undefined);
  const owner = $derived(single === undefined ? null : view.boardOwners[single] ?? null);
  const mapping = $derived(routingName(snap.archive.config.settings['routing']));
  const restricted = $derived(snap.legal.length < snap.grid.cells * snap.grid.boards);
  const unavailable = $derived(room.offline || room.hostAway || !!game.aiBlock || !!snap.error);
  const message = $derived.by(() => {
    if (preview || note) return '';
    if (ratings.asking) {
      if (!ratings.hint.ready) return ratings.engine + ' 正在分析落点…';
      if (ratings.hint.id === undefined) return '无法比较，可增加计算量后重试';
    }
    if (review || snap.displayOutcome || unavailable) return '';
    if (!game.liveTrial) {
      const empty = room.vacancy[0];
      if (empty !== undefined) {
        if (!room.spectator) return '等待' + playerName(empty) + '入座';
        if (!room.sitDisabled) return '点棋手栏空位' + room.sitLabel;
        return '';
      }
      if (room.seatAway) return '';
    }
    if (snap.run === 'idle') {
      if (room.guest) return '等待房主开始对局';
      if (game.aiTurn) return '开始后 AI 先落子';
      if (!room.controls(snap.current)) return '开始后等待先手落子';
      return restricted ? '首步可选 ' + snap.legal.length + ' 格，点击圆点开局' : '点空格开局';
    }
    return '';
  });
  const detail = $derived.by(() => {
    if (preview) return previewHint;
    if (snap.displayOutcome) return view.endReason || (game.liveTrial ? '推演结束' : '本局结束');
    if (review) return game.otherBranch ? '分支 ' + game.branchName : '';
    if (game.liveTrial && !room.mayPropose) return '共同推演';
    if (snap.run !== 'idle' && game.aiTurn && room.canSubstitute) return '点击可选格代下';
    if (unavailable || room.waiting) return '';
    if (snap.run === 'paused' && room.controls(snap.current)) return '点击可选格继续';
    if (owner !== null) return '本宫归' + playerName(owner) + '，仍可落子';
    if (touch.current && room.controls(snap.current)) return '长按预览去向';
    return single === undefined ? '' : '可选 ' + snap.legal.length + ' 格';
  });
  const label = $derived(preview ? at ? '预览 ' + at : '预览开局' : review ? '回看 ' + at : game.speculating ? '推演 ' + at : at ? '第 ' + at + ' 步' : '开局');
  const target = $derived(targetText(destinations, snap.grid.boards).short);
</script>

<div class="board-status">
  <div class="readout" role="status" aria-atomic="true">
    {#if game.boardFeedback}
      <Icon name="info" size={16}/>
      <span class="truncate" title={game.boardFeedback}>{game.boardFeedback}</span>
    {:else if game.previewCandidate !== undefined}
      <span class="label highlight">预览候选</span>
      <div class="reading">
        <span class="path">
          <Mark player={preview?.current ?? analysis.board.current} inline/>
          <strong>{analysis.label(game.previewCandidate)}</strong>
        </span>
        <span class="extra truncate">{previewHint}</span>
      </div>
    {:else if analyzing}
      {#if last}
        <span class={['label', { highlight: comparing }]}>{previewing ? '预览' : comparing ? '对照' : '实着'}</span>
        <div class="reading">
          <span class="path">
            <Mark player={last.player} hollow={last.hollow} inline/>
            <strong>{comparing ? analysis.label(analysis.focus) : last.text}</strong>
            {#if game.previewStep === null && analysis.route}
              <span class="destination">
                <Icon name="arrow" size={15}/>
                {#if analysis.route.targets.size}<Mark player={last.player ? 0 : 1} inline/>{/if}
                <strong>{analysis.route.destination}</strong>
              </span>
            {/if}
          </span>
          {#if reading && analysis.selected}
            {const detail = $derived([analysis.route?.effects, reading].filter(Boolean).join(' · '))}
            {const description = $derived(gradeText(analysis.selected, prefs.rating))}
            <span class="extra truncate" title={detail + ' · ' + description} aria-hidden="true">{detail}</span>
            <span class="sr-only">{[analysis.route?.effects, description].filter(Boolean).join(' · ')}</span>
          {:else if game.previewStep !== null}
            <span class="extra truncate">{previewHint}</span>
          {/if}
        </div>
      {:else if game.previewStep === 0}
        <span class="label">预览开局</span><span>{previewHint}</span>
      {/if}
    {:else if message}
      <Icon name={ratings.asking ? 'hint' : 'info'} size={16}/>
      <span class="truncate" title={message}>{message}</span>
    {:else if note && !preview}
      <span class={['label', { highlight: note.kind !== 'ban' }]}>
        {#if note.kind === 'ban'}<Icon name="ban" size={15}/>禁落
        {:else if note.kind === 'preview'}<Icon name="route" size={15}/>试落
        {:else}<Icon name="hint" size={15}/>{ratings.hint.pick ? pickLabel(ratings.hint.pick, prefs.rating) : '建议'}{/if}
      </span>
      <div class="reading">
        <span class="path">
          {#if note.kind !== 'ban'}<Mark player={snap.current} inline/>{/if}
          <strong>{note.move}</strong>
          {#if note.destination}
            <Icon name="arrow" size={15}/>
            {#if note.next}<Mark player={snap.current ? 0 : 1} inline/>{/if}
            <strong>{note.destination}</strong>
          {/if}
        </span>
        {#if note.detail}<span class="extra truncate" title={note.detail}>{note.detail}</span>{/if}
      </div>
    {:else}
      <span class="label">{label}</span>
      <div class="reading">
        <span class="path">
          {#if last}
            <Mark player={last.player} hollow={last.hollow} inline/><strong>{last.text}</strong>
          {/if}
          {#if destinations.length}
            {#if last}<Icon name="arrow" size={15}/>{/if}
            <Mark player={preview?.current ?? snap.current} inline/><strong title={preview ? undefined : game.status.placementTitle}>{target}</strong>
          {/if}
        </span>
        {#if detail}<span class="extra truncate" title={detail}>{detail}</span>{/if}
      </div>
    {/if}
  </div>
  {#if analyzing}
    {#if analysis.chosen !== analysis.played && game.previewStep === null}
      <button class="restore" aria-label="棋盘返回实着" onclick={() => analysis.pin()}><Icon name="undo" size={15}/>返回实着</button>
    {/if}
  {/if}
  {#if game.track.cursor < game.track.max}
    <button aria-label="回看时显示未来的落子" aria-pressed={prefs.options.showAhead}
      title={prefs.options.showAhead ? '隐藏这一步之后的落子' : '用浅色显示这一步之后的落子'}
      onclick={() => game.applyOptions({ showAhead: !prefs.options.showAhead })}>
      <Icon name={prefs.options.showAhead ? 'eye' : 'eyeOff'} size={16}/><span>后续落子</span>
    </button>
  {/if}
  {#if !analyzing && review}
    <button class="latest" aria-label="棋盘{game.liveLabel}" title={game.liveLabel}
      onclick={() => game.goLive()}><Icon name="latest" size={16}/></button>
  {:else if !analyzing && !snap.displayOutcome}
    <button aria-label="显示目标宫号" aria-pressed={showTargets}
      title={mapping + ' · 在可选格中显示对方下一手的目标宫号'} onclick={() => showTargets = !showTargets}>
      <Icon name="board" size={15}/><span>目标宫号</span>
    </button>
  {/if}
  {#if !analyzing && !preview && room.ratesAllowed && ratings.hint.choices?.length && ratings.hint.pick}
    <SideDetail name="page:hint" title="落子建议" icon="hint" right width={396}>
      {#snippet trigger(props)}
        <button {...props} aria-label="查看落子建议详情" title="查看落子建议详情">
          <Icon name="hint" size={16}/><span>查看详情</span>
        </button>
      {/snippet}
      {#key game.turnKey}
        <HintDetail choices={ratings.hint.choices} pick={ratings.hint.pick}/>
      {/key}
    </SideDetail>
  {/if}
</div>

<style>
  .board-status, .readout, .reading, .path, .label, button, .destination { display: flex; align-items: center; }
  .destination { gap: 5px; }
  .board-status {
    width: var(--bar-width); margin-inline: auto; height: 32px; flex: none; gap: 5px;
    color: var(--fg-2); font-size: var(--fs-sm); line-height: 1.3; white-space: nowrap;
    container-type: inline-size; font-variant-numeric: tabular-nums;
  }
  .readout { flex: 1; gap: 9px; min-width: 0; overflow: hidden; }
  .reading, .path { min-width: 0; gap: 6px; }
  .path { flex: none; }
  .readout :global(svg:not(.mark)) { color: var(--fg-3); }
  strong { font-weight: 550; color: var(--fg); }
  .label { justify-content: center; flex: none; gap: 4px; min-width: 68px; height: 24px; padding: 0 6px;
    border-radius: var(--r-sm); color: var(--fg-2); background: var(--surface-3); font-size: var(--fs-xs); }
  .highlight, .readout .highlight :global(svg) { color: var(--accent-strong); background: var(--accent-soft); }
  .extra { color: var(--fg-3); margin-left: 5px; padding-left: 12px; border-left: 1px solid var(--line-strong); }
  button { flex: none; justify-content: center; height: 28px; padding: 0 8px; gap: 6px; border-color: transparent; background: transparent; }
  .label, button {
    transition: color var(--quick), background-color var(--dur), border-color var(--dur), opacity var(--dur);
  }
  @starting-style {
    .label, button { opacity: .5; }
  }
  button[aria-pressed=true] { color: var(--accent-strong); background: var(--accent-soft); }
  @media (hover: hover) {
    button:enabled:not([aria-pressed=true]):hover { color: var(--accent-strong); background: var(--surface); border-color: var(--line); }
  }
  .latest { width: 30px; padding: 0; }
  @container (max-width: 512px) {
    .readout, .path, button { font-size: var(--fs-xs); gap: 4px; }
    .reading { flex-direction: column; align-items: flex-start; gap: 0; }
    .extra { margin-left: 0; padding-left: 0; border: 0; font-size: var(--fs-dense); max-width: 100%; }
    .label { min-width: 54px; }
    button { padding: 0 6px; }
  }
  @container (max-width: 410px) {
    button span, .label :global(svg) { display: none; }
    button:not(.restore) { width: 30px; }
    .restore { padding-inline: 5px; }
    .restore :global(svg), .destination :global(.mark) { display: none; }
    .destination { gap: 2px; }
  }
  @container (max-width: 325px) {
    .label { min-width: 46px; padding-inline: 3px; font-size: var(--fs-dense); }
    .path { gap: 3px; font-size: var(--fs-dense); }
    .path :global(svg) { width: 12px; }
  }
</style>
