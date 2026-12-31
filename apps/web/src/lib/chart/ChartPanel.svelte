<script lang="ts">
  import Mark from '../Mark.svelte';
  import { MARK_O_R, MARK_STROKE, MARK_X } from '../markGeometry';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { PAINT, STROKE, chartReading, chartView, strokeOf, type ChartBlock } from './view';
  import { prefs } from '../prefs.svelte';
  import {
    BOX, PAD, boxX, boxY, endingLabels, pointAt, polylineOf, seriesGeometry, stepAt, tipSide, xOf, xTicks, yTicks,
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
  let selected = $state<number | null>(null);
  let collapsed = $state<string[]>([]);
  let includeCollapsed = $state(false);
  let exporting = $state(false);
  function toggle(key: string): void {
    clearReading();
    collapsed = collapsed.includes(key) ? collapsed.filter((one) => one !== key) : [...collapsed, key];
  }
  const view = $derived(chartView(game.projection, game.rule, ratings.rates, ratings.entries, prefs.rating));
  const expanded = $derived(view.blocks.filter(block => !collapsed.includes(block.key)));
  const available = $derived((includeCollapsed ? view.blocks : expanded).filter(b => b.series.length));
  const height = $derived(Math.min(214, Math.max(120, Math.floor((screenHeight - 264) / Math.max(1, expanded.length)) - 40)));
  const plotHeight = $derived(height - PAD.top - PAD.bottom);
  const x = (n: number) => boxX(n, plotWidth);
  const y = (n: number) => boxY(n, plotHeight);
  const hovered = $derived(hover !== null ? stepAt(hover, view.steps)
    : selected === null ? null : Math.min(selected, view.steps));
  const readingStep = $derived(hovered ?? view.cursor);
  const hoverX = $derived(x(xOf(hovered ?? 0, view.steps)));
  const cursor = $derived(x(xOf(view.cursor, view.steps)));
  function fraction(event: MouseEvent & { currentTarget: SVGSVGElement }) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) * graphWidth / rect.width;
    return Math.min(1, Math.max(0, (x - PAD.left) / plotWidth));
  }

  function clearReading() {
    hover = selected = null;
  }

  function navigate(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
    const step = readingStep;
    const next = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? Math.max(0, step - 1)
      : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? Math.min(view.steps, step + 1)
      : event.key === 'Home' ? 0 : event.key === 'End' ? view.steps : undefined;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) game.setPosition(step);
    } else if (next !== undefined) {
      event.preventDefault();
      hover = null;
      selected = next;
    }
  }

  async function save(kind: 'long' | 'many' | ChartBlock) {
    if (exporting) return;
    const blocks = typeof kind === 'string' ? available : [kind];
    if (!blocks.length) return;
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
          {#if block.split}<span>上</span><span class="sample stone"><Mark player={1}/></span><span>下</span>{/if}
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
              {const reading = $derived(chartReading(block, readingStep, view.movers[readingStep] ?? null))}
              <div class="plot-wrap" role="slider" tabindex="0" aria-label="{block.title}图，方向键查看，回车跳转"
                aria-valuemin={0} aria-valuemax={view.steps} aria-valuenow={readingStep} aria-valuetext={reading.speech}
                onfocus={e => { if (e.currentTarget.matches(':focus-visible')) selected = view.cursor; }}
                onblur={clearReading} onkeydown={navigate}>
                <svg viewBox="0 0 {graphWidth} {height}" role="img" aria-label="{block.title}图"
                  onpointermove={event => { if (event.pointerType !== 'touch') hover = fraction(event); }}
                  onpointerup={event => {
                    if (event.pointerType !== 'touch') return;
                    hover = null;
                    selected = stepAt(fraction(event), view.steps);
                  }}
                  ondblclick={event => game.setPosition(stepAt(fraction(event), view.steps))}
                  onpointerleave={event => { if (event.pointerType !== 'touch') hover = null; }}>
                  {#each yTicks(block.min, block.max, block.yFormat) as tick}
                    <line class={['grid', { midpoint: block.split && tick.at === .5 }]}
                      x1={PAD.left} x2={PAD.left + plotWidth} y1={y(tick.at)} y2={y(tick.at)}/>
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
                    <g class={['line', { 'mark-0': line.player === 0 && !block.split, 'mark-1': line.player === 1, split: block.split }]}>
                      {#each geometry.areas as area}
                        <polygon points={polylineOf(area.points, plotWidth, plotHeight)} fill={area.player ? 'var(--mark-1)' : 'var(--mark-0)'} opacity=".24"/>
                      {/each}
                      {#each geometry.runs as run}
                        {#if run.length > 1}
                          <polyline points={polylineOf(run, plotWidth, plotHeight)} stroke-dasharray={stroke.dash} stroke-width={stroke.width}/>
                        {/if}
                      {/each}
                      {#each geometry.dots as dot}
                        {#if block.key === 'loss' || block.key === 'aiLoss'}
                          <line class="stem" x1={x(dot.x)} x2={x(dot.x)} y1={y(0)} y2={y(dot.y)}/>
                          {#if dot.upper !== undefined}
                            <line x1={x(dot.x)} x2={x(dot.x)} y1={y(dot.y)} y2={y(dot.upper)} stroke="currentColor" stroke-width="2" stroke-dasharray={STROKE.draw.dash}/>
                            <line x1={x(dot.x)-r} x2={x(dot.x)+r} y1={y(dot.upper)} y2={y(dot.upper)} stroke="currentColor" stroke-width="2"/>
                          {/if}
                        {/if}
                        {#if dot.adjusted}
                          <rect class="ring" transform="translate({x(dot.x)} {y(dot.y)}) rotate(45)" x={-r} y={-r} width={2*r} height={2*r}/>
                        {:else if geometry.square}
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
                  {#each endingLabels(block, view.steps, plotWidth, plotHeight) as label}
                    {const color = $derived(label.player === null ? 'var(--fg-2)' : label.player ? 'var(--ink-1)' : 'var(--ink-0)')}
                    <g transform="translate({label.x} {label.y})" class="ending" fill={color}>
                      {#if label.player !== null}
                        <g transform="translate(0 -8) scale(.67)" fill="none" stroke={color} stroke-width={MARK_STROKE}>
                          {#if label.player === 0}<path d={MARK_X} stroke-linecap="round"/>
                          {:else}<circle cx="12" cy="12" r={MARK_O_R}/>{/if}
                        </g>
                      {/if}
                      <text x={label.textX} y="4">{label.text}</text>
                    </g>
                  {/each}
                  <rect class="hit" x={PAD.left} y={PAD.top} width={plotWidth} height={plotHeight} fill="transparent"/>
                </svg>
                {#if hovered !== null}
                  <div class={['tip num', { bottom: tipSide(block, hovered) === 'bottom' }]} style:--pointer="{100 * hoverX / graphWidth}%">
                    <span class="tip-item">{#if reading.mover !== null}<Mark player={reading.mover} inline/>{/if}{reading.title}</span>
                    {#if reading.label}<span class="tip-label">{reading.label}</span>{/if}
                    {#each reading.items as item (item.key)}
                      <span class="tip-item">
                        {#if item.player === null}
                          <span class="tip-label">{item.name}</span>
                        {:else}
                          <span class="sample stone"><Mark player={item.player}/></span>
                        {/if}
                        {item.text}
                      </span>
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
    <button disabled={exporting || !available.length} title="浏览器可能会询问是否允许多次下载" onclick={() => save('many')}>导出多图</button>
    <button class="primary" disabled={exporting || !available.length} onclick={() => save('long')}>导出长图</button>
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
  .collapse strong { color: var(--fg); transition: color var(--dur); }
  .collapse:hover strong { color: var(--accent-strong); }
  .collapse[aria-expanded=true] :global(svg) { transform: rotate(0deg); }
  .collapse[aria-expanded=false] :global(svg) { transform: rotate(-90deg); }
  .export { margin-left: auto !important; height: 28px; width: 28px; justify-content: center; }
  .legend-note { color: var(--fg-3); margin-left: 6px; }
  .sample { display: inline-flex; flex: none; }
  .stone { width: 14px; height: 14px; }
  .draw { width: 15px; border-top: 2px dashed var(--fg-3); }
  .fold {
    display: grid; grid-template-rows: 0fr; opacity: 0;
    transition: grid-template-rows var(--reveal) var(--settle), opacity var(--dur) var(--ease);
  }
  .fold.expanded { grid-template-rows: 1fr; opacity: 1; }
  .plot { min-height: 0; overflow: hidden; }
  .plot-wrap { position: relative; animation: appear var(--reveal) var(--ease); }
  .plot-wrap:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: var(--r-sm); }
  .plot-wrap > svg { display: block; width: 100%; touch-action: pan-y; }
  .grid { stroke: var(--line); }
  .midpoint { stroke: var(--fg-3); stroke-opacity: .75; stroke-width: 1.25; }
  .ending text { font-size: 11px; font-weight: 650; paint-order: stroke; stroke: var(--surface); stroke-width: 3px; }
  .axis { fill: var(--fg-3); font-variant-numeric: tabular-nums; }
  .cursor { stroke: var(--track-real); stroke-width: 1.5; stroke-dasharray: 3 3; }
  .hover-line { stroke: var(--fg-3); stroke-dasharray: 5 4; }
  .hit { cursor: crosshair; }
  .line polyline { fill: none; stroke: currentColor; stroke-linejoin: round; stroke-linecap: round; }
  .line { fill: currentColor; color: var(--fg-3); }
  .line.split { color: var(--fg-2); }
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
    animation: appear var(--quick) var(--ease);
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
