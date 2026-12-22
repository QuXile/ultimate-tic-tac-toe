<script lang="ts">
  import {
    OPENING_PRESETS, customOpening, openingMasks, resolveGrid, symmetricPositions, type Settings,
  } from '@uttt/core';
  import PatternSelect from './PatternSelect.svelte';
  import { unfold } from './motion';

  let { settings, error, reading = false, onchange }: {
    settings: Settings;
    error?: string;
    reading?: boolean;
    onchange: (value: string) => void;
  } = $props();

  let pick = $state<number>();
  let example = $state<number>();
  let symmetry = $state(false);
  let expanded = $state(false);
  const grid = $derived.by(() => {
    try { return resolveGrid(settings); } catch { return null; }
  });
  const raw = $derived(settings['firstCells'] ?? '*');
  const mode = $derived(OPENING_PRESETS.find(p => p.value === raw)?.value ?? 'custom');
  const masks = $derived.by(() => {
    if (!grid) return null;
    try { return openingMasks(grid, raw); } catch { return null; }
  });
  const selected = $derived(reading ? example : pick);
  const board = $derived(masks && selected !== undefined && selected < masks.length
    ? selected : Math.max(0, masks?.findIndex(mask => mask !== 0) ?? 0));
  const counts = $derived(masks?.map(mask => mask.toString(2).replaceAll('0', '').length) ?? []);
  const count = $derived(counts.reduce((sum, n) => sum + n, 0));
  const full = $derived(grid ? (1 << grid.cells) - 1 : 0);

  function change(value: string) {
    pick = undefined;
    if (value !== 'custom') return onchange(value);
    if (grid) onchange(customOpening(grid, masks ?? new Array<number>(grid.boards).fill(0)));
  }

  function paint(cell: number) {
    if (!grid || !masks) return;
    pick = board;
    const next = masks.slice();
    const add = !(next[board]! & (1 << cell));
    const positions = symmetry ? symmetricPositions(grid, board, cell) : [board * grid.cells + cell];
    for (const pos of positions) {
      const b = Math.floor(pos / grid.cells);
      const bit = 1 << (pos % grid.cells);
      next[b] = add ? next[b]! | bit : next[b]! & ~bit;
    }
    onchange(customOpening(grid, next));
  }

  function fill(mask: number, all = false) {
    if (!grid || !masks) return;
    pick = board;
    onchange(customOpening(grid, masks.map((v, b) => all || b === board ? mask : v)));
  }
</script>

<div class="opening">
  <PatternSelect title="第一步限制" value={mode} custom="自定义位置" options={OPENING_PRESETS}
    repair={masks ? undefined : { value: 'custom', label: '重新选格' }}
    {reading} disabled={!grid} error={error && (masks ? '请至少选择一格。' : '请重新选格或恢复尺寸。')} bind:expanded onchange={change}
    summary={!grid || !masks ? '' : mode === '*' ? '第一步可选任意格。' : `可选 ${count} / ${grid.cells * grid.boards} 格`}>
    {#snippet preview()}
      {#if grid && masks && mode !== '*'}
        {const w = $derived(grid.cols + 1)}
        {const h = $derived(grid.rows + 1)}
        <button class="mini" aria-label="展开起点图" title="展开起点图" onclick={() => expanded = true}>
          <svg width="40" height="40" viewBox="0 0 {w * grid.cols - 1} {h * grid.rows - 1}" aria-hidden="true">
            {#each masks as mask, i}
              <g transform="translate({i % grid.cols * w} {Math.floor(i / grid.cols) * h})">
                <rect width={grid.cols} height={grid.rows} rx=".25" fill="var(--surface-3)"/>
                {#each masks as _, j}
                  {#if mask & (1 << j)}
                    <rect x={j % grid.cols} y={Math.floor(j / grid.cols)} width="1" height="1" fill="var(--accent)"/>
                  {/if}
                {/each}
              </g>
            {/each}
          </svg>
        </button>
      {/if}
    {/snippet}
  </PatternSelect>
  {#key reading}
    {#if grid && masks && (reading ? mode !== '*' : expanded)}
      <div class="pattern-detail" transition:unfold>
        <div class="tools">
          <p class="tone-note">{reading ? '点击左图选宫，查看可选的格子。' : symmetry ? '选格时同步更新对称位置。' : '左图选宫，右图选择或取消起点。'}</p>
          {#if !reading}
            <label class="sym"><input type="checkbox" bind:checked={symmetry}/>对称编辑</label>
          {/if}
        </div>
        <div class="maps" style:--cols={grid.cols} style:--rows={grid.rows}>
          <div class="map overview">
            {#each masks as mask, i}
              <button class={{ current: board === i }} aria-pressed={board === i}
                aria-label="第 {i + 1} 宫，可选 {counts[i]} 格" title="第 {i + 1} 宫 · {counts[i]} 格"
                onclick={() => { if (reading) example = i; else pick = i; }}>
                {#each masks as _, j}<i class={{ allowed: !!(mask & (1 << j)) }}></i>{/each}
              </button>
            {/each}
          </div>
          <svg viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 10H22M15 3l7 7-7 7"/>
          </svg>
          <div class="map cells">
            {#each masks as _, i}
              {const active = $derived(!!(masks[board]! & (1 << i)))}
              <button class={{ active }} aria-pressed={active} disabled={reading} aria-label="第 {board + 1} 宫第 {i + 1} 格"
                title="第 {board + 1} 宫第 {i + 1} 格 · {active ? '可选' : '不可选'}" onclick={() => paint(i)}>{i + 1}</button>
            {/each}
          </div>
          <span>第 {board + 1} 宫</span>
          <span>已选 {counts[board]} 格</span>
        </div>
        {#if !reading}
          <div class="tools actions">
            <button onclick={() => fill(masks![board] === full ? 0 : full)}>{masks[board] === full ? '清空本宫' : '全选本宫'}</button>
            <button onclick={() => fill(masks![board]!, true)} disabled={masks.every(mask => mask === masks![board])}>复制到各宫</button>
            <button onclick={() => fill(0, true)} disabled={!count}>清空全部</button>
          </div>
        {/if}
      </div>
    {/if}
  {/key}
</div>

<style>
  .tools, .sym { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
  .mini { display: flex; padding: 0; border: 0; background: none; }
  .mini:hover:not(:disabled) { box-shadow: 0 0 0 3px var(--accent-soft); }
  .map button:disabled { opacity: 1; cursor: default; }
  .tools { font-size: var(--fs-xs); color: var(--fg-3); }
  .sym { cursor: pointer; min-height: 24px; color: var(--accent-strong); }
  .sym input { width: 15px; height: 15px; margin: 0; accent-color: var(--primary); }
  .actions button { flex: 1; padding: 7px; color: var(--fg-2); font-size: 12px; }
  .actions button:hover:not(:disabled) { color: var(--accent-strong); border-color: var(--accent); }
  .maps {
    display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) 22px minmax(0, 1fr);
    justify-items: center; gap: 8px; padding: 4px 1px 0; font-size: 13px;
  }
  .maps span:last-child { grid-column: 3; color: var(--accent-strong); }
  .maps svg { color: var(--fg-3); }
  .map, .overview button {
    display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
  }
  .map {
    width: min(100%, 176px, 176px * var(--cols) / var(--rows)); aspect-ratio: var(--cols) / var(--rows);
    gap: 1px; overflow: hidden; border-radius: 4px; background: var(--line-strong); box-shadow: 0 0 0 1px var(--board-rail);
  }
  .map button {
    padding: 0; border: 0; border-radius: 0; background: var(--surface);
    font: 550 13px/1 var(--font); font-variant-numeric: tabular-nums; min-height: 0; min-width: 0;
  }
  .overview button { padding: 9%; place-items: center; }
  .overview button.current { box-shadow: inset 0 0 0 2px var(--accent); background: var(--accent-soft); }
  .overview i {
    width: 68%; aspect-ratio: 1; border-radius: 50%; background: var(--line-strong); transform: scale(.74);
    transition: transform var(--dur), background-color var(--dur);
  }
  .overview .allowed { transform: none; background: var(--accent); }
  .cells .active { background: var(--primary); color: white; }
  .map button:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 15%, var(--surface)); }
  .cells .active:hover:not(:disabled) { background: var(--primary-hover); }
  .map button:focus-visible { outline-offset: -3px; }
  @media (max-width: 360px) {
    .maps { gap: 6px; grid-template-columns: 1fr 15px 1fr; }
    .actions button { padding-inline: 5px; }
  }
</style>
