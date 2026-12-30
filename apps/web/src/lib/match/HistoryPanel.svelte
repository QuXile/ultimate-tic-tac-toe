<script lang="ts">
  import AnalysisSignal from '../ai/AnalysisSignal.svelte';
  import { ratings } from '../ai/ratings.svelte';
  import RatingMark from './RatingMark.svelte';
  import { gradeText } from './ratingText';
  import SideDetail from '../SideDetail.svelte';
  import OpeningGuide from '../rules/OpeningGuide.svelte';
  import Icon from '../Icon.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import BranchPicker from './BranchPicker.svelte';
  import { onDestroy, tick } from 'svelte';
  import { MAX_NOTE_LENGTH, VIEW_SETTINGS, formatElapsed, formatPercent1 } from '@uttt/core';
  import { ratePct, rateUnderline } from '../decide';
  import StepNavigator from './StepNavigator.svelte';
  import { game } from '../game.svelte';
  import Mark from '../Mark.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';

  let { guide = $bindable() }: { guide: boolean } = $props();
  const rows = $derived(game.rows);
  const track = $derived(game.track);
  const cursor = $derived(track.cursor);
  const total = $derived(track.max);

  const shared = $derived(game.shared);
  const readOnly = $derived(game.room.guest);
  const showRates = $derived(ratings.showRates);
  const marked = $derived(!ratings.hidden && !!prefs.rating['history'] && !!(ratings.count || ratings.pending));
  let ratingPanel = $state<ReturnType<typeof SideDetail>>();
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
      if (!target.isConnected || editing !== null || params.detail) return;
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
    const trigger = editorTrigger;
    if (restoreFocus) void tick().then(() => trigger?.focus({ preventScroll: true }));
    editorTrigger = null;
  }

  async function saveEditor(): Promise<void> {
    const target = editing;
    if (readOnly || !target || target.branch !== game.branchName || rows[target.step - 1]?.move !== target.move) return;
    if (await game.setNote(target.step, noteDraft) && target === editing) closeEditor();
  }

  function onEditorKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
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
    if (params.panel !== 'none' || params.detail?.name === 'chart' || params.detail?.name === 'rating') hideHover();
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
</script>

<svelte:window onresize={hideHover}/>

<section class={['log', { guide, trial: game.speculating }]}>
  <header>
    <h2 class="block-title"><Icon name={guide ? 'rules' : 'history'} size={18}/>{guide ? '玩法速览' : '棋谱'}</h2>
    {#if !guide}<BranchPicker />{/if}
    <button class={guide ? 'switch' : 'help guide-link'} title={guide ? '查看棋谱' : '查看玩法'}
      aria-label={guide ? '棋谱' : '玩法速览'} onclick={() => guide = !guide}>
      {#if guide}棋谱 <Icon name="arrow" size={15}/>{:else}<Icon name="help" size={16}/>{/if}
    </button>
    {#if !guide}
      <SideDetail name="chart" title="对局图表" icon="chart" width={746} alignTop scroll={false}>
        {#snippet trigger(props)}
          <button class="tool" disabled={!game.hasMatch} title="对局图表" {...props}><Icon name="chart" size={16}/>图表</button>
        {/snippet}
        {#await import('../chart/ChartPanel.svelte') then { default: ChartPanel }}
          <ChartPanel/>
        {/await}
      </SideDetail>
      <SideDetail bind:this={ratingPanel} name="rating" title="着法分析" icon="rating" width={696} alignTop scroll={false}>
        {#snippet trigger(props)}
          <button class={['tool', 'rating-trigger', { ready: ratings.count }]}
            title={ratings.activity.text ? '着法分析 · ' + ratings.activity.text : '着法分析'}
            aria-label="着法分析" aria-busy={ratings.activity.state === 'busy'} {...props}>
            <Icon name="rating" size={16}/>分析<span class="signal"><AnalysisSignal state={ratings.activity.state}/></span>
          </button>
        {/snippet}
        {#await import('./RatingPanel.svelte') then { default: RatingPanel }}
          <RatingPanel/>
        {/await}
      </SideDetail>
    {/if}
  </header>

  {#if guide}
    <div class="guide-body scroll-y"><OpeningGuide /></div>
  {:else}
    <div class={['entries scroll-y', { noRates: !showRates, marked }]} bind:this={viewport} bind:clientHeight={viewHeight} onscroll={hideHover}>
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
          <span class="grade-label">{marked ? '评级' : ''}</span>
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
                  <span class={['coordinate', { long: row.text.length > 5 }]}>{row.text}</span>
                  <span class="short" title={row.text}>{row.short}</span>
                  {#if row.hollow}<span class="sr-only">推演</span>{/if}
                </span>
                <span aria-hidden="true"></span>
                {#if showRates}
                  {#each [0, 1] as const as player (player)}
                    {const rate = $derived(ratings.rates[row.step]!)}
                    {const pct = $derived(ratePct(rate, player))}
                    <span class={['rate', rateUnderline(rate), { dim: pct === null }]} aria-busy={ratings.waiting(row.step)}
                      title={rate.title}>
                      <span class="sr-only">{player ? '后手' : '先手'}胜率</span>
                      {pct === null ? '—' : formatPercent1(pct / 100)}
                    </span>
                  {/each}
                {/if}
                <span class="time truncate" title={row.timeTitle}>
                  {row.manual ? '人类' : row.thinkingMs === null ? '—' : formatElapsed(row.thinkingMs)}
                </span>
              </button>
              {const grade = $derived(marked && ratings.entries[row.step - 1])}
              {#if grade}
                {const label = $derived('第 ' + row.step + ' 步 · ' + gradeText(grade))}
                <button class="badge" title={label} aria-haspopup="dialog" aria-controls={ratingPanel?.id}
                  aria-expanded={params.detail?.name === 'rating' && ratings.selected === row.step} aria-label={label + '，查看评级'}
                  onpointerenter={event => {
                    hideHover();
                    ratingPanel?.preview(event, () => ratings.preview(row.step));
                  }}
                  onpointerleave={event => { ratings.endPreview(); ratingPanel?.leave(event); }}
                  onclick={event => { hideHover(); ratings.select(row.step); ratingPanel?.toggle(event); }}>
                  <RatingMark grade={grade.grade} exact={grade.exact} brilliant={grade.brilliant} tempo={grade.tempo}/>
                </button>
              {/if}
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
      <StepNavigator value={cursor} max={total} onselect={go} previous="上一步" next="下一步"
        label="跳转步数" detail={game.speculating ? '推演分支' : ''}>
        {#snippet track()}
          {#each game.track.segments as seg (seg.kind)}
            <span class={seg.kind} style:width={seg.share * 100 + '%'}></span>
          {/each}
        {/snippet}
        {#snippet extra()}
          <button class="step latest" disabled={!game.reviewing} aria-label="回到最新一步" title="回到最新一步" onclick={() => game.goLive()}>
            <Icon name="latest" size={16}/>
          </button>
        {/snippet}
      </StepNavigator>
      <SideDetail name="review" title="回看设置" icon="history">
        {#snippet trigger(props)}
          <button class="step" title="回看设置" aria-label="回看设置" {...props}><Icon name="adjust" size={16}/></button>
        {/snippet}
        {#await import('../settings/AppFields.svelte') then { default: AppFields }}
          <AppFields title="本机回看" defs={VIEW_SETTINGS} />
        {/await}
      </SideDetail>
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
        title="导出当前分支的棋谱" onclick={() => game.exportLog(ratings.rates, marked ? ratings.entries.map(e => e && gradeText(e)) : undefined)}>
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
  header, footer, .move, .metric, .note-actions, .note-tip-hints {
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
  .tool, .switch, .record { padding-inline: 8px; }
  .rating-trigger, .switch, .record { margin-right: -6px; }
  .tool { flex: none; }
  .help { flex: none; width: 30px; color: var(--fg-2); }
  .tool[aria-expanded=true], .step[aria-expanded=true] { color: var(--accent-strong); }
  .switch { color: var(--accent-strong); }
  .rating-trigger { position: relative; }
  .rating-trigger.ready { color: var(--accent); }
  .signal { position: absolute; top: 3px; right: 1px; pointer-events: none; }
  .grade-label { white-space: nowrap; text-align: center; }
  .badge {
    position: relative; grid-area: 1 / 4; place-self: center; height: 28px; width: 100%; padding: 0;
    border: 0; background: transparent; transition: transform var(--dur) var(--settle);
  }
  .badge:hover:not(:disabled) { transform: scale(1.12); background: transparent; }

  .entries {
    --pad: var(--panel-x);
    --label-height: 32px;
    --note: 30px;
    --grade: 0px;
    position: relative; container-type: inline-size; contain: strict; scroll-padding-top: var(--label-height);
    overflow-anchor: none;
  }
  .entries.marked { --grade: 29px; }
  .noRates :is(.labels, li, .row) { --fields: 10% minmax(0, 1fr) var(--grade) 18%; }
  .empty {
    display: flex; align-items: center; justify-content: center; flex-direction: column;
    gap: 8px; height: 100%; min-height: 42px; color: var(--fg-3); border-top: 1px solid var(--line);
  }
  .empty svg { min-height: 0; }
  .labels, .row, li {
    --fields: max(7%, 25px) minmax(0, 1fr) var(--grade) repeat(2, max(14%, 47px)) max(13%, 40px);
    display: grid; align-items: center; grid-template-columns: var(--pad) var(--fields) calc(var(--pad) + var(--note));
    min-width: 0; width: 100%; gap: 0; text-align: left; padding: 0;
  }
  :is(.labels, .row) > :first-child { grid-column: 2; }
  .labels {
    position: sticky; top: 0; z-index: 1; background: var(--surface-2); box-shadow: 0 -1px var(--surface-2);
    height: var(--label-height); font-size: 12px; color: var(--fg-2);
  }
  .metric { justify-content: end; gap: 3px; }
  .time, .rate { text-align: right; }
  .stone { display: flex; width: 16px; height: 16px; flex: none; }
  .stone :global(.mark.hollow > *) { stroke-width: 1.25; }
  .list { margin: 0; padding: 0; list-style: none; }
  li { position: relative; }
  .row {
    grid-area: 1 / 1 / 2 / -1;
    height: 38px; border: 0; border-radius: 0; background: transparent;
    font-weight: 450; color: var(--fg-2); outline-offset: -2px;
  }
  li:has(.note:hover) .row, .row:hover:not(:disabled) { background: var(--surface-2); }
  .n, .time, .dim { color: var(--fg-3); }
  .short { display: none; }
  .coordinate, .short { line-height: 1.15; text-wrap: balance; }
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
  .note-editor { grid-column: 1 / -1; display: grid; gap: 8px; padding: 6px var(--pad) 14px; animation: appear var(--dur) var(--ease); }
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
  .progress { display: flex; align-items: center; gap: 4px; padding-block: 9px; border-top: 1px solid var(--line); }
  .step { width: 30px; }
  .latest { width: 26px; }
  .real-shown { background: var(--track-real); }
  .real-hidden { background: var(--track-real-future); }
  .spec-shown { background: var(--track-spec); }
  .spec-hidden { background: var(--track-spec-future); }
  .trial .progress { --track-dot: var(--track-dot-spec); }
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
    .labels, li { --pad: 12px; --note: 25px; }
    .marked :is(.labels, li) { --grade: 25px; }
    .note { right: 4px; }
    .row { font-size: 12px; }
    .move, .metric { gap: 2px; font-size: 12px; }
    .stone { width: 14px; height: 14px; }
    .long { display: none; }
    .long + .short { display: inline; }
  }
  @container (max-width: 325px) {
    .labels, li { --pad: 6px; --note: 24px; }
    .entries:not(.noRates) :is(.labels, .row, li) {
      --fields: 22px minmax(0, 1fr) var(--grade) repeat(2, 45px) 42px;
    }
    .coordinate { display: none; }
    .short { display: inline; }
    .note { right: 1px; }
    .time, .rate { font-size: 11px; }
  }
  @media (max-width: 380px), (min-width: 741px) and (max-width: 846px) {
    .log { font-size: 12px; }
    header { gap: 2px; }
    header h2 { margin-right: 3px; gap: 5px; }
    .help { width: 27px; }
    .tool { padding-inline: 4px; gap: 3px; }
    .progress { gap: 2px; }
    .step { width: 28px; }
    .latest { width: 25px; }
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
