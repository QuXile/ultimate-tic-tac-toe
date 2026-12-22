<script lang="ts">
  import Mark from './Mark.svelte';
  import { game } from './game.svelte';
  import { params } from './params.svelte';
  import {
    BOX,
    DOT_LIMIT,
    PAD,
    PAINT,
    PLOT,
    STROKE,
    boxX,
    boxY,
    chartView,
    formatValue,
    pointAt,
    polylineOf,
    seriesGeometry,
    stepAt,
    strokeOf,
    tipSide,
    xOf,
    xTicks,
    yTicks,
    type ChartBlock,
  } from './chart';
  import { chartSvg, exportName, pngOf, readPalette } from './chartExport';
  import { download } from './download';
  import { modal } from './dialog';
  import Banner from './Banner.svelte';
  import Icon from './Icon.svelte';
  let width = $state<number>();
  const graphWidth = $derived(Math.min(BOX.w, Math.max(240, width || BOX.w)));
  const plotWidth = $derived(graphWidth - PAD.left - PAD.right);
  let hover = $state<number | null>(null);
  let collapsed = $state<string[]>([]);
  let includeCollapsed = $state(false);
  let exporting = $state(false);
  function toggle(key: string): void {
    collapsed = collapsed.includes(key) ? collapsed.filter((one) => one !== key) : [...collapsed, key];
  }
  const view = $derived(chartView(game.projection, game.rule, game.winRateOff));
  function close() { hover = null; params.closeChart(); }
  function fraction(event: MouseEvent & { currentTarget: SVGSVGElement }) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) * graphWidth / rect.width;
    return Math.min(1, Math.max(0, (x - PAD.left) / plotWidth));
  }

  async function save(kind: 'long' | 'many' | ChartBlock) {
    if (exporting) return;
    const blocks = typeof kind === 'string'
      ? view.blocks.filter(block => includeCollapsed || !collapsed.includes(block.key)) : [kind];
    if (!blocks.length) {
      params.error('请展开要导出的图表，或勾选「包含收起的图」。');
      return;
    }
    const parts = kind === 'long' ? [blocks] : blocks.map(block => [block]);
    const steps = view.steps;
    const names = parts.map(part => exportName(game.saveStamp, game.branchName, kind === 'long' ? 'long' : part[0]!.key));
    exporting = true;
    try {
      const palette = readPalette(getComputedStyle(document.documentElement));
      for (const [i, part] of parts.entries()) {
        const png = await pngOf(chartSvg(part, { palette, steps }));
        if (i) await new Promise(resolve => setTimeout(resolve, 150));
        download(names[i]!, png);
      }
      const label = kind === 'long' ? '长图' : kind === 'many' ? ` ${names.length} 张图` : `「${kind.title}」图`;
      params.notice(`已导出${label}。`);
    } catch (error) {
      params.error('导出失败。', error instanceof Error ? error.message : String(error));
    } finally {
      exporting = false;
    }
  }
</script>
{#if params.chartOpen}
  {const withDots = $derived(view.steps + 1 <= DOT_LIMIT)}
  {const hovered = $derived(hover === null ? null : stepAt(hover, view.steps))}
  {const hoverX = $derived(hovered === null ? 0 : xOf(hovered, view.steps))}
  <dialog {@attach modal(close)} oncancel={close} aria-labelledby="chart-title">
    <Banner />
    <header>
      <div>
        <h2 id="chart-title">对局图表</h2>
        <p class="note muted">{view.note}{game.shared && !game.winRateOff ? ' 胜率由本机独立评估。' : ''}</p>
      </div>
      <button class="close" title="关闭" aria-label="关闭" onclick={close}><Icon name="close"/></button>
    </header>
    <div class="body scroll-y">
      {#each view.blocks as block (block.key)}
        {const isOpen = $derived(!collapsed.includes(block.key))}
        <section class="block">
          <div class="block-head">
            <h3 class="block-title">{block.title}</h3>
            <button
              type="button"
              class={['collapse', { closed: !isOpen }]}
              aria-expanded={isOpen ? 'true' : 'false'}
              title={isOpen ? `收起${block.title}` : `展开${block.title}`}
              onclick={() => toggle(block.key)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path
                  d="M6 14.5 L12 8.5 L18 14.5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.4"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
            <button
              type="button"
              class="export"
              disabled={exporting}
              aria-label={`导出「${block.title}」图`}
              title={`导出「${block.title}」图`}
              onclick={() => void save(block)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path
                  d="M12 4 L12 15 M7.5 10.5 L12 15 L16.5 10.5 M5 19.5 L19 19.5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </div>
          {#if isOpen && block.emptyText !== ''}
            <p class="empty muted">{block.emptyText}</p>
          {:else if isOpen}
            <ul class="legend">
              {#each block.series.filter((one) => one.showInLegend !== false) as series (series.key)}
                {const player = $derived(series.player)}
                <li class="legend-item">
                  {#if player === null}
                    <span class="sample draw" aria-hidden="true"></span>
                  {:else}
                    <span class="sample stone"><Mark {player} /></span>
                  {/if}
                  <span class={{ 'sr-only': player !== null }}>{series.label}</span>
                  {#if player !== null}<span aria-hidden="true">方</span>{/if}
                </li>
              {/each}
              {#if block.legendNote !== ''}
                <li class="legend-note muted">{block.legendNote}</li>
              {/if}
            </ul>
            <div class="plot-wrap" bind:clientWidth={width}>
              <svg
                class="plot"
                style="--chart-axis-font: {PAINT.axisFont}px; --chart-grid-width: {PAINT.gridWidth};"
                viewBox="0 0 {graphWidth} {BOX.h}"
                preserveAspectRatio="xMidYMid meet"
                role="img"
                aria-label="{block.title}曲线。"
                onmousemove={event => hover = fraction(event)}
                ondblclick={event => game.setPosition(stepAt(fraction(event), view.steps))}
                onmouseleave={() => (hover = null)}
              >
                {#each yTicks(block.min, block.max, block.yFormat) as tick, index (index)}
                  <line
                    class="grid"
                    x1={PAD.left}
                    x2={PAD.left + plotWidth}
                    y1={boxY(tick.at)}
                    y2={boxY(tick.at)}
                  />
                  {#if tick.text !== ''}
                    <text class="axis" x={PAD.left - 8} y={boxY(tick.at) + 4} text-anchor="end">{tick.text}</text>
                  {/if}
                {/each}
                {#if block.right !== undefined}
                  {#each yTicks(block.right.min, block.right.max, block.yFormat) as tick, index (index)}
                    {#if tick.text !== ''}
                      <text class="axis" x={PAD.left + plotWidth + 8} y={boxY(tick.at) + 4} text-anchor="start">
                        {tick.text}
                      </text>
                    {/if}
                  {/each}
                {/if}
                {#each xTicks(view.steps) as tick, index (index)}
                  <line
                    class="grid"
                    stroke-dasharray={STROKE.grid}
                    x1={boxX(tick.at, plotWidth)}
                    x2={boxX(tick.at, plotWidth)}
                    y1={PAD.top}
                    y2={PAD.top + PLOT.h}
                  />
                  <text class="axis" x={boxX(tick.at, plotWidth)} y={BOX.h - 9} text-anchor="middle">{tick.text}</text>
                {/each}
                <line
                  class="cursor"
                  x1={boxX(xOf(view.cursor, view.steps), plotWidth)}
                  x2={boxX(xOf(view.cursor, view.steps), plotWidth)}
                  y1={PAD.top}
                  y2={PAD.top + PLOT.h}
                />
                {#if hovered !== null}
                  <line
                    class="hover-line"
                    x1={boxX(hoverX, plotWidth)}
                    x2={boxX(hoverX, plotWidth)}
                    y1={PAD.top}
                    y2={PAD.top + PLOT.h}
                  />
                {/if}
                {#each block.series as series (series.key)}
                  {const geometry = $derived(seriesGeometry(series, block))}
                  {const stroke = $derived(strokeOf(series))}
                  <g
                    class={['line', { 'mark-0': series.player === 0, 'mark-1': series.player === 1, draw: series.player === null }]}
                  >
                    {#each geometry.runs as run, index (index)}
                      {#if run.length > 1}
                        <polyline
                          points={polylineOf(run, plotWidth)}
                          stroke-dasharray={stroke.dash}
                          stroke-width={stroke.width}
                        />
                      {/if}
                    {/each}
                    {#each (withDots ? geometry.dots : geometry.isolated) as [x, y], index (index)}
                      <circle cx={boxX(x, plotWidth)} cy={boxY(y)} r={PAINT.dotR} />
                    {/each}
                    {#if hovered !== null}
                      {const at = $derived(pointAt(series, block, hovered))}
                      {#if at !== null}
                        <circle class="hover-dot" cx={boxX(at[0], plotWidth)} cy={boxY(at[1])} r="3.8" />
                      {/if}
                    {/if}
                  </g>
                {/each}
                <rect
                  class="hit"
                  x={PAD.left}
                  y={PAD.top}
                  width={plotWidth}
                  height={PLOT.h}
                  fill="transparent"
                />
              </svg>
              {#if hovered !== null}
                {const mover = $derived(view.movers[hovered]!)}
                <div
                  class={['tip', { bottom: tipSide(block, hovered) === 'bottom' }]}
                  style:--pointer="{100 * boxX(hoverX, plotWidth) / graphWidth}%"
                >
                  <span class="tip-step num">第 {hovered} 步</span>
                  {#if mover !== null}
                    <span class="tip-side">
                      <span class="tip-mover" aria-hidden="true"><Mark player={mover} /></span>
                      方
                    </span>
                  {/if}
                  {#each block.series as series (series.key)}
                    <span class="tip-item">
                      {#if series.player === null}
                        <span class="tip-label">{series.label}</span>
                      {:else}
                        <span class="sample stone"><Mark player={series.player} /></span>
                      {/if}
                      {#if series.short !== undefined && series.short !== ''}
                        <span class="tip-label">{series.short}</span>
                      {/if}
                      <span class="num">{formatValue(series.values[hovered] ?? null, block.yFormat)}</span>
                    </span>
                  {/each}
                </div>
              {/if}
            </div>
            {#if block.partialText !== ''}
              <p class="partial muted">{block.partialText}</p>
            {/if}
          {/if}
        </section>
      {/each}
    </div>
    <footer class="actions">
      <label class="range" title="收起的图表也一起导出">
        <input type="checkbox" bind:checked={includeCollapsed} />
        包含收起的图
      </label>
      <button
        type="button"
        class="primary"
        disabled={exporting}
        title="将所选图表合成一张长图"
        onclick={() => void save('long')}
      >
        导出长图
      </button>
      <button
        type="button"
        disabled={exporting}
        title="每张图表单独导出，浏览器可能会询问是否允许下载多个文件"
        onclick={() => void save('many')}
      >
        导出多图
      </button>
    </footer>
  </dialog>
{/if}
<style>
  dialog {
    width: 845px;
    max-height: min(91dvh, 930px);
    overflow: hidden;
    padding: 0;
  }
  dialog[open] {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--sp-4) var(--sp-5);
    border-bottom: 1px solid var(--line);
  }
  .close { display: grid; place-items: center; padding: 8px; border: 0; background: var(--surface-2); }
  .note,
  .empty,
  .partial {
    margin: 0;
    font-size: var(--fs-sm);
  }
  .body {
    display: grid;
    gap: var(--sp-4);
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--sp-4) var(--sp-5);
    background: var(--surface-2);
  }
  .block {
    background: var(--surface);
    padding: 14px;
    border-radius: var(--r-md);
    border: 1px solid var(--line);
    min-width: 0;
    display: grid;
    gap: var(--sp-2);
  }
  .block-head {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }
  .export {
    margin-left: auto;
  }
  .collapse,
  .export {
    flex: none;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    background: var(--surface-veil);
    color: var(--fg-2);
    cursor: pointer;
  }
  .collapse svg,
  .export svg {
    width: 13px;
    height: 13px;
  }
  .collapse:disabled,
  .export:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .collapse.closed svg {
    transform: rotate(180deg);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-3);
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--fs-sm);
    color: var(--fg-2);
  }
  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
  }
  .legend-note {
    font-size: var(--fs-sm);
  }
  .sample {
    flex: none;
    display: grid;
    place-items: center;
  }
  .sample.stone {
    width: 14px;
    height: 14px;
  }
  .sample.draw {
    width: 16px;
    border-top: 2px dashed var(--fg-3);
  }
  .plot-wrap {
    position: relative;
  }
  .plot {
    display: block;
    width: 100%;
    height: auto;
  }
  .grid {
    stroke: var(--line);
    stroke-width: var(--chart-grid-width);
  }
  .axis {
    fill: var(--fg-3);
    font-size: var(--chart-axis-font);
    font-variant-numeric: tabular-nums;
  }
  .cursor {
    stroke: var(--track-real);
    stroke-width: 1.5;
    stroke-dasharray: 3 3;
  }
  .hover-line {
    stroke: var(--fg-3);
    stroke-width: 1;
    stroke-dasharray: 5 4;
  }
  .hit {
    cursor: crosshair;
  }
  .line polyline {
    fill: none;
    stroke: currentColor;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .line circle {
    fill: currentColor;
  }
  .hover-dot {
    fill: currentColor;
    stroke: var(--surface);
    stroke-width: 1.5;
  }
  .line.mark-0 {
    color: var(--mark-0);
  }
  .line.mark-1 {
    color: var(--mark-1);
  }
  .line.draw {
    color: var(--fg-3);
  }
  .tip {
    position: absolute;
    top: 2px;
    left: var(--pointer);
    transform: translateX(calc(-1 * var(--pointer)));
    z-index: 2;
    pointer-events: none;
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    width: max-content;
    max-width: 100%;
    padding: 2px 6px;
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    background: var(--surface-veil);
    font-size: var(--fs-sm);
    line-height: 1.35;
    white-space: nowrap;
  }
  .tip.bottom {
    top: auto;
    bottom: 2px;
  }
  .tip-step {
    color: var(--fg-2);
  }
  .tip-side {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    color: var(--fg-2);
  }
  .tip-mover {
    flex: none;
    display: grid;
    place-items: center;
    width: 14px;
    height: 14px;
    min-width: 0;
    min-height: 0;
    padding: 2px;
    border-radius: 2px;
    background: var(--surface-2);
  }
  .tip-item {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--fg);
  }
  .tip .stone {
    width: 11px;
    height: 11px;
  }
  .tip-label {
    color: var(--fg-2);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    padding: 12px var(--sp-5);
    border-top: 1px solid var(--line);
    align-items: center;
    gap: var(--sp-2);
  }
  .range {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    margin-right: auto;
    font-size: var(--fs-sm);
    color: var(--fg-2);
    cursor: pointer;
  }
  .range input {
    margin: 0;
  }
  @media (max-width: 570px) {
    dialog { max-width: calc(100vw - 12px); max-height: 96dvh; }
    header, .actions, .body { padding: 12px; }
    .note, .legend, .legend-note, .range, .actions button { font-size: 12px; }
    .actions button { padding: 8px; }
    .body { gap: 12px; }
    .block { padding: 10px 6px; gap: 5px; }
    .tip { font-size: 11px; gap: 4px; padding: 3px; white-space: normal; flex-wrap: wrap; }
  }
</style>
