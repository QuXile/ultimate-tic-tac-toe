<script lang="ts">
  import { ratings } from '../ai/ratings.svelte';
  import EmptyMoves from './EmptyMoves.svelte';
  import MoveMarks from './MoveMarks.svelte';
  import MoveNote from './MoveNote.svelte';
  import { hasBothMarks, hasMark } from './marks';
  import { gradeText } from './ratingText';
  import { visibleRows } from './visibleRows';
  import SideDetail from '../SideDetail.svelte';
  import { verticalFit, watchPlacement } from '../placement';
  import OpeningGuide from '../rules/OpeningGuide.svelte';
  import Icon from '../Icon.svelte';
  import BranchPicker from './BranchPicker.svelte';
  import { onDestroy, tick, untrack } from 'svelte';
  import { formatElapsed, formatPercent1 } from '@uttt/core';
  import { compactVerdict, ratePct, rateUnderline } from '../decide/rate';
  import StepNavigator from './StepNavigator.svelte';
  import { game } from '../game.svelte';
  import { progress } from '../decide';
  import Mark from '../Mark.svelte';
  import PanelError from '../PanelError.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { locator } from './locator.svelte';
  import ReviewMark from './ReviewMark.svelte';

  let { guide = $bindable() }: { guide: boolean } = $props();
  const rows = $derived(game.rows);
  const track = $derived(game.track);
  const segments = $derived(game.dragStep === null ? track.segments : progress(game.projection, game.dragStep).segments);
  const cursor = $derived(track.cursor);
  const total = $derived(track.max);

  const readOnly = $derived(game.room.guest);
  const showRates = $derived(ratings.showRates);
  const split = $derived(prefs.rating['splitDraw'] !== false);
  const columns = $derived(split ? [0] as const : [0, 'draw', 1] as const);
  const includeRatings = $derived(!ratings.hidden);
  const marked = $derived(includeRatings && ratings.entries.some(e => e && hasMark(e)));
  // 只为本分支实际存在的双标留宽。窄屏同时显示三列胜率时先保证坐标和数字可读。
  let viewWidth = $state(0);
  const pairWidth = $derived(viewWidth < 280 && showRates && !split ? 0 :
    viewWidth < 310 ? 30 : viewWidth <= 375 ? 34 : 40);
  const paired = $derived(pairWidth > 0 && marked && prefs.rating['bothMarks'] === true &&
    ratings.entries.some(e => e && hasBothMarks(e, prefs.rating)));
  const locating = $derived(locator.active);
  const hits = $derived(locating ? new Set(locator.matches) : undefined);
  const count = $derived(locator.hits.length);
  const canJump = $derived(count > 1 || count === 1 && !locator.index);
  let log: HTMLElement;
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
    readonly target: HTMLElement;
  }

  let viewHeight = $state(0);
  let listHeight = $state(0);
  let headerHeight = $state(0);
  let rowHeight = $state(0);
  let measuredRows = $state(0);
  let scrollTop = $state(0);
  let focusedStep = $state(0);
  let viewport = $state<HTMLDivElement | null>(null);
  let list = $state<HTMLOListElement | null>(null);
  let hover = $state<HoverNote | null>(null);
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  let pointed: { target: HTMLElement; row: NoteRow } | undefined;
  let notes = $state<MoveNote>();
  const editing = $derived(params.detail?.name === 'moveNote');
  const visible = $derived(visibleRows(rows, cursor, focusedStep, scrollTop, viewHeight, listHeight));
  const skipped = $derived(rows.length - (visible.at(-1)?.step ?? 0));

  function onScroll(event: Event & { currentTarget: HTMLDivElement }) {
    // 滚入视口的第一行也可能还在鼠标下。滚动停止半秒后再预览它。
    const over = pointed;
    hideHover();
    scrollTop = event.currentTarget.scrollTop;
    if (over) deferHover(over.target, over.row);
  }

  function hideHover(): void {
    if (hoverTimer !== undefined) {
      clearTimeout(hoverTimer);
      hoverTimer = undefined;
    }
    pointed = undefined;
    hover = null;
    game.hoverStep(null);
  }

  function startHover(event: PointerEvent, row: NoteRow): void {
    hideHover();
    if (editing || event.pointerType === 'touch' || game.dragStep !== null) return;

    deferHover(event.currentTarget as HTMLElement, row);
  }

  function deferHover(target: HTMLElement, row: NoteRow) {
    pointed = { target, row };
    hoverTimer = setTimeout(() => {
      hoverTimer = undefined;
      if (!target.isConnected || !target.matches(':hover') || editing) {
        pointed = undefined;
        return;
      }
      const latest = rows[row.step - 1];
      if (!latest || latest.move !== row.move) return;
      if (prefs.options.hoverBoardPreview) game.hoverStep(latest.step);
      if (params.detail || !latest.note || document.querySelector('[data-top-panel]')) return;
      hover = { branch: game.branchName, step: latest.step, text: latest.note, target };
    }, HOVER_DELAY_MS);
  }

  function positionNote(tip: HTMLElement) {
    const target = hover!.target;
    const bar = document.querySelector<HTMLElement>('.topbar')!;
    return watchPlacement(tip, target, () => {
      if (!target.isConnected || !target.matches(':hover')) return hideHover();
      const rect = target.getBoundingClientRect();
      const screen = window.visualViewport;
      const top = Math.max(bar.getBoundingClientRect().bottom, screen?.offsetTop ?? 0) + 8;
      const bottom = (screen ? screen.offsetTop + screen.height : window.innerHeight) - 8;
      const left = (screen?.offsetLeft ?? 0) + 8;
      const right = (screen ? screen.offsetLeft + screen.width : window.innerWidth) - 8;
      tip.style.maxWidth = Math.max(0, right - left) + 'px';
      const height = tip.scrollHeight + tip.offsetHeight - tip.clientHeight;
      const { flip, space } = verticalFit(rect, { top, bottom }, height, 6);
      tip.style.maxHeight = space + 'px';
      tip.style.top = (flip ? rect.top - 6 - tip.offsetHeight : rect.bottom + 6) + 'px';
      tip.style.left = Math.max(left, Math.min(rect.left, right - tip.offsetWidth)) + 'px';
    }, bar);
  }

  function openEditor(event: MouseEvent | KeyboardEvent, row: NoteRow): void {
    if (readOnly && !row.note) return;
    event.preventDefault();
    hideHover();
    notes?.open(row.step, event.currentTarget as HTMLElement);
  }

  function onRowKeydown(event: KeyboardEvent, row: NoteRow): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      openEditor(event, row);
      return;
    }
    if (event.shiftKey && locating && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) return;
    const next = event.key === 'ArrowUp' ? row.step - 1
      : event.key === 'ArrowDown' ? cursor === 0 && row.step === 1 ? 1 : Math.min(total, row.step + 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? total
      : null;
    if (next === null) return;
    event.preventDefault();
    go(next);
    void tick().then(() => list?.querySelector<HTMLButtonElement>(
      'li[aria-posinset="' + Math.max(1, next) + '"] .row')?.focus({ preventScroll: true }));
  }

  onDestroy(() => {
    if (hoverTimer !== undefined) clearTimeout(hoverTimer);
    game.clearBoardPreview();
    locator.clear();
  });

  let lastBranch = '';
  let lastRoom = '';
  $effect.pre(() => {
    const branch = game.branchName;
    const room = game.room.view;
    const round = room ? room.code + '/' + room.round : '';
    if (branch === lastBranch && round === lastRoom) return;
    untrack(() => {
      if (round !== lastRoom) locator.clear();
      else locator.rebase();
      lastBranch = branch;
      lastRoom = round;
      hideHover();
    });
  });

  $effect(() => {
    if (params.panel !== 'none' && params.panel !== 'analysis' || params.detail?.name === 'chart' || editing) hideHover();
  });

  $effect(() => {
    if (!total || locator.key && !locating) locator.clear();
  });

  $effect(() => {
    if (locator.key) guide = false;
  });

  $effect(() => {
    if (!prefs.options.hoverBoardPreview) game.hoverStep(null);
  });

  $effect(() => {
    if (hover && rows[hover.step - 1]?.note !== hover.text) hideHover();
  });

  function measureList(height: number) {
    listHeight = height;
    if (!height || !total) return;
    measuredRows = total;
    rowHeight = height / total;
  }

  $effect.pre(() => {
    const step = cursor;
    const page = viewHeight - headerHeight;
    if (!viewport || !list || page <= 0 || !headerHeight || !rowHeight || measuredRows !== total) return;
    // 先确定虚拟列表的可见行。等棋盘和棋谱一起更新后再写滚动位置，避免一帧内布局两次。
    const top = Math.max(0, step - 1) * rowHeight;
    const current = untrack(() => scrollTop);
    const next = Math.min(top, Math.max(current, top + rowHeight - page));
    if (Math.abs(current - next) < .5) return;
    const target = viewport;
    scrollTop = next;
    void tick().then(() => {
      if (viewport === target && scrollTop === next) target.scrollTop = next;
    });
  });

  function onKeydown(event: KeyboardEvent) {
    if (locating && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey &&
        !event.isComposing && !event.defaultPrevented && (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
        event.target instanceof Element && log.contains(event.target) &&
        !event.target.closest('input, textarea, select, dialog, [role=menu], [contenteditable]')) {
      event.preventDefault();
      hideHover();
      const step = locator.jump(event.key === 'ArrowUp');
      if (step && event.target.closest('li')) void tick().then(() =>
        list?.querySelector<HTMLButtonElement>('li[aria-posinset="' + step + '"] .row')?.focus({ preventScroll: true }));
      return;
    }
    if (pointed && !event.isComposing && (event.key.startsWith('Arrow') ||
        ['Tab', 'Home', 'End', 'Enter', ' ', 'Escape', 'PageUp', 'PageDown'].includes(event.key))) hideHover();
  }

  function go(step: number): void {
    hideHover();
    game.setPosition(Math.min(total, Math.max(0, step)));
  }

  function exitLocator(restore = false) {
    locator.clear(restore);
    log.querySelector<HTMLButtonElement>('.locator')?.focus({ preventScroll: true });
  }
</script>

<svelte:window onresize={hideHover} onkeydown={onKeydown}/>

<section class={['log', { guide, searching: locating && !guide, trial: game.speculating }]} bind:this={log}>
  <div class="top">
    <header>
      <h2 class="block-title"><Icon name={guide ? 'rules' : 'history'} size={18}/>{guide ? '玩法速览' : '棋谱'}</h2>
      {#if !guide}<BranchPicker/>{/if}
      <button class={guide ? 'switch' : 'help guide-link'} title={guide ? '查看棋谱' : '查看玩法'}
        aria-label={guide ? '棋谱' : '玩法速览'} onclick={() => guide = !guide}>
        {#if guide}棋谱 <Icon name="arrow" size={15}/>{:else}<Icon name="help" size={16}/>{/if}
      </button>
      {#if !guide}
        <SideDetail name="chart" title="对局图表" icon="chart" width={746} placement="workspace" scroll={false}>
          {#snippet trigger(props)}
            <button class="tool" disabled={!game.hasMatch} title="对局图表" aria-label="图表" {...props}>
              <Icon name="chart" size={16}/><span>图表</span>
            </button>
          {/snippet}
          {#await import('../chart/ChartPanel.svelte') then { default: ChartPanel }}
            <ChartPanel/>
          {:catch error}
            <PanelError name="对局图表" {error}/>
          {/await}
        </SideDetail>
      {/if}
    </header>
  </div>

  {#if guide}
    <div class="guide-body scroll-y"><OpeningGuide /></div>
  {:else}
    <div class={['entries move-table scroll-y', { noRates: !showRates, marked, paired, wdl: showRates && !split }]}
      style:--pair-width="{pairWidth}px" bind:this={viewport} bind:clientWidth={viewWidth} bind:clientHeight={viewHeight} onscroll={onScroll}>
      {#if !total}
        <div class="empty">
          <EmptyMoves/>
        </div>
      {:else}
        <div class="labels" bind:clientHeight={headerHeight} aria-hidden="true">
          <span>步</span>
          <span>落子</span>
          <span class="grade-label" title={paired ? '左侧为 AI 评级，右侧为求解结果' : undefined}>{marked ? '标记' : ''}</span>
          {#if showRates}
            {#if split}
              <span class="metric" title="先手预计得分，和棋平分。W 胜方剩余步数，D 保和剩余步数，D×数字表示保和步数的种数。">
                <span class="stone"><Mark player={0}/></span>局面评价
              </span>
            {:else}
              <span class="metric"><span class="stone"><Mark player={0}/></span>胜率</span>
              <span class="metric">和率</span>
              <span class="metric"><span class="stone"><Mark player={1}/></span>胜率</span>
            {/if}
          {/if}
          <span class="time">用时</span>
        </div>
        <ol class="list" bind:this={list} bind:clientHeight={null, measureList} style:--tail={skipped}>
          {#each visible as row, index (row.step)}
            <li class={{ current: row.onCursor, hollow: row.hollow, ahead: row.ahead, hit: hits?.has(row.step) }}
              style:--skip={row.step - (visible[index - 1]?.step ?? 0) - 1}
              aria-posinset={row.step} aria-setsize={rows.length}
              onpointerenter={(event) => startHover(event, row)} onpointerleave={hideHover}
              onfocusin={() => focusedStep = row.step} onfocusout={() => focusedStep = 0}>
              <button type="button" class="row move-row num" aria-current={row.onCursor ? 'step' : undefined}
                onclick={() => go(row.step)}
                oncontextmenu={(event) => openEditor(event, row)}
                onkeydown={(event) => onRowKeydown(event, row)}>
                <span class={['n', { noted: !!row.note }]}>{row.step}{#if row.note}<span class="sr-only">，有备注</span>{/if}</span>
                <span class="move">
                  <span class="stone"><Mark player={row.player} hollow={row.hollow} /></span>
                  <span class="place">
                    <span class="coordinate">{row.text}</span>
                    <span class="short" title={row.text}>{row.short}</span>
                  </span>
                  {#if row.hollow}<span class="sr-only">推演</span>{/if}
                </span>
                <span aria-hidden="true"></span>
                {#if showRates}
                  {const rate = $derived(ratings.rates[row.step]!)}
                  {const ending = $derived(rate.ending)}
                  {#each columns as column (column)}
                    {const pct = $derived(column === 'draw' ? rate.ready ? rate.draws : null : ratePct(rate, column))}
                    {const proof = $derived(column === 'draw' ? undefined : rate.proofOnly?.[column])}
                    <span class={['rate', rateUnderline(rate), { dim: pct === null && !proof }]}
                      aria-busy={rate.source !== 'hidden' && ratings.waiting(row.step)} title={rate.title}>
                      {#if ending && (split || column === (ending.winner ?? 'draw'))}
                        <span class="sr-only">{rate.verdict}，剩余 {ending.label}</span>
                        {#if split && ending.winner !== null}<span class="stone"><Mark player={ending.winner}/></span>{/if}
                        <span aria-hidden="true">{ending.code}</span>
                      {:else}
                        <span class="sr-only">{column === 'draw' ? '和率' : (column ? '后手' : '先手') + (proof ? '已证' : split ? '预计得分' : '胜率')}
                          {rate.source === 'hidden' || rate.source === 'adjusted' ? rate.label : ''}</span>
                        {#if proof && column !== 'draw'}
                          <span class="sr-only">{proof}</span>
                          <span aria-hidden="true">{compactVerdict(rate, column)}</span>
                        {:else}{pct === null ? '—' : formatPercent1(pct / 100)}{/if}
                      {/if}
                    </span>
                  {/each}
                {/if}
                <span class="time truncate" title={row.timeTitle}>
                  {row.manual ? '人类' : row.thinkingMs === null ? '—' : formatElapsed(row.thinkingMs)}
                </span>
              </button>
              {#if !readOnly || row.note}
                {const action = $derived((readOnly ? '查看' : row.note ? '修改' : '添加') + '第 ' + row.step + ' 步的备注')}
                <button class="note-target" type="button" aria-haspopup="dialog" aria-label={action}
                  title={row.note ? undefined : action} tabindex={row.onCursor ? 0 : -1}
                  onclick={event => openEditor(event, row)} oncontextmenu={event => openEditor(event, row)}
                  onkeydown={event => onRowKeydown(event, row)}></button>
              {/if}
              {const grade = $derived(marked && ratings.entries[row.step - 1])}
              {#if grade && hasMark(grade)}
                {const label = $derived('第 ' + row.step + ' 步 · ' + gradeText(grade, prefs.rating))}
                <button class="badge" title={label} aria-label={label + '，查看着法对比'}
                  onclick={() => { hideHover(); ratings.inspect(row.step, true); }}>
                  <MoveMarks entry={grade} step={row.step} available={pairWidth}/>
                </button>
              {/if}
            </li>
          {/each}
        </ol>
      {/if}
    </div>

    {#if hover && hover.branch === game.branchName && !params.detail}
      <div class="note-tip" role="tooltip" {@attach positionNote}>
        <p class="note-tip-text">{hover.text}</p>
      </div>
    {/if}

    <MoveNote bind:this={notes}/>
    <div class="navigation">
      <SideDetail name="locator" title="着法定位" icon="search" width={432} placement="bottom">
        {#snippet trigger(props, _pinned, secondary)}
          {#if locating}
            <div class="lookup num" role="group" aria-label={'定位导航 · ' + locator.label}>
              <button class="filter" title={locator.label + '，查看匹配结果'} {...secondary}>
                {#if locating.section !== 'other'}
                  <span class="scope">{locator.candidates ? '全部着法' : '仅实着'}</span>
                  {#if locator.candidates}<span class="all" title="全部着法">全</span>{/if}
                {/if}
                {#if locator.side !== 'both'}<Mark player={locator.side} inline/>{/if}
                <span class="symbol"><ReviewMark kind={locating.key} size={16}/></span>
                <span class="truncate">{locating.title}</span>
                <Icon name="down" size={13}/>
              </button>
              <button class="prev" disabled={!canJump} title="上一处（Shift + ↑）" aria-label="上一处" onclick={() => locator.jump(true)}>
                <Icon name="down" size={16}/>
              </button>
              <span class="count" role="status">
                {#key locator.index}
                  <span>{locator.index ? locator.index + ' / ' + count + ' 处' : count ? '共 ' + count + ' 处' : '无匹配'}</span>
                {/key}
              </span>
              <button disabled={!canJump} title="下一处（Shift + ↓）" aria-label="下一处" onclick={() => locator.jump()}>
                <Icon name="down" size={16}/>
              </button>
              <button class="return" aria-label="返回定位前的位置" title={'返回第 ' + locator.origin + ' 步并退出定位'}
                disabled={locator.origin > total} onclick={() => exitLocator(true)}><Icon name="undo" size={15}/></button>
              <button title="退出定位，留在当前步" aria-label="退出定位" onclick={() => exitLocator()}><Icon name="close" size={16}/></button>
            </div>
          {/if}
          <div class="progress">
            <button class="step locator" disabled={!total} aria-label="定位着法" title="定位着法" {...props}>
              <Icon name="search" size={16}/>
            </button>
            <StepNavigator value={cursor} max={total} bind:drag={game.dragStep} onselect={go} previous="上一步" next="下一步"
              label="跳转步数" detail={game.speculating ? '推演分支' : ''} marks={locating ? locator.matches : undefined}>
              {#snippet track()}
                {#each segments as seg (seg.kind)}
                  <span class={seg.kind} style:width={seg.share * 100 + '%'}></span>
                {/each}
              {/snippet}
              {#snippet extra()}
                <button class="step latest" disabled={!game.reviewing} aria-label={game.liveLabel} title={game.liveLabel} onclick={() => game.goLive()}>
                  <Icon name="latest" size={16}/>
                </button>
              {/snippet}
            </StepNavigator>
            <button class="step" title="回看设置" aria-label="回看设置" onclick={() => params.showSettings('general', 'review')}>
              <Icon name="adjust" size={16}/>
            </button>
          </div>
        {/snippet}
        {#await import('./MoveLocator.svelte') then { default: MoveLocator }}
          <MoveLocator/>
        {:catch error}
          <PanelError name="着法定位" {error}/>
        {/await}
      </SideDetail>
    </div>

    <footer>
      <button type="button" disabled={!game.canUndo} title={game.undoTitle} onclick={() => game.undo()}>
        <Icon name="undo" size={15}/>{game.undoLabel}
      </button>
      {#if game.otherBranch && (game.liveTrial || game.speculating || !game.room.mayPropose)}
        <button title={game.liveLabel} aria-label={game.liveLabel} onclick={() => game.goLive()}><Icon name="latest" size={15}/>{game.liveTrial ? '回到推演' : '回到实战'}</button>
      {:else}
        <button type="button" class={{ active: game.speculating }} aria-pressed={game.speculating} disabled={!game.canSpeculate}
          title={game.speculateTitle} onclick={() => game.toggleSpeculation()}>
          <Icon name="trial" size={16}/>{game.speculateLabel}
        </button>
      {/if}
      <button type="button" class="record" disabled={!game.hasMatch}
        title="导出当前分支的棋谱" onclick={() => game.exportLog(ratings.rates, includeRatings ? ratings.entries.map(e => e && gradeText(e, prefs.rating)) : undefined)}>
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
    font-size: var(--fs-sm);
  }
  .log.guide { grid-template-rows: auto minmax(0, 1fr); container-type: inline-size; }
  :global(.analyzing) .log.searching { grid-template-rows: auto minmax(min-content, 1fr) auto auto; }
  :global(.analyzing) .searching .entries {
    min-height: calc(var(--label-height) + var(--log-rows, 2) * var(--row-height));
  }
  header, footer, .metric {
    display: flex; align-items: center; gap: 7px;
  }
  header, footer, .progress { padding-inline: var(--panel-x); }
  header { height: 54px; gap: 5px; }
  h2 { white-space: nowrap; margin-right: 5px; }
  .top { min-width: 0; container: log-head / inline-size; }
  .navigation { container: navigation / inline-size; border-top: 1px solid var(--line); }
  .lookup {
    --enter-from: 5px;
    display: flex; align-items: center; margin: 4px var(--panel-x) 0;
    border-radius: var(--r-sm); background: var(--accent-soft); color: var(--fg-2);
    font-size: var(--fs-xs); animation: menu-in var(--reveal) var(--settle);
  }
  .lookup button {
    flex: none; height: 32px; width: 30px; padding: 0; border: 0;
    background: transparent; color: inherit; outline-offset: -2px;
  }
  .lookup button:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 10%, transparent); }
  .lookup .filter { min-width: 0; flex: 1; justify-content: start; padding-inline: 8px 2px; font-weight: 400; }
  .filter .symbol { display: flex; }
  .filter .scope { border-right: 1px solid var(--line-strong); padding-right: 8px; margin-right: 2px; color: var(--fg-2); font-weight: 400; }
  .filter .scope, .filter .symbol, .filter :global(svg) { flex: none; }
  .lookup .prev :global(svg) { transform: rotate(180deg); }
  .all { display: none; flex: none; border-radius: 4px; background: var(--surface); padding: 0 2px; font-size: var(--fs-dense); }
  .lookup .return { position: relative; margin-left: 3px; }
  .return::before { content: ''; position: absolute; left: -2px; height: 14px; border-left: 1px solid var(--line-strong); }
  .count { flex: none; min-width: 4.8em; text-align: center; white-space: nowrap; color: var(--fg); }
  .count span { display: inline-block; animation: menu-in var(--reveal) var(--settle); }
  .entries { animation: appear var(--dur) var(--ease); }
  .locator :global(svg) { transition: transform var(--dur) var(--settle); }
  .locator:is(:hover, :focus-visible, [aria-expanded=true]) :global(svg) { transform: scale(1.12); }
  .searching .locator { background: var(--accent-soft); color: var(--accent-strong); }
  @container navigation (width < 400px) {
    .lookup button { width: 26px; }
    .lookup .filter { gap: 4px; padding-left: 5px; }
    .filter .scope { padding-right: 4px; margin: 0; }
  }
  @container navigation (width < 375px) {
    .filter .scope { display: none; }
    .all { display: inline; }
    .lookup button { width: 24px; }
    .count { min-width: 4.3em; }
  }
  @container navigation (width < 330px) {
    .filter > :global(svg:last-child) { display: none; }
    .lookup { margin-inline: 8px; }
    .lookup .filter { font-size: var(--fs-dense); gap: 3px; }
  }
  button { display: flex; align-items: center; justify-content: center; gap: 6px; color: var(--fg-2); }
  header button, .step, .record { padding: 0; height: 32px; border: 0; background: transparent; }
  header button:hover:not(:disabled), .step:hover:not(:disabled), .record:hover:not(:disabled) {
    background: var(--accent-soft); color: var(--accent-strong);
  }
  .switch, .record, .guide-link { margin-left: auto; }
  .tool, .switch, .record { padding-inline: 8px; }
  .tool, .switch, .record { margin-right: -6px; }
  .tool { flex: none; white-space: nowrap; }
  .help { flex: none; width: 30px; color: var(--fg-2); }
  .tool[aria-expanded=true], .step[aria-expanded=true] { color: var(--accent-strong); }
  .switch { color: var(--accent-strong); }
  .grade-label { white-space: nowrap; text-align: center; }
  .badge {
    position: relative; grid-area: 1 / 4; place-self: center; height: 28px; width: min(100%, 46px); padding: 0;
    border: 0; background: transparent; transition: transform var(--dur) var(--settle);
  }
  .badge:hover:not(:disabled) { transform: scale(1.12); background: transparent; }
  .paired .badge:hover:not(:disabled) { transform: scale(1.06); }

  .entries {
    --pad: var(--panel-x);
    --step: max(7%, 26px);
    --grade: 0px;
    --evaluation: max(27%, 76px);
    --time: max(15%, 50px);
    container-type: inline-size; contain: strict;
  }
  .entries.marked { --grade: 16%; }
  .wdl.marked { --grade: 32px; }
  .wdl.paired { --grade: calc(var(--pair-width) + 4px); }
  .wdl { --evaluation: repeat(3, max(13%, 46px)); --time: max(14%, 50px); }
  .noRates { --evaluation: 0px; --time: 25%; --step: 10%; }
  .noRates.marked { --grade: 28%; }
  .empty {
    display: flex; align-items: center; justify-content: center; flex-direction: column;
    gap: 6px; height: 100%; min-height: 42px; color: var(--fg-3); animation: appear var(--dur) var(--ease);
  }
  /* 步号与评级的独立按钮叠在行按钮上，不改变整行读数和虚拟列表的行高。 */
  .labels, li {
    display: grid; align-items: center;
    grid-template-columns: var(--pad) var(--step) minmax(0, 1fr) var(--grade) var(--evaluation) var(--time);
  }
  .row {
    display: grid; grid-area: 1 / 1 / 2 / -1; grid-template-columns: subgrid; align-items: center;
    min-width: 0; width: 100%; gap: 0; text-align: left; padding: 0;
  }
  :is(.labels, .row) > :first-child { grid-column: 2; }
  .metric, .rate { display: flex; align-items: center; justify-content: center; gap: 3px; white-space: nowrap; }
  .time { grid-column: -2; text-align: center; font-size: var(--fs-xs); padding-right: calc(var(--pad) / 2); }
  .list { display: flow-root; margin: 0; padding: 0 0 calc(var(--tail) * var(--row-height)); list-style: none; }
  li { position: relative; margin-top: calc(var(--skip) * var(--row-height)); }
  li.hit:not(.current) .n { color: var(--accent-strong); font-weight: 650; }
  li.hit:not(.current) .row {
    box-shadow: inset 3px 0 color-mix(in srgb, var(--accent) 45%, transparent);
    transition: box-shadow var(--quick);
  }
  .n, .time, .dim { color: var(--fg-3); }
  .n {
    display: grid; place-items: center; justify-self: start; margin-left: -4px;
    width: min(28px, 100% + 3px); height: 24px; border-radius: 4px; line-height: 1;
  }
  .note-target {
    grid-area: 1 / 2; position: relative; margin-left: -5px; height: var(--row-height);
    width: min(32px, 100% + 5px); padding: 0; border: 0; outline-offset: -2px;
  }
  .note-target, .note-target:hover:not(:disabled) { background: transparent; }
  .n.noted {
    --paper: color-mix(in srgb, var(--accent) 15%, var(--surface));
    background: linear-gradient(225deg, transparent 3.5px, var(--accent) 4px 7px, var(--paper) 7.5px);
    color: var(--accent-strong); font-weight: 600;
  }
  .current .n.noted, li:has(.note-target:is(:hover, :focus-visible)) .n.noted {
    --paper: color-mix(in srgb, var(--accent) 26%, var(--surface));
  }
  li:has(.note-target:is(:hover, :focus-visible)) .n:not(.noted) {
    color: var(--accent-strong); box-shadow: inset 0 0 0 1px var(--accent);
  }
  @container (max-width: 375px) {
    .n { font-size: var(--fs-dense); }
  }
  .move { min-width: 0; padding-inline-end: 7px; }
  .place { flex: 1; min-width: 0; container-type: inline-size; line-height: 1.15; text-wrap: balance; }
  .short { display: none; }
  @container (width < 4.3em) {
    .coordinate { display: none; }
    .short { display: inline; }
  }
  li.ahead .row { opacity: .63; }
  li.current .n { animation: icon-in var(--reveal) var(--settle); }
  .hollow.current .row { --move-tone: var(--status-spec); background: var(--status-spec-soft); box-shadow: inset 3px 0 var(--status-spec); }
  .hollow.current .n, .hollow.current .move { color: var(--status-spec); }
  .note-tip {
    animation: appear var(--dur) var(--ease);
    position: fixed; z-index: 10; width: 320px; overflow: hidden; pointer-events: none;
    padding: 11px 14px; border-radius: var(--r-md); border: 1px solid var(--line);
    background: var(--surface); box-shadow: var(--shadow-2);
  }
  .note-tip-text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 102px; overflow: hidden; }
  .progress { display: flex; align-items: center; gap: 4px; padding-block: 9px; }
  .searching .progress { padding-top: 4px; }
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
  }
  @container (375px < width <= 425px) {
    .wdl :is(.labels, li) { --pad: 12px; }
  }
  @container (max-width: 425px) {
    .wdl .rate { font-size: var(--fs-xs); }
  }
  @container (max-width: 375px) {
    .labels, li { --pad: 10px; --step: 25px; }
    .wdl.marked:not(.paired) :is(.labels, li) { --grade: 26px; }
    .wdl :is(.labels, li) { --evaluation: repeat(3, 44px); --time: 44px; }
    .metric { gap: 2px; }
    .move { padding-inline-end: 5px; }
  }
  @container (max-width: 345px) {
    .labels, li { --pad: 7px; --step: 23px; }
    .wdl :is(.labels, li) { --evaluation: repeat(3, 41px); --time: 41px; }
    .wdl :is(.rate, .time, .metric) { font-size: var(--fs-dense); }
  }
  @container (max-width: 325px) {
    .wdl :is(.labels, li) { --pad: 5px; --step: 21px; --evaluation: repeat(3, 38px); --time: 37px; }
    .wdl.paired :is(.labels, li) { --grade: var(--pair-width); }
    .wdl .move { font-size: var(--fs-dense); padding-inline-end: 3px; }
    .wdl .stone { width: 12px; height: 12px; }
  }
  @media (max-width: 380px), (min-width: 741px) and (max-width: 846px) {
    .log { font-size: var(--fs-xs); }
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
    footer button { height: 31px; }
    .progress { padding-block: 3px; }
  }
  /* 极矮的双栏窗口仍须看得到分析候选。 */
  @media (min-width: 741px) and (561px <= height < 600px), (min-width: 741px) and (650px < height < 675px) {
    .searching { --log-rows: 1; }
    .lookup { margin-top: 2px; }
    .lookup button { height: 28px; }
  }
</style>
