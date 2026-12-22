<script lang="ts">
  import OpeningGuide from './OpeningGuide.svelte';
  import Icon from './Icon.svelte';
  import SettingAccess from './SettingAccess.svelte';
  import BranchPicker from './BranchPicker.svelte';
  import { onDestroy, tick } from 'svelte';
  import { MAX_NOTE_LENGTH, VIEW_SETTINGS, formatElapsed, formatPercent1 } from '@uttt/core';
  import { ratePct } from './decide';
  import { stepInputValue } from './settings/format';
  import { game } from './game.svelte';
  import Mark from './Mark.svelte';
  import { params } from './params.svelte';
  import { prefs } from './prefs.svelte';

  let { guide = $bindable() }: { guide: boolean } = $props();
  const rows = $derived(game.rows);
  const track = $derived(game.track);
  const cursor = $derived(track.cursor);
  const total = $derived(track.max);

  const shared = $derived(game.shared);
  const readOnly = $derived(game.room.guest);
  const showRates = $derived(!game.winRateOff);
  const HOVER_DELAY_MS = 500;

  interface NoteRow {
    readonly step: number;
    readonly move: string;
    readonly note: string;
  }

  interface HoverNote {
    readonly branch: string;
    readonly step: number;
    readonly text: string;
    readonly top: number;
    readonly left: number;
    readonly above: boolean;
  }

  interface EditingNote {
    readonly branch: string;
    readonly step: number;
    readonly move: string;
  }

  let viewHeight = $state(0);
  let viewport = $state<HTMLDivElement | null>(null);
  let list = $state<HTMLOListElement | null>(null);
  let hover = $state<HoverNote | null>(null);
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  let editing = $state<EditingNote | null>(null);
  let noteDraft = $state('');
  let noteInput = $state<HTMLTextAreaElement | null>(null);
  let editorTrigger: HTMLElement | null = null;

  function hideHover(): void {
    if (hoverTimer !== undefined) {
      clearTimeout(hoverTimer);
      hoverTimer = undefined;
    }
    hover = null;
    game.clearBoardPreview();
  }

  function startHover(event: PointerEvent, row: NoteRow): void {
    hideHover();
    if (editing !== null || event.pointerType === 'touch') return;

    const target = event.currentTarget as HTMLElement;
    hoverTimer = setTimeout(() => {
      hoverTimer = undefined;
      if (!target.isConnected || editing !== null) return;
      const latest = rows[row.step - 1];
      if (!latest || latest.move !== row.move) return;
      const rect = target.getBoundingClientRect();
      const width = 320;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const above = rect.bottom + 180 > window.innerHeight;
      hover = {
        branch: game.branchName,
        step: latest.step,
        text: latest.note,
        top: above ? rect.top - 6 : rect.bottom + 6,
        left,
        above,
      };
      if (prefs.options.hoverBoardPreview) game.showBoardPreview(latest.step);
    }, HOVER_DELAY_MS);
  }

  function openEditor(event: MouseEvent | KeyboardEvent, row: NoteRow): void {
    if (readOnly && !row.note) return;
    event.preventDefault();
    hideHover();
    editorTrigger = event.currentTarget as HTMLElement;
    editing = { branch: game.branchName, step: row.step, move: row.move };
    noteDraft = row.note;
    void tick().then(() => {
      noteInput?.focus({ preventScroll: true });
      noteInput?.select();
      noteInput?.form?.scrollIntoView({ block: 'nearest' });
    });
  }

  function closeEditor(restoreFocus = true): void {
    editing = null;
    noteDraft = '';
    if (restoreFocus) editorTrigger?.focus();
    editorTrigger = null;
  }

  async function saveEditor(): Promise<void> {
    const target = editing;
    if (readOnly || !target || target.branch !== game.branchName || rows[target.step - 1]?.move !== target.move) return;
    if (await game.setNote(target.step, noteDraft) && target === editing) closeEditor();
  }

  function onEditorKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeEditor();
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      saveEditor();
    }
  }

  function onRowKeydown(event: KeyboardEvent, row: NoteRow): void {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      openEditor(event, row);
      return;
    }
    const next = event.key === 'ArrowUp' ? row.step - 1
      : event.key === 'ArrowDown' ? row.step + 1
      : event.key === 'Home' ? 0
      : event.key === 'End' ? total
      : null;
    if (next === null) return;
    event.preventDefault();
    go(next);
    list?.children[Math.max(0, next - 1)]?.querySelector('button')?.focus({ preventScroll: true });
  }

  onDestroy(() => {
    if (hoverTimer !== undefined) clearTimeout(hoverTimer);
    game.clearBoardPreview();
  });

  let lastBranch = '';
  let lastShared = false;
  $effect(() => {
    const branch = game.branchName;
    if (branch === lastBranch && shared === lastShared) return;
    lastBranch = branch;
    lastShared = shared;
    hideHover();
    closeEditor(false);
  });

  $effect(() => {
    if (params.panel !== 'none' || params.chartOpen) hideHover();
  });

  $effect(() => {
    if (!prefs.options.hoverBoardPreview) game.clearBoardPreview();
  });

  $effect(() => {
    if (hover && rows[hover.step - 1]?.note !== hover.text) hideHover();
    if (editing) {
      const current = rows[editing.step - 1];
      if (current?.move !== editing.move || (readOnly && !current.note)) closeEditor(false);
      else if (readOnly) noteDraft = current.note;
    }
  });

  $effect(() => {
    const step = cursor;
    if (!viewport || !list || !viewHeight || editing) return;
    const item = list.children[step - 1] as HTMLElement | undefined;
    if (!item) {
      viewport.scrollTop = 0;
      return;
    }
    const top = item.offsetTop - list.offsetTop;
    const bottom = item.offsetTop + item.offsetHeight;
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (bottom > viewport.scrollTop + viewHeight) viewport.scrollTop = bottom - viewHeight;
  });

  function go(step: number): void {
    hideHover();
    game.setPosition(Math.min(total, Math.max(0, step)));
  }

  function onInput(event: Event): void {
    const step = stepInputValue((event.currentTarget as HTMLInputElement).value);
    if (step !== null) go(step);
  }

  function onBlur(event: FocusEvent): void {
    (event.currentTarget as HTMLInputElement).value = String(cursor);
  }
  let reviewOpen = $state(false);
  let reviewButton = $state<HTMLButtonElement>();
  let reviewMenu = $state<HTMLElement>();

  function closeReview(event: Event) {
    if (reviewOpen && !reviewMenu?.contains(event.target as Node) && !reviewButton?.contains(event.target as Node)) reviewOpen = false;
  }
</script>

<svelte:window onresize={hideHover} onclick={closeReview} onfocusin={closeReview}
  onkeydown={event => {
    if (event.key === 'Escape' && reviewOpen) {
      reviewOpen = false;
      reviewButton?.focus();
    }
  }}/>

<section class={['log', { guide, trial: game.speculating }]}>
  <header>
    <h2 class="block-title"><Icon name={guide ? 'rules' : 'history'} size={18}/>{guide ? '玩法速览' : '棋谱'}</h2>
    {#if guide}
      <button class="switch" aria-label="棋谱" onclick={() => guide = false}>棋谱 <Icon name="arrow" size={15}/></button>
    {:else}
      <BranchPicker />
      <button class="help guide-link" title="查看玩法" aria-label="玩法速览" onclick={() => guide = true}><Icon name="help" size={16}/></button>
      <button class="help" title="回看设置" aria-label="回看设置" aria-expanded={reviewOpen} bind:this={reviewButton}
        onclick={() => reviewOpen = !reviewOpen}><Icon name="adjust" size={16}/></button>
      {#if reviewOpen}
        <div class="review-menu scroll-y" bind:this={reviewMenu}>
          {#await import('./AppFields.svelte') then { default: AppFields }}
            <AppFields title="本机回看" defs={VIEW_SETTINGS} compact />
          {/await}
        </div>
      {/if}
      <button class="chart" disabled={!game.hasMatch} title="查看这条分支的图表" onclick={() => params.openChart()}>
        <Icon name="chart" size={16}/>图表
      </button>
    {/if}
  </header>

  {#if guide}
    <div class="guide-body scroll-y"><OpeningGuide /></div>
  {:else}
    <div class={['entries scroll-y', { noRates: !showRates }]} bind:this={viewport} bind:clientHeight={viewHeight} onscroll={hideHover}>
      {#if total === 0}
        <div class="empty">
          <svg width="66" height="48" viewBox="0 0 66 48" fill="none"
            stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <g stroke="var(--line-strong)">
              <path d="M22 40l-8-1a3 3 0 0 1-3-4l4-27a3 3 0 0 1 4-2l18 3" />
              <rect x="21" y="5" width="32" height="38" rx="4" fill="var(--surface)" />
              <path d="M35 15h12M35 24h9M27 33h11" />
            </g>
            <path d="M26 13l4 4m-4 0 4-4" stroke="var(--mark-0)" />
            <circle cx="28" cy="24" r="2.4" stroke="var(--mark-1)" />
          </svg>
          <span>还没有落子。</span>
        </div>
      {:else}
        <div class="labels" aria-hidden="true">
          <span>步</span>
          <span>落子</span>
          {#if showRates}
            {#each [0, 1] as const as player}
              <span class="metric" title={shared ? '本机评估的胜率' : '落子后的预计胜率'}><span class="stone"><Mark {player}/></span>胜率</span>
            {/each}
          {/if}
          <span class="time">用时</span>
        </div>
        <ol class="list" bind:this={list}>
          {#each rows as row (row.step)}
            <li class={{ current: row.onCursor, hollow: row.hollow, ahead: row.ahead }}>
              <button type="button" class="row num" aria-current={row.onCursor ? 'step' : undefined}
                onclick={() => go(row.step)}
                onpointerenter={(event) => startHover(event, row)}
                onpointerleave={hideHover}
                oncontextmenu={(event) => openEditor(event, row)}
                onkeydown={(event) => onRowKeydown(event, row)}>
                <span class="n">{row.step}</span>
                <span class="move">
                  <span class="stone"><Mark player={row.player} hollow={row.hollow} /></span>
                  <span class="truncate">{row.text}</span>
                  {#if row.hollow}<span class="sr-only">推演</span>{/if}
                </span>
                {#if showRates}
                  {#each [0, 1] as const as player (player)}
                    {const pct = $derived(ratePct(row.rate, player))}
                    <span class={['rate', { dim: pct === null }]} aria-busy={row.rate.pending}
                      title={row.rate.title}>
                      <span class="sr-only">{player ? '后手' : '先手'}胜率</span>
                      {pct === null ? '—' : formatPercent1(pct / 100)}
                    </span>
                  {/each}
                {/if}
                <span class="time truncate" title={row.timeTitle}>
                  {row.thinkingMs === null ? '—' : formatElapsed(row.thinkingMs)}
                </span>
              </button>
              {#if !readOnly || row.note}
                <button type="button" class={['note', { noted: row.note !== '' }]}
                  aria-label="{readOnly ? '查看' : '修改'}第 {row.step} 步的备注" title={row.note || (readOnly ? '无备注' : '添加备注')}
                  onclick={(event) => openEditor(event, row)}>
                  <Icon name={row.note ? 'note' : 'edit'} size={14}/>
                </button>
              {/if}

              {#if editing?.branch === game.branchName && editing.step === row.step && editing.move === row.move}
                <form class="note-editor"
                  onsubmit={(event) => { event.preventDefault(); saveEditor(); }}>
                  <textarea class="note-input" readonly={readOnly}
                    bind:this={noteInput} bind:value={noteDraft} maxlength={MAX_NOTE_LENGTH}
                    aria-label={`第 ${row.step} 步的备注`} placeholder={readOnly ? '无备注' : shared ? '房间成员均可见' : '写备注'} onkeydown={onEditorKeydown}></textarea>
                  <div class="note-actions">
                    {#if readOnly}<SettingAccess locked label="只读 · 房主可改"/>{/if}
                    <button type="button" onclick={() => closeEditor()}>{readOnly ? '关闭' : '取消'}</button>
                    {#if !readOnly}<button type="submit" disabled={game.room.locked} class="primary">保存</button>{/if}
                  </div>
                </form>
              {/if}
            </li>
          {/each}
        </ol>
      {/if}
    </div>

    {#if hover && hover.branch === game.branchName && !editing && (!readOnly || hover.text)}
      <div class="note-tip" role="tooltip"
        style="top: {hover.top}px; left: {hover.left}px; transform: {hover.above ? 'translateY(-100%)' : 'none'};">
        <p class={['note-tip-text', { muted: hover.text === '' }]}>{hover.text || '无备注'}</p>
        <div class="note-tip-hints">
          <span>点击跳转</span>
          <span>右键{readOnly ? '查看' : '修改'}备注</span>
        </div>
      </div>
    {/if}

    <div class="progress">
      <button type="button" class="step" disabled={cursor === 0}
        aria-label="上一步" onclick={() => go(cursor - 1)}>
        <Icon name="chevronLeft"/>
      </button>
      <div class="track-wrap">
        <div class="track" aria-hidden="true">
          {#each track.segments as seg (seg.kind)}
            <span class="seg {seg.kind}" style:width={seg.share * 100 + '%'}></span>
          {/each}
        </div>
        <input type="range" min="0" max={Math.max(1, total)} step="1" value={cursor} disabled={total === 0}
          aria-label="跳转步数" aria-valuetext="第 {cursor} 步，共 {total} 步"
          oninput={(event) => go(Number(event.currentTarget.value))} />
      </div>
      <button type="button" class="step" disabled={cursor === total}
        aria-label="下一步" onclick={() => go(cursor + 1)}>
        <Icon name="chevronRight"/>
      </button>
      <button class="step" disabled={!game.reviewing} aria-label="回到最新一步" title="回到最新一步" onclick={() => game.goLive()}>
        <Icon name="latest" size={16}/>
      </button>
      <div class="stepper num">
        <input class="num" type="number" min="0" max={total} step="1" disabled={total === 0}
          value={cursor} aria-label="跳转步数" oninput={onInput} onblur={onBlur} />
        <span aria-hidden="true">/ {total}</span>
        <span class="sr-only" role="status" aria-live="polite">
          第 {cursor} 步，共 {total} 步{game.speculating ? '，推演分支' : ''}。
        </span>
      </div>
    </div>

    <footer>
      <button type="button" disabled={!game.canUndo} title={game.undoTitle} onclick={() => game.undo()}>
        <Icon name="undo" size={15}/>{game.undoLabel}
      </button>
      {#if game.otherBranch && (game.liveTrial || game.speculating || !game.room.mayPropose)}
        <button onclick={() => game.goLive()}><Icon name="latest" size={15}/>{game.liveTrial ? '回到推演' : '回到实战'}</button>
      {:else}
        <button type="button" class={{ active: game.speculating }} aria-pressed={game.speculating} disabled={!game.canSpeculate}
          title={game.speculateTitle} onclick={() => game.toggleSpeculation()}>
          <Icon name="trial" size={16}/>{game.speculateLabel}
        </button>
      {/if}
      <button type="button" class="record" disabled={!game.hasMatch}
        title="导出当前分支的棋谱" onclick={() => game.exportLog()}>
        <Icon name="download" size={16}/>
        导出棋谱
      </button>
    </footer>
  {/if}
</section>

<style>
  .log {
    position: relative; min-width: 0; min-height: 0; display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto auto;
    font-size: 13px;
  }
  .log.guide { grid-template-rows: auto minmax(0, 1fr); container-type: inline-size; }
  header, footer, .stepper, .move, .metric, .note-actions, .note-tip-hints {
    display: flex; align-items: center; gap: 7px;
  }
  header, footer, .progress { padding-inline: var(--panel-x); }
  header { height: 54px; gap: 5px; }
  h2 { white-space: nowrap; margin-right: 5px; }
  button { display: flex; align-items: center; justify-content: center; gap: 6px; color: var(--fg-2); }
  header button, .step, .note, .record { padding: 0; height: 32px; border: 0; background: transparent; }
  header button:hover:not(:disabled), .step:hover:not(:disabled), .record:hover:not(:disabled) {
    background: var(--accent-soft); color: var(--accent-strong);
  }
  .switch, .record, .guide-link { margin-left: auto; }
  .chart, .switch, .record { padding-inline: 8px; margin-right: -6px; }
  .chart { flex: none; }
  .help { flex: none; width: 30px; color: var(--fg-2); }
  .help[aria-expanded=true] { color: var(--accent-strong); background: var(--accent-soft); }
  .review-menu {
    position: absolute; z-index: 6; inset: 45px 12px auto; max-height: calc(100% - 52px);
    background: var(--surface); border-radius: var(--r-md); border: 1px solid var(--line); padding: 14px;
    box-shadow: var(--shadow-2);
  }
  .switch { color: var(--accent-strong); }

  .entries {
    --pad: var(--panel-x);
    --label-height: 32px;
    --note: 30px;
    --fields: max(9%, 25px) minmax(0, 1fr) repeat(2, max(17%, 47px)) max(16%, 40px);
    position: relative; container-type: inline-size; contain: strict; scroll-padding-top: var(--label-height);
    overflow-anchor: none;
  }
  .entries.noRates { --fields: 12% minmax(0, 1fr) 22%; }
  .empty {
    display: flex; align-items: center; justify-content: center; flex-direction: column;
    gap: 8px; height: 100%; min-height: 42px; color: var(--fg-3); border-top: 1px solid var(--line);
  }
  .empty svg { min-height: 0; }
  .labels, .row {
    display: grid; align-items: center; grid-template-columns: var(--fields);
    min-width: 0; width: 100%; gap: 0; text-align: left;
    padding: 0 calc(var(--pad) + var(--note)) 0 var(--pad);
  }
  .labels {
    position: sticky; top: 0; z-index: 1; background: var(--surface-2); box-shadow: 0 -1px var(--surface-2);
    height: var(--label-height); font-size: 12px; color: var(--fg-2);
  }
  .metric { justify-content: end; gap: 3px; }
  .time, .rate { text-align: right; }
  .rate[aria-busy=true]:not(.dim) { text-decoration: underline dotted; text-underline-offset: 3px; }
  .stone { display: flex; width: 16px; height: 16px; flex: none; }
  .stone :global(.mark.hollow > *) { stroke-width: 1.25; }
  .list { margin: 0; padding: 0; list-style: none; }
  li { position: relative; }
  .row {
    height: 38px; border: 0; border-radius: 0; background: transparent;
    font-weight: 450; color: var(--fg-2); outline-offset: -2px;
  }
  li:has(.note:hover) .row, .row:hover:not(:disabled) { background: var(--surface-2); }
  .n, .time, .dim { color: var(--fg-3); }
  .move { gap: 5px; color: var(--fg); font-size: var(--fs-md); }
  .time { font-size: 12px; }
  li.ahead .row { opacity: .63; }
  .current .row, .current .row:hover:not(:disabled) {
    box-shadow: inset 3px 0 var(--accent); background: var(--accent-soft); font-weight: 600;
  }
  .current .n, .current .move { color: var(--accent-strong); }
  .hollow.current .row { background: var(--status-spec-soft); box-shadow: inset 3px 0 var(--status-spec); }
  .hollow.current .n, .hollow.current .move { color: var(--status-spec); }
  .note {
    position: absolute; top: 50%; transform: translateY(-50%); right: calc(var(--pad) - 6px);
    width: 26px; height: 28px; color: var(--fg-3);
  }
  .note.noted, .note:hover { color: var(--accent-strong); }
  .note:hover:not(:disabled) { background: var(--surface); }
  @media (hover: hover) {
    li:not(:hover, :focus-within) .note:not(.noted) { opacity: 0; }
  }
  .note-editor { display: grid; gap: 8px; padding: 6px var(--pad) 14px; animation: appear var(--dur) var(--ease); }
  li:has(.note-editor) .note { display: none; }
  textarea {
    min-height: 76px; resize: vertical; font: inherit; padding: 8px; color: var(--fg);
    border: 1px solid var(--line-strong); background: var(--surface); border-radius: var(--r-sm);
  }
  textarea:read-only { background: var(--surface-2); border-color: transparent; }
  textarea:read-only + .note-actions { justify-content: space-between; }
  .note-actions { justify-content: end; }
  .note-actions button { padding: 6px 12px; }
  .note-tip {
    animation: appear var(--dur) var(--ease);
    position: fixed; z-index: 10; width: min(320px, 100vw - 16px); pointer-events: none;
    padding: 11px 14px; border-radius: var(--r-md); border: 1px solid var(--line);
    background: var(--surface); box-shadow: var(--shadow-2);
  }
  .note-tip-text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 102px; overflow: hidden; }
  .note-tip-hints { margin-top: 7px; color: var(--fg-3); font-size: 12px; gap: 16px; }
  .progress {
    display: grid; align-items: center; grid-template-columns: 30px minmax(0,1fr) 30px 26px auto;
    gap: 4px; padding-block: 9px; border-top: 1px solid var(--line);
  }
  .stepper { margin-left: 6px; color: var(--fg-3); white-space: nowrap; }
  .stepper > span[aria-hidden] { min-width: 4.2ch; }
  .stepper input {
    width: 42px; height: 30px; padding: 0; appearance: textfield;
    text-align: center; color: var(--fg); font-weight: 600; border-color: var(--line);
  }
  .stepper input::-webkit-outer-spin-button, .stepper input::-webkit-inner-spin-button { appearance: none; margin: 0; }
  .track-wrap { position: relative; display: grid; align-items: center; min-width: 0; }
  .track {
    position: absolute; inset-inline: 6px; height: 4px; display: flex; border-radius: 2px;
    background: var(--track-bg); overflow: hidden; pointer-events: none;
  }
  .real-shown { background: var(--track-real); }
  .real-hidden { background: var(--track-real-future); }
  .spec-shown { background: var(--track-spec); }
  .spec-hidden { background: var(--track-spec-future); }
  .trial .track-wrap { --track-dot: var(--track-dot-spec); }
  .track-wrap input {
    position: relative; width: 100%; min-width: 0; height: 30px; margin: 0;
    appearance: none; background: transparent; cursor: pointer;
  }
  .track-wrap input:disabled { visibility: hidden; }
  .track-wrap input::-webkit-slider-thumb {
    appearance: none; width: 14px; height: 14px; border-radius: 50%;
    background: var(--track-dot); border: 2px solid var(--surface); box-shadow: 0 0 0 1px var(--line-strong);
  }
  .track-wrap input::-moz-range-thumb {
    width: 10px; height: 10px; border-radius: 50%;
    background: var(--track-dot); border: 2px solid var(--surface); box-shadow: 0 0 0 1px var(--line-strong);
  }
  footer { padding-bottom: var(--panel-y); gap: 8px; }
  footer button { white-space: nowrap; padding: 0 10px; height: var(--control-h); }
  footer button:first-child { min-width: calc(5em + 43px); }
  footer .active, footer .active:hover:not(:disabled) {
    background: var(--status-spec-soft); color: var(--status-spec); border-color: transparent; font-weight: 600;
  }
  @media (max-width: 1100px), (max-height: 760px) {
    header { height: 46px; }
    footer { padding-bottom: 12px; }
    .progress { padding-block: 6px; }
    .row { height: 35px; }
  }
  @container (max-width: 375px) {
    .labels, .row { --pad: 12px; }
    .entries :is(.labels, .row) { --note: 25px; }
    .note { right: 4px; }
    .row { font-size: 12px; }
    .move, .metric { gap: 2px; font-size: 12px; }
    .stone { width: 14px; height: 14px; }
  }
  @media (max-width: 380px), (min-width: 741px) and (max-width: 846px) {
    .log { font-size: 12px; }
    header { gap: 2px; }
    header h2 { margin-right: 3px; gap: 5px; }
    .help { width: 27px; }
    .chart { padding-inline: 5px; gap: 4px; }
    footer { gap: 5px; }
    footer button { padding: 0 7px; gap: 4px; }
    footer button:first-child { min-width: calc(5em + 35px); }
  }
  @media (max-width: 340px) {
    footer button { padding-inline: 4px; }
    footer button:first-child { min-width: calc(5em + 29px); }
    footer .record { padding-inline: 3px; margin-right: -3px; }
  }
  @media (min-width: 741px) and (min-height: 561px) and (max-height: 650px) {
    header { height: 39px; }
    footer { padding-bottom: 8px; }
    footer button, .row { height: 31px; }
    .entries { --label-height: 26px; }
    textarea { min-height: 54px; }
    .progress { padding-block: 3px; }
  }
</style>
