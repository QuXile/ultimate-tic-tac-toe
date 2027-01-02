<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { candidateRows, type CandidateOrder } from './reviewList';
  import { ratings } from '../ai/ratings.svelte';
  import { pickLabel, ratePct, sharesPick } from '../decide/rate';
  import { prefs } from '../prefs.svelte';
  import MoveMarks from './MoveMarks.svelte';
  import { analysis as view } from './analysisView.svelte';
  import { hasBothMarks } from './marks';
  import { aiReading, consequence, gradeText, points, resultReading, uniqueSave } from './ratingText';
  import { MAX_STATIC_ROWS, visibleRows } from './visibleRows';

  const entry = $derived(view.entry);
  const selected = $derived(view.selected);
  const showRates = $derived(ratings.showRates);
  const player = $derived(view.row?.player ?? 0);
  const single = $derived(view.ranked.length === 1);
  const paired = $derived(view.ranked.some(row => hasBothMarks(row, prefs.rating)));
  function percent(id: number) {
    const value = view.rateAt(id);
    return value ? ratePct(value, player) : null;
  }

  let order = $state<CandidateOrder>('advice');
  let scope = $state('all');
  let navigating = $state<number>();
  const boards = $derived([...new Set(view.ranked.map(r => Math.floor(r.actual.id / view.grid.cells)))].sort((a, b) => a - b));
  const shared = $derived(view.ranked.some(({ actual: c }) => c.representative !== undefined && c.id !== c.representative));
  const sort = $derived(order === 'rate' && !showRates ? 'advice' : order);
  const filter = $derived(scope === 'groups' && !shared ? 'all' : scope);
  const result = $derived(candidateRows(view.ranked, view.grid.cells, filter, sort, view.chosen, view.played, percent));
  const shown = $derived(result.list);
  const tabStop = $derived(navigating !== undefined && shown.some(r => r.actual.id === navigating) ? navigating :
    shown.some(r => r.actual.id === view.chosen) ? view.chosen : shown[0]?.actual.id);
  const rows = $derived(shown.map((rate, index) => ({ rate, step: index + 1 })));
  const windowed = $derived(rows.length > MAX_STATIC_ROWS);
  const rankOf = (id: number) => shown.findIndex(c => c.actual.id === id) + 1;
  let table = $state<HTMLDivElement>();
  let tableWidth = $state(0);
  const compact = $derived(tableWidth <= 350);
  const markSpace = $derived(tableWidth <= 335 ? 30 : tableWidth <= 380 ? 34 : 40);
  let tableHeight = $state(0), headerHeight = $state(0), scrollTop = $state(0);
  const height = $derived(Math.max(0, tableHeight - headerHeight));
  const pitch = $derived.by(() => {
    const min = filter === 'groups' ? 32 : shown.length <= 6 || height < 110 ? 26 : 30;
    const capacity = Math.max(2, Math.floor(height / min));
    return Math.min(38, Math.max(min, Math.floor(height / Math.min(capacity, shown.length || 1))));
  });
  const visible = $derived(windowed ? visibleRows(rows, rankOf(view.chosen), rankOf(tabStop ?? -1), scrollTop,
    height, rows.length * pitch) : rows);
  const skipped = $derived(rows.length - (visible.at(-1)?.step ?? 0));

  function reveal(index: number) {
    if (!table || index < 0) return;
    const top = index * pitch;
    if (top < table.scrollTop || top + pitch > table.scrollTop + height)
      table.scrollTop = Math.max(0, top - pitch * Math.floor(height / (pitch * 2)));
    scrollTop = table.scrollTop;
  }

  function toggleOrder(column: CandidateOrder) {
    order = order === column ? 'advice' : column;
    // 主动排序时从第一名开始看，保留已经固定的对照。
    void tick().then(() => reveal(0));
  }

  async function moveFocus(event: KeyboardEvent, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
    const reset = view.resetComparison(event);
    if (reset && !rankOf(view.played)) {
      scope = 'all';
      await tick();
    }
    const next = reset ? rankOf(view.played) - 1
      : event.key === 'ArrowDown' ? Math.min(shown.length - 1, index + 1)
      : event.key === 'ArrowUp' ? Math.max(0, index - 1)
      : event.key === 'Home' ? 0 : event.key === 'End' ? shown.length - 1 : undefined;
    if (next === undefined || next < 0) return;
    event.preventDefault();
    const id = shown[next]!.actual.id;
    reveal(next);
    if (windowed || reset) await tick();
    const button = table?.querySelector<HTMLButtonElement>('[data-candidate="' + id + '"]');
    if (button === document.activeElement) view.navigate(id);
    else button?.focus({ preventScroll: true });
  }
  $effect.pre(() => {
    void view.location;
    scope = 'all';
    navigating = undefined;
  });
  $effect.pre(() => {
    // 筛选时允许暂时不列实着，从棋盘选中其他宫或返回实着时再恢复。
    const id = view.chosen;
    if (id >= 0 && !untrack(() => rankOf(id))) scope = 'all';
  });
  $effect(() => {
    // 候选在后台复查后可能重新排序，保留用户手动滚动的位置。
    const id = view.chosen;
    void view.step;
    void height;
    if (!height || !table) return;
    // 先让行高和占位生效，避免首帧按旧的滚动范围截断到倒数第二行。
    const index = untrack(() => rankOf(id) - 1);
    void tick().then(() => reveal(index));
  });
</script>

{#if entry && selected}
  <div class={['choices move-table list scroll-y', { odds: showRates }]}
    bind:this={table} bind:clientWidth={tableWidth} bind:clientHeight={tableHeight} onscroll={e => scrollTop = e.currentTarget.scrollTop}
    style:--pitch="{pitch}px" style:--tail={skipped} role="group" aria-label={single ? '实着评价' : '候选落点，用上下方向键预览，回车选中'}>
    <div class="labels line" bind:clientHeight={headerHeight}>
      {#if single}
        <span>实着</span>
        <span class="verdict">{paired ? '估计 / 求解' : '评价'}</span>
        <span>AI 估分</span>
        {#if showRates}<span>{player ? '后手' : '先手'}胜率</span>{/if}
      {:else}
        <select aria-label="筛选候选落点" value={filter}
          class={{ filtered: filter !== 'all' }} title="筛选候选。合并时只列出共用估算且证明相同的一着，切回全部可逐格查看。"
          onchange={e => { scope = e.currentTarget.value; void tick().then(() => reveal(0)); }}>
          <option value="all">全部 {view.ranked.length} 着</option>
          <option value="top">重点候选{filter === 'top' ? ' ' + shown.length : ''}</option>
          {#if shared}<option value="groups">合并同组{filter === 'groups' ? ' ' + shown.length : ''}</option>{/if}
          {#if boards.length > 1}
            {#each boards as board}<option value={String(board)}>第 {board + 1} 宫</option>{/each}
          {/if}
        </select>
        <button class={['minor verdict', { sorted: sort === 'proof' }]} aria-pressed={sort === 'proof'}
          title="按求解下界、上界排序，再点恢复建议顺序" onclick={() => toggleOrder('proof')}>{paired ? '估计 / 求解' : '评价'}{sort === 'proof' ? ' ↓' : ''}</button>
        <button class={['minor', { sorted: sort === 'estimate' }]} aria-pressed={sort === 'estimate'} onclick={() => toggleOrder('estimate')}
          title="胜率加一半和率。点线表示复核有波动。按估分排序，再点恢复建议顺序。">AI 估分{sort === 'estimate' ? '↓' : ''}</button>
        {#if showRates}
          <button class={['minor', { sorted: sort === 'rate' }]} aria-pressed={sort === 'rate'} onclick={() => toggleOrder('rate')}
            title="按落子方胜率排序，再点恢复建议顺序">{player ? '后手' : '先手'}胜率{sort === 'rate' ? '↓' : ''}</button>
        {/if}
      {/if}
    </div>
    <div class={['rows', { fits: rows.length * pitch <= height }]}>
      {#each visible as item, index (item.rate.actual.id)}
        {const rate = $derived(item.rate)}
        {const c = $derived(rate.actual)}
        {const played = $derived(c.id === view.played)}
        {const picked = $derived(view.ties === 1 && c.id === view.best)}
        {const tied = $derived(view.ties > 1 && sharesPick(rate, view.pick))}
        {const groupSize = $derived(result.count.get(c.id) ?? 1)}
        {const advice = $derived(picked && uniqueSave(rate, entry.analysis) ? consequence(rate, entry.analysis) :
          played && tied ? '并列' : played && picked && !rate.tempo && rate.grade !== 'forced' ? pickLabel(rate, prefs.rating) : '')}
        {const proof = $derived(resultReading(c, true, view.distances, compact ? 7 : 9))}
        {const text = $derived([advice, gradeText(rate, prefs.rating),
          proof.code.endsWith('?') && '步数尚未确定（含本手）'].filter(Boolean).join(' · '))}
        {const value = $derived(showRates && view.rateAt(c.id))}
        {const pct = $derived(value ? ratePct(value, player) : null)}
        <button class={['line option move-row', { active: c.id === view.focus, played, picked }]}
          title={view.label(c.id) + ' · ' + text + (value ? '\n' + value.title : '')} aria-pressed={view.chosen === c.id} tabindex={tabStop === c.id ? 0 : -1}
          data-candidate={c.id} style:--skip={item.step - (visible[index - 1]?.step ?? 0) - 1}
          onkeydown={e => moveFocus(e, item.step - 1)}
          onpointermove={e => { if (e.pointerType === 'mouse') view.hover(c.id); }}
          onpointerleave={() => view.hover()} onblur={() => { navigating = undefined; view.navigate(); }}
          onfocus={e => { if (e.currentTarget.matches(':focus-visible')) { navigating = c.id; view.navigate(c.id); } }}
          onclick={() => view.pin(c.id === view.chosen ? undefined : c.id)}>
          <span class="move">
            <span>{compact ? view.shortLabel(c.id) : view.label(c.id)}</span>
            {#if !single && (played || picked || tied || groupSize > 1)}
              <span class="badges">
                {#if played}<small class="actual">实着</small>
                {:else if tied}<small>并列</small>
                {:else if picked}<small>{rate.exact ? '最佳' : '建议'}</small>{/if}
                {#if groupSize > 1}<small>×{groupSize}</small>{/if}
              </span>
            {/if}
          </span>
          <span class={['verdict', { won: proof.result === 'win', lost: proof.result === 'loss', distance: !!proof.code }]} aria-hidden="true">
            <MoveMarks entry={rate} step={view.step} available={markSpace}/>
            <span>{proof.result ? proof.text : aiReading(rate, prefs.rating)}</span>
          </span>
          <span class={['score', { unstable: rate.ai?.unstable }]} aria-hidden="true">{points(c.estimate)}</span>
          {#if showRates}
            <span class={{ adjusted: value && value.source === 'adjusted' }}>{pct === null ? '—' : pct.toFixed(1) + '%'}</span>
          {/if}
          <span class="sr-only">{#if windowed}第 {item.step} 项，共 {rows.length} 项，{/if}{text}</span>
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .choices { min-height: 0; flex: 1; container-type: inline-size; }
  .line {
    --cols: minmax(92px, 1fr) minmax(128px, 1.25fr) minmax(57px, .62fr);
    --rate: minmax(62px, .73fr);
    display: grid; align-items: center; grid-template-columns: var(--cols);
    width: 100%; gap: 6px; padding: 0 var(--panel-x); text-align: right;
  }
  .odds .line { grid-template-columns: var(--cols) var(--rate); }
  .line > :first-child { text-align: left; justify-self: start; max-width: 100%; }
  .labels button { gap: 2px; padding: 0; font-size: inherit; color: var(--fg-2); justify-content: end; min-height: 25px; }
  .labels select { padding: 0; border: 0; background-color: transparent; height: 26px; min-width: 0; width: auto; font-size: inherit; color: var(--fg-2); }
  .line .verdict { display: flex; white-space: nowrap; justify-content: flex-start; gap: 6px; align-items: center; }
  .verdict.distance { font-weight: 650; font-size: var(--fs-md); font-variant-numeric: tabular-nums; }
  .won { color: var(--accent-strong); }
  .lost { color: var(--danger); }
  .score { color: var(--fg); }
  .unstable, .adjusted { text-decoration: underline dotted var(--warn); text-underline-offset: 3px; }
  .labels .sorted, .labels .filtered { color: var(--accent-strong); font-weight: 650; }
  .move small.actual { color: var(--warn); }
  .option.picked:not(.played) .move { color: var(--accent-strong); font-weight: 600; }
  .option.played[aria-pressed] { box-shadow: inset 3px 0 var(--cell-last-ring); }
  .option.played[aria-pressed=true] { background: var(--warn-soft); }
  .option.played[aria-pressed=true] .move { color: var(--fg); }
  .move { min-width: 0; white-space: nowrap; }
  .badges { display: grid; line-height: 1.13; }
  .rows { display: flow-root; padding-bottom: calc(var(--pitch) * var(--tail)); }
  .option { height: var(--pitch); margin-top: calc(var(--pitch) * var(--skip)); font-size: var(--fs-sm); }
  .fits .option { height: min(var(--pitch), var(--row-height)); }
  .option.active:not([aria-pressed=true]) { background: var(--surface-2); }
  .move small { font-size: var(--fs-xs); font-weight: 600; color: var(--accent-strong); white-space: nowrap; }
  @container (max-width: 405px) {
    .line {
      --cols: minmax(81px, 1fr) minmax(119px, 1.3fr) 50px;
      --rate: 58px; padding-inline: 9px; gap: 4px;
    }
    .line .verdict { gap: 4px; }
    .labels button { font-size: var(--fs-dense); }
    .option .move { font-size: var(--fs-xs); gap: 3px; }
    .option .verdict { font-size: var(--fs-xs); }
    .option .verdict.distance { font-size: var(--fs-sm); }
    .move small { font-size: var(--fs-dense); }
  }
  @container (max-width: 350px) {
    .line {
      --cols: minmax(74px, 1fr) minmax(112px, 1.4fr) 44px;
      --rate: 51px; padding-inline: 6px; gap: 3px;
    }
    .labels button { font-size: 10px; }
    .labels select { font-size: var(--fs-dense); }
    .option .move { font-size: var(--fs-dense); gap: 2px; }
    .move small { font-size: 10px; }
  }
  @container (max-width: 309px) {
    .line {
      --cols: minmax(62px, 1fr) minmax(100px, 1.45fr) 40px;
      --rate: 47px; padding-inline: 5px; gap: 2px;
    }
    .option, .option .verdict.distance { font-size: var(--fs-xs); }
    .labels select { font-size: 10px; }
  }
  @container (height < 335px) {
    .choices { --label-height: 26px; }
  }
</style>
