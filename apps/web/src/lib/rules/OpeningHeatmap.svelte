<script lang="ts">
  import {
    ANY_OPENING, OPENING_PATTERNS, customOpening, fairnessRates, formatCount, formatPercent1, type Grid, type Settings,
  } from '@uttt/core';
  import { tick } from 'svelte';
  import { openingScore, percentages, precision } from '../decide/rate';
  import { balancedStarts, masksForStarts, openingCount, MIN_OPENING_SAMPLES, openingResult, type rankOpenings } from '../decide/opening';
  import { heatmap } from '../ai/fairness';
  import type { openingEvaluation } from '../ai/evaluationTarget.svelte';
  import SearchDetails from '../ai/SearchDetails.svelte';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { unfold } from '../motion';
  import OpeningToolbar from './OpeningToolbar.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import RateBar from '../RateBar.svelte';
  import { heatSquares } from './heatGrid';
  import HeatGrid from './HeatGrid.svelte';

  let { grid, masks, reading, settings, count, map, ranked, onchange, undo, retry }: {
    grid: Grid; masks: readonly number[] | null; reading: boolean; settings: Settings; count: number;
    map: ReturnType<typeof openingEvaluation>; ranked: ReturnType<typeof rankOpenings>;
    onchange: (values: Settings) => void; undo?: () => void; retry: () => void;
  } = $props();

  const tools = $derived(params.ruleTools);
  const { budget, blocked } = $derived(map);
  const direct = $derived(budget.neural?.mode === 'value');
  const duel = $derived(!!budget.movePlayouts || !!budget.neural);
  const paused = $derived(params.openingPaused.heatmap);
  const custom = $derived(String(settings['firstCells']).includes(':'));
  const axes = [['firstBoards', '宫'], ['firstCells', '格']] as const;
  const total = $derived(grid.cells * grid.boards);
  const full = $derived((1 << grid.cells) - 1);
  const squares = $derived(heatSquares(grid));
  const bands = $derived(blocked ? [] : Array.from(ranked.shades, ([shade, cells]) => ({
    shade, path: cells.map(i => squares.cells[i]!.box).join(''),
  })));
  const ready = $derived(!blocked && !$heatmap.error && $heatmap.covered === total);
  let hover = $state<number>();
  let draft = $state.raw<number[]>();
  let inspectOnly = $state(false);
  let more = $state(false);
  let zoomed = $state(false);
  let viewport: HTMLDivElement;
  let gap = $state(3);

  // 取样会改变排序，确认时只应用进入预览那一刻的选区。
  type Choice = { label: string; picks: number[] };
  let triggers: HTMLButtonElement[] = [];
  let cancelButton = $state<HTMLButtonElement>();
  let proposal = $state.raw<Choice & { source: typeof map; origin: number; cursor?: number }>();
  let quick = $state.raw<Choice>();
  const preview = $derived(ready && proposal?.source === map ? proposal : undefined);
  const showing = $derived(preview ?? (ready && !reading ? quick : undefined));
  const suggested = $derived(showing && masksForStarts(grid, showing.picks));
  const applied = $derived(suggested && masks?.every((value, i) => value === suggested[i]));
  const visible = $derived(suggested ?? draft ?? masks);
  const size = $derived(visible === masks ? count : openingCount(visible));
  const selected = $derived(preview ? preview.cursor : tools.cursor !== undefined && tools.cursor < total ? tools.cursor : undefined);
  const current = $derived(hover ?? (showing && !preview ? undefined : selected));
  const square = $derived(current === undefined ? undefined : squares.cells[current]);
  const point = $derived(blocked || current === undefined ? undefined : $heatmap.points[current]);
  const result = $derived(openingResult(point));
  let palace = $state<number>();
  const board = $derived(palace ?? (selected === undefined ? undefined : squares.cells[selected]?.board));
  const inspecting = $derived(reading || inspectOnly || !!preview);

  function inspect(index?: number, next?: number[]) {
    hover = index;
    draft = next;
  }

  function reveal(index?: number) {
    if (!zoomed || index === undefined) return;
    const { x, y } = squares.cells[index]!;
    void tick().then(() => {
      if (!viewport) return;
      const w = viewport.firstElementChild!.clientWidth / squares.width;
      const h = viewport.firstElementChild!.clientHeight / squares.height;
      if (x * w < viewport.scrollLeft || (x + 1) * w > viewport.scrollLeft + viewport.clientWidth)
        viewport.scrollLeft = (x + .5) * w - viewport.clientWidth / 2;
      if (y * h < viewport.scrollTop || (y + 1) * h > viewport.scrollTop + viewport.clientHeight)
        viewport.scrollTop = (y + .5) * h - viewport.clientHeight / 2;
    });
  }

  function select(index: number) {
    if (preview) proposal = { ...preview, cursor: index };
    else {
      tools.cursor = index;
      palace = undefined;
    }
    reveal(index);
  }

  function propose(choice: Choice, origin: number) {
    if (!ready || reading) return;
    quick = undefined;
    proposal = { source: map, ...choice, origin };
    void tick().then(() => cancelButton?.focus({ preventScroll: true }));
  }

  function finishPreview(accept: boolean) {
    if (!preview) return;
    const { origin } = preview;
    if (accept && suggested) apply(suggested);
    else proposal = undefined;
    void tick().then(() => (triggers[origin] ?? triggers[0])?.focus({ preventScroll: true }));
  }

  function escapePreview(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !preview || event.defaultPrevented || event.isComposing) return;
    if (!(event.target instanceof Node) || !cancelButton?.closest('dialog')?.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    finishPreview(false);
  }

  function change(values: Settings) {
    if (reading) return;
    proposal = undefined;
    quick = undefined;
    more = inspectOnly = false;
    palace = tools.cursor = undefined;
    onchange(values);
  }
  function apply(next: number[]) {
    change(next.every(value => value === full) ? ANY_OPENING : customOpening(grid, next));
  }
  function applyPalace(copy: boolean) {
    if (board === undefined || !masks) return;
    const mask = masks[board]!;
    apply(masks.map((v, i) => copy ? mask : i === board ? mask === full ? 0 : full : v));
  }
</script>

<svelte:document onkeydowncapture={escapePreview}/>

<div class="editor num">
  <OpeningToolbar scope="heatmap" enabled={!blocked} {retry}>
    <strong class={['range', { issue: !size, proposed: !!showing }]} aria-live="polite">
      {#if !masks}尺寸已变更
      {:else if showing}预览 {size} / {total} 格
      {:else if !size}请至少选择一格
      {:else}可选 {size} / {total} 格{/if}
    </strong>
    {#if reading}<span>只读</span>{/if}
  </OpeningToolbar>

  {#if !reading}
    <div class="templates">
      {#each axes as [key, unit]}
        <select aria-label={'首步可选' + unit} value={custom ? 'custom' : settings[key]} disabled={!!preview}
          onchange={event => change({ ...(custom ? ANY_OPENING : {}), [key]: event.currentTarget.value })}>
          {#if custom}<option value="custom" disabled>选择{unit}范围</option>{/if}
          {#each OPENING_PATTERNS as pattern}
            <option value={pattern.value}>{pattern.label}{unit}</option>
          {/each}
        </select>
      {/each}
      <label><input type="checkbox" bind:checked={tools.symmetry} disabled={inspecting}/>对称编辑</label>
    </div>
    {#if !masks}
      <div class="line tone-warning"><span>请重新选格或恢复棋盘尺寸。</span><button class="minor" onclick={() => apply(Array(grid.boards).fill(0))}>重新选格</button></div>
    {/if}
  {/if}

  {#if blocked}
    {#if game.room.ratesAllowed}<small>热力图 · {blocked}</small>{/if}
  {:else}
    {#if $heatmap.error}<p class="tone-error" role="alert">{$heatmap.error}</p>{/if}
    <div class="legend"><span>偏<Mark inline player={1}/></span><i></i><span>均衡</span><i></i><span>偏<Mark inline player={0}/></span></div>
  {/if}

  <div class={['viewport', { zoomed }]} bind:this={viewport}
    style:--aspect-ratio={squares.width / squares.height} style:--zoom-width={squares.width * 40 + 'px'}>
    <div>
      <HeatGrid {grid} {squares} {masks} {bands} {selected} {select} {inspect} {apply}
        symmetry={tools.symmetry} reading={inspecting} preview={suggested}/>
    </div>
  </div>

  <div class="line tools">
    {#if !blocked}
      <small>{$heatmap.waiting || `已评 ${$heatmap.covered} / ${total}${direct || !map.goal ? '' : ' · 达标 ' + $heatmap.settled}`}</small>
    {/if}
    {#if !reading && masks && !preview}
      <button class="minor" aria-pressed={inspectOnly} title="只查看格子，不改首步限制" onclick={() => inspectOnly = !inspectOnly}>
        <Icon name="eye" size={15}/>只看
      </button>
    {/if}
    <button class="minor" aria-label={zoomed ? '缩小热力图' : '放大热力图'} title={zoomed ? '缩小热力图' : '放大热力图'}
      onclick={() => { zoomed = !zoomed; reveal(selected); }}><Icon name={zoomed ? 'shrink' : 'expand'} size={15}/></button>
  </div>

  <div class={['info', { compact: !!blocked }]}>
    {#if square}
      <div class="line">
        <strong>第 {square.board + 1} 宫第 {square.cell + 1} 格</strong>
        <span>{!visible ? '待选格' : visible[square.board]! & 1 << square.cell ? '可选' : '受限'}</span>
        {#if result}<b><Mark inline player={0}/> 得分 {formatPercent1(openingScore(result))}</b>{/if}
      </div>
      {#if !blocked}
        <RateBar rate={result ? percentages(result) : null} empty={paused ? '已暂停' : $heatmap.error ? '暂无读数' : '等待评估'}/>
        {#if result}
          <small>
            {#if 'probabilities' in result}
              模型预测{direct ? '' : ' · 已对弈 ' + (point?.tally.playouts ?? 0) + ' 局'}
            {:else}
              {duel ? '对弈 ' + formatCount(result.playouts) + ' 局' : '模拟 ' + formatCount(result.playouts) + ' 次'}
              · {result.playouts < MIN_OPENING_SAMPLES ? '样本较少' : precision(result.playouts, fairnessRates(result).halfWidth!)}
            {/if}
          </small>
        {/if}
      {/if}
    {:else if showing}
      <div class="hint preview"><Icon name="eye"/>{!size ? '没有符合条件的格子' : preview ? '点按查看候选起点' : showing.label + ' · 预览 ' + size + ' 格'}</div>
      <small>当前可选 {count} 格{size ? ' · ' + (applied ? '与当前范围相同' : '尚未应用') : ''}</small>
    {:else if inspecting || !masks}
      <div class="hint"><Icon name="eye"/>{blocked ? '点按查看格子位置' : '点按查看单格评估'}</div>
    {:else}
      <div class="hint"><Icon name="edit"/><span>点按切换可选格<span class="pointer">，拖动可连续调整</span></span></div>
      {#if !blocked}<small><span class="pointer">悬停查看单格评估</span><span class="touch">开启「只看」查看单格评估</span></small>{/if}
    {/if}
  </div>

  {#if !reading && masks}
    {#if preview && suggested}
      <div class="line confirm">
        <strong>{preview.label} · {preview.picks.length} 格</strong>
        <button class="minor" bind:this={cancelButton} onclick={() => finishPreview(false)}>取消</button>
        <button class="accent" disabled={!preview.picks.length || applied} onclick={() => finishPreview(true)}>
          {applied ? '已应用' : '应用选区'}
        </button>
      </div>
      {#if preview.picks.length}
        <div class="picks scroll-y" role="group" aria-label="推荐起点">
          {#each preview.picks as i (i)}
            {const s = $derived(squares.cells[i]!)}
            <button aria-pressed={i === selected} onclick={() => select(i)}>{s.board + 1} 宫 {s.cell + 1} 格</button>
          {/each}
        </div>
      {/if}
    {:else}
      <div class="actions">
        {#if !blocked}
          {#each [{ label: '最接近均衡', picks: ranked.even }, { label: '先手最优', picks: ranked.best }] as choice, i}
            <button bind:this={triggers[i]} disabled={!ready}
              onpointermove={event => { if (ready && event.pointerType === 'mouse' && quick?.label !== choice.label) quick = choice; }}
              onpointerleave={() => quick = undefined} onclick={() => propose(quick?.label === choice.label ? quick : choice, i)}>
              <Icon name={i ? 'trophy' : 'balance'} size={15}/>{choice.label}
            </button>
          {/each}
        {/if}
        <button aria-expanded={more} onclick={() => more = !more}>更多<Icon name="down" size={14}/></button>
      </div>
      {#if more}
        <div class="more" transition:unfold>
          {#if !blocked}
            <div class="line">
              <label>先手得分 50% ± <input type="number" aria-label="均衡范围" min="0" max="50" step="0.5" bind:value={gap}/>%</label>
              <button bind:this={triggers[2]} disabled={!ready || !(gap >= 0 && gap <= 50)}
                onclick={() => propose({ label: `50% ± ${gap}%`, picks: balancedStarts($heatmap.points, gap) }, 2)}>筛选</button>
            </div>
          {/if}
          <div class="actions">
            <select aria-label="批量调整的宫" value={board ?? -1} onchange={event => palace = Number(event.currentTarget.value)}>
              <option value={-1} disabled>选择宫</option>
              {#each masks as _, i}<option value={i}>第 {i + 1} 宫</option>{/each}
            </select>
            <button disabled={board === undefined} onclick={() => applyPalace(false)}>
              {board !== undefined && masks[board] === full ? '清空本宫' : '全选本宫'}
            </button>
            <button disabled={board === undefined || masks.every(v => v === masks![board!])} onclick={() => applyPalace(true)}>复制到各宫</button>
          </div>
        </div>
      {/if}
      <div class="line footer">
        <button class="minor" disabled={settings['firstBoards'] === '*' && settings['firstCells'] === '*'} onclick={() => change(ANY_OPENING)}>全选</button>
        <button class="minor" disabled={!count} onclick={() => apply(Array(grid.boards).fill(0))}>清空</button>
        <button class="minor" onclick={() => apply(masks!.map(v => full ^ v))}>反选</button>
        <button class="minor" disabled={!undo} onclick={() => { palace = undefined; undo?.(); }}><Icon name="undo" size={14}/>撤回</button>
      </div>
    {/if}
  {/if}
  {#if !blocked && map.plan}<SearchDetails plan={map.plan}/>{/if}
</div>

<style>
  .editor, .info, .more { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-2); }
  .editor { font-size: var(--fs-sm); container-type: inline-size; }
  .range, .line, .actions, .legend, label, b, .legend span, .actions button, .hint {
    display: flex; align-items: center; gap: 6px;
  }
  .range:not(.issue)::before {
    content: ''; width: 12px; height: 12px; border: 1.5px dashed var(--accent-strong); border-radius: 2px;
  }
  .range.proposed::before { border-style: solid; border-color: var(--status-spec); }
  .editor .range.issue { color: var(--danger); }
  small, .line span { color: var(--fg-2); font-size: var(--fs-xs); }
  .templates { display: grid; grid-template-columns: 1fr 1fr auto; align-items: center; gap: var(--sp-2); }
  .editor select { min-height: 32px; width: 100%; min-width: 0; font-size: inherit; }
  label { cursor: pointer; white-space: nowrap; gap: 4px; }
  .legend { color: var(--fg-2); font-size: var(--fs-xs); gap: 7px; }
  .legend span { gap: 2px; }
  .legend i { height: 5px; background: linear-gradient(to right, var(--mark-1), var(--surface-2)); flex: 1; border-radius: 2px; }
  .legend i:last-of-type { background: linear-gradient(to right, var(--surface-2), var(--mark-0)); }
  .viewport { padding: 4px; }
  .viewport > div {
    width: min(100%, clamp(230px, 100dvh - 526px, 398px) * clamp(.5, var(--aspect-ratio), 1.7));
    margin: auto; --heat-aspect: clamp(.5, var(--aspect-ratio), 1.7);
  }
  .viewport.zoomed { max-height: 50dvh; overflow: auto; overscroll-behavior: contain; }
  .zoomed > div { width: max(135%, var(--zoom-width)); --heat-aspect: var(--aspect-ratio); }
  .tools { margin-block: -4px; min-height: 30px; justify-content: flex-end; }
  .tools small, .confirm strong, .more label { margin-right: auto; }
  .editor button { min-height: 30px; font-size: inherit; }
  .editor button[aria-pressed=true], button[aria-expanded=true] {
    color: var(--accent-strong); background: var(--accent-soft); border-color: var(--accent);
  }
  .info {
    align-content: center; min-height: 96px; padding: 8px 12px; background: var(--surface-2);
    border-radius: var(--r-md); gap: 5px;
  }
  .info.compact { min-height: 38px; }
  .hint { justify-content: center; text-align: center; font-weight: 550; color: var(--fg-2); }
  .hint + small { text-align: center; color: var(--fg-3); }
  .hint :global(svg), .actions button :global(svg) { color: var(--accent-strong); }
  .hint.preview, .hint.preview :global(svg), .confirm strong { color: var(--status-spec); }
  .touch { display: none; }
  @media (pointer: coarse) {
    .pointer { display: none; }
    .touch { display: inline; }
  }
  b { color: var(--fg); margin-left: auto; gap: 3px; }
  .actions button { flex: 1 1 auto; justify-content: center; padding-inline: 5px; min-height: var(--control-h); }
  .actions button:not(:only-child):last-child { flex-grow: .45; }
  @media (hover: hover) {
    .actions button:hover:enabled { color: var(--accent-strong); border-color: var(--accent); background: var(--accent-soft); }
  }
  .more { padding: 9px; background: var(--surface-2); border-radius: var(--r-md); }
  .more button { padding: 5px 7px; min-height: 32px; }
  .more select { width: auto; }
  input[type=number] { width: 62px; height: 32px; font-size: inherit; }
  .picks { display: flex; flex-wrap: wrap; gap: 4px; max-height: 74px; }
  .confirm, .picks { animation: appear var(--dur) var(--ease); }
  .picks button { padding: 4px 8px; font-size: var(--fs-xs); }
  .footer button:last-child { margin-left: auto; }
  @container (max-width: 355px) {
    .viewport:not(.zoomed) > div { width: min(100%, 340px * clamp(.5, var(--aspect-ratio), 1.7)); }
    .templates { gap: 4px; }
    .editor select, label, .editor button, .info { font-size: var(--fs-xs); }
    .editor select { padding-left: 4px; }
    .line, .actions, .actions button { gap: 3px; }
    .info { padding-inline: 7px; }
    .more { padding: 6px; }
  }
  @container (max-width: 315px) {
    .actions button:not(:last-child) :global(svg) { display: none; }
    .templates label { font-size: var(--fs-dense); gap: 0; }
    .more button { padding-inline: 3px; }
    .confirm button { padding-inline: 6px; }
    .more select, .templates select { padding-inline: 2px; }
  }
</style>
