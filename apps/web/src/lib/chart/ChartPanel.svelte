<script lang="ts">
  import Mark from '../Mark.svelte';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { PAINT, STROKE, chartView, formatValue, strokeOf, type ChartBlock } from './view';
  import { prefs } from '../prefs.svelte';
  import {
    BOX, PAD, boxX, boxY, pointAt, polylineOf, seriesGeometry, stepAt, tipSide, xOf, xTicks, yTicks,
  } from './geometry';
  import { chartSvg, pngOf, readPalette } from './export';
  import { download, exportName } from '../download';
  import { ratings } from '../ai/ratings.svelte';
  import Icon from '../Icon.svelte';
  let width = $state<number>(), screenHeight = $state(900);
  const r = PAINT.dotR;
  const graphWidth = $derived(Math.min(BOX.w, Math.max(240, width ? width - 32 : BOX.w)));
  const plotWidth = $derived(graphWidth - PAD.left - PAD.right);
  let hover = $state<number | null>(null);
  let collapsed = $state<string[]>([]);
  let includeCollapsed = $state(false);
  let exporting = $state(false);
  function toggle(key: string): void {
    collapsed = collapsed.includes(key) ? collapsed.filter((one) => one !== key) : [...collapsed, key];
  }
  const view = $derived(chartView(game.projection, game.rule, ratings.rates, ratings.entries));
  const available = $derived(view.blocks.filter(b => b.series.length && (includeCollapsed || !collapsed.includes(b.key))));
  const height = $derived(Math.min(214, Math.max(120, Math.floor((screenHeight - 264) / Math.max(1, view.blocks.length)) - 40)));
  const plotHeight = $derived(height - PAD.top - PAD.bottom);
  const x = (n: number) => boxX(n, plotWidth);
  const y = (n: number) => boxY(n, plotHeight);
  const hovered = $derived(hover === null ? null : stepAt(hover, view.steps));
  const hoverX = $derived(x(xOf(hovered ?? 0, view.steps)));
  const cursor = $derived(x(xOf(view.cursor, view.steps)));
  function fraction(event: MouseEvent & { currentTarget: SVGSVGElement }) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) * graphWidth / rect.width;
    return Math.min(1, Math.max(0, (x - PAD.left) / plotWidth));
  }

  async function save(kind: 'long' | 'many' | ChartBlock) {
    if (exporting) return;
    const blocks = typeof kind === 'string' ? available : [kind];
    const parts = kind === 'long' ? [blocks] : blocks.map(block => [block]);
    const steps = view.steps;
    const names = parts.map(part => exportName('chart', game.saveStamp, game.branchName, kind === 'long' ? 'long' : part[0]!.key));
    exporting = true;
    try {
      const palette = readPalette(getComputedStyle(document.documentElement), prefs.colorBlind);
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
<svelte:window bind:innerHeight={screenHeight}/>
<div class="charts">
  <p class="note">{view.note}{game.shared && ratings.showRates ? ' 胜率由本机分析。' : ''}</p>
  <div class="body scroll-y" bind:clientWidth={width}>
    {#each view.blocks as block (block.key)}
      {const isOpen = $derived(!collapsed.includes(block.key))}
      <section>
        <div class="block-head">
          <button class="collapse minor" aria-expanded={isOpen}
            aria-label={(isOpen ? '收起' : '展开') + block.title} onclick={() => toggle(block.key)}>
            <Icon name="down" size={15}/><strong>{block.title}</strong>
          </button>
          {#each block.series.filter(s => s.showInLegend !== false) as line (line.key)}
            {#if line.player !== null}
              <span class="sample stone" aria-label={line.label}><Mark player={line.player}/></span>
            {:else}
              <span class="sample draw"></span><span>{line.label}</span>
            {/if}
          {/each}
          <span class="legend-note">{block.legendNote}</span>
          <button class="minor export" disabled={exporting || !block.series.length}
            aria-label={`导出「${block.title}」图`} title="导出此图" onclick={() => save(block)}>
            <Icon name="download" size={16}/>
          </button>
        </div>
        <div class={['fold', { expanded: isOpen }]} inert={!isOpen}>
          <div class="plot">
            {#if block.emptyText}
              <p>{block.emptyText}</p>
            {:else}
              <div class="plot-wrap">
                <svg viewBox="0 0 {graphWidth} {height}" role="img" aria-label="{block.title}图"
                  onpointermove={event => hover = fraction(event)}
                  ondblclick={event => game.setPosition(stepAt(fraction(event), view.steps))}
                  onpointerleave={() => hover = null}>
                  {#each yTicks(block.min, block.max, block.yFormat) as tick}
                    <line class="grid" x1={PAD.left} x2={PAD.left + plotWidth} y1={y(tick.at)} y2={y(tick.at)}/>
                    <text class="axis" x={PAD.left - 6} y={y(tick.at) + 4} font-size={PAINT.axisFont} text-anchor="end">{tick.text}</text>
                  {/each}
                  {#if block.right}
                    {#each yTicks(block.right.min, block.right.max, block.yFormat) as tick}
                      <text class="axis" x={PAD.left + plotWidth + 6} y={y(tick.at) + 4} font-size={PAINT.axisFont}>{tick.text}</text>
                    {/each}
                  {/if}
                  {#each xTicks(view.steps) as tick}
                    <line class="grid" stroke-dasharray={STROKE.grid}
                      x1={x(tick.at)} x2={x(tick.at)} y1={PAD.top} y2={y(0)}/>
                    <text class="axis" x={x(tick.at)} y={height - 9} font-size={PAINT.axisFont} text-anchor="middle">{tick.text}</text>
                  {/each}
                  <line class="cursor" x1={cursor} x2={cursor} y1={PAD.top} y2={y(0)}/>
                  {#if hovered !== null}
                    <line class="hover-line" x1={hoverX} x2={hoverX} y1={PAD.top} y2={y(0)}/>
                  {/if}
                  {#each block.series as line (line.key)}
                    {const geometry = $derived(seriesGeometry(line, block, prefs.colorBlind))}
                    {const stroke = $derived(strokeOf(line))}
                    <g class={['line', { 'mark-0': line.player === 0, 'mark-1': line.player === 1 }]}>
                      {#each geometry.runs as run}
                        {#if run.length > 1}
                          <polyline points={polylineOf(run, plotWidth, plotHeight)} stroke-dasharray={stroke.dash} stroke-width={stroke.width}/>
                        {/if}
                      {/each}
                      {#each geometry.dots as dot}
                        {#if block.key === 'loss'}
                          <line class="stem" x1={x(dot.x)} x2={x(dot.x)} y1={y(0)} y2={y(dot.y)}/>
                          {#if dot.upper !== undefined}
                            <line x1={x(dot.x)} x2={x(dot.x)} y1={y(dot.y)} y2={y(dot.upper)} stroke="currentColor" stroke-width="2" stroke-dasharray={STROKE.draw.dash}/>
                            <line x1={x(dot.x)-r} x2={x(dot.x)+r} y1={y(dot.upper)} y2={y(dot.upper)} stroke="currentColor" stroke-width="2"/>
                          {/if}
                        {/if}
                        {#if geometry.square}
                          <rect class={{ ring: dot.ring }} x={x(dot.x)-r} y={y(dot.y)-r} width={2*r} height={2*r}/>
                        {:else}
                          <circle class={{ ring: dot.ring }} cx={x(dot.x)} cy={y(dot.y)} {r}/>
                        {/if}
                      {/each}
                      {#if hovered !== null}
                        {const at = $derived(pointAt(line, block, hovered))}
                        {#if at}<circle class="hover-dot" cx={x(at[0])} cy={y(at[1])} r="4"/>{/if}
                      {/if}
                    </g>
                  {/each}
                  <rect class="hit" x={PAD.left} y={PAD.top} width={plotWidth} height={plotHeight} fill="transparent"/>
                </svg>
                {#if hovered !== null}
                  <div class={['tip num', { bottom: tipSide(block, hovered) === 'bottom' }]} style:--pointer="{100 * hoverX / graphWidth}%">
                    {const mover = $derived(view.movers[hovered])}
                    <span class="tip-item">{#if mover != null}<Mark player={mover} inline/>{/if}{hovered ? '第 ' + hovered + ' 步' : '开局'}</span>
                    {#if block.labels?.[hovered]}<span class="tip-label">{block.labels[hovered]}</span>{/if}
                    {#each block.series as line (line.key)}
                      {#if block.key !== 'loss' && line.values[hovered] != null}
                        <span class="tip-item">
                          {#if line.player === null}
                            <span class="tip-label">{line.label}</span>
                          {:else}
                            <span class="sample stone"><Mark player={line.player}/></span>
                          {/if}
                          {line.short ?? ''} {formatValue(line.values[hovered]!, block.yFormat)}
                        </span>
                      {/if}
                    {/each}
                  </div>
                {/if}
              </div>
              {#if block.partialText}<p>{block.partialText}</p>{/if}
            {/if}
          </div>
        </div>
      </section>
    {/each}
  </div>
  <footer>
    <label class="range"><input type="checkbox" bind:checked={includeCollapsed}/>包含收起的图</label>
    <button disabled={exporting || !available} title="浏览器可能会询问是否允许多次下载" onclick={() => save('many')}>导出多图</button>
    <button class="primary" disabled={exporting || !available} onclick={() => save('long')}>导出长图</button>
  </footer>
</div>

<style>
  .charts { min-height: 0; display: flex; flex-direction: column; font-size: var(--fs-sm); }
  p { color: var(--fg-3); font-size: var(--fs-xs); margin: 0; padding: 5px 0 10px; }
  .note { padding: 10px 16px 3px; }
  .body { padding-inline: 16px; min-height: 0; overflow-anchor: none; }
  section + section { border-top: 1px solid var(--line); }
  .block-head, .collapse { display: flex; align-items: center; gap: 7px; }
  .block-head { min-height: 38px; color: var(--fg-2); font-size: var(--fs-xs); }
  .block-head .minor { color: inherit; margin: 0; }
  .collapse { margin-left: -5px; font-size: var(--fs-md); }
  .collapse strong { color: var(--fg); }
  .collapse:hover strong { color: var(--accent-strong); }
  .collapse :global(svg) { transition: transform var(--dur) var(--settle); }
  .collapse[aria-expanded=false] :global(svg) { transform: rotate(-90deg); }
  .export { margin-left: auto !important; height: 28px; width: 28px; justify-content: center; }
  .legend-note { color: var(--fg-3); margin-left: 6px; }
  .sample { display: inline-flex; flex: none; }
  .stone { width: 14px; height: 14px; }
  .draw { width: 15px; border-top: 2px dashed var(--fg-3); }
  .fold { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows var(--dur) var(--settle), opacity var(--dur); }
  .fold.expanded { grid-template-rows: 1fr; opacity: 1; }
  .plot { min-height: 0; overflow: hidden; }
  .plot-wrap { position: relative; }
  .plot-wrap > svg { display: block; width: 100%; touch-action: pan-y; }
  .grid { stroke: var(--line); }
  .axis { fill: var(--fg-3); font-variant-numeric: tabular-nums; }
  .cursor { stroke: var(--track-real); stroke-width: 1.5; stroke-dasharray: 3 3; }
  .hover-line { stroke: var(--fg-3); stroke-dasharray: 5 4; }
  .hit { cursor: crosshair; }
  .line polyline { fill: none; stroke: currentColor; stroke-linejoin: round; stroke-linecap: round; }
  .line { fill: currentColor; color: var(--fg-3); }
  .line .stem { stroke: currentColor; stroke-width: 2; opacity: .55; }
  .line .ring { fill: var(--surface); stroke: currentColor; stroke-width: 1.8; }
  .hover-dot { stroke: var(--surface); stroke-width: 1.5; }
  .line.mark-0 { color: var(--mark-0); }
  .line.mark-1 { color: var(--mark-1); }
  .tip {
    position: absolute; top: 2px; left: var(--pointer); transform: translateX(calc(-1 * var(--pointer)));
    pointer-events: none; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px;
    width: max-content; max-width: 100%; padding: 4px 8px; border: 1px solid var(--line);
    border-radius: var(--r-sm); background: var(--surface-veil); font-size: var(--fs-xs);
  }
  .tip.bottom { top: auto; bottom: 2px; }
  .tip-item, .range, footer { display: flex; align-items: center; gap: 4px; }
  .tip .stone { width: 12px; height: 12px; }
  .tip-label, .range { color: var(--fg-2); }
  footer { padding: 10px 16px; border-top: 1px solid var(--line); gap: 8px; flex-wrap: wrap; }
  .range { margin-right: auto; font-size: var(--fs-sm); }
  @container (max-width: 510px) {
    .block-head { flex-wrap: wrap; padding-block: 4px; gap: 2px 6px; }
    .legend-note:not(:empty) { order: 2; flex: 0 0 100%; margin: 0; }
    .note, footer, .body { padding-inline: 10px; }
    .tip { font-size: 11px; }
    .range, footer button { font-size: 12px; }
    footer button { padding: 7px; }
  }
</style>
