<script lang="ts">
  import {
    ANY_OPENING, OPENING_PATTERNS, customOpening, openingMasks, resolveGrid, symmetricPositions, type Settings,
  } from '@uttt/core';
  import OpeningMini from './OpeningMini.svelte';
  import PatternField from './PatternField.svelte';
  import OpeningHeatmap from './OpeningHeatmap.svelte';
  import { params } from '../params.svelte';
  import AnalysisPanel from './AnalysisPanel.svelte';
  import { dotPath } from '../board/geometry';

  let { settings, error, reading = false, onchange }: {
    settings: Settings;
    error?: string;
    reading?: boolean;
    onchange: (value: Settings) => void;
  } = $props();

  const tools = $derived(params.ruleTools);
  let hover = $state<{ board: number; cell?: number }>();
  $effect(() => {
    if (params.detail?.name !== 'opening') hover = undefined;
  });
  const grid = $derived.by(() => {
    try { return resolveGrid(settings); } catch { return null; }
  });
  const custom = $derived(String(settings['firstCells']).includes(':'));
  const axes = [['firstBoards', '宫'], ['firstCells', '格']] as const;
  const masks = $derived.by(() => {
    if (!grid) return null;
    try { return openingMasks(grid, settings); } catch { return null; }
  });
  const first = $derived(Math.max(0, masks?.findIndex(mask => mask !== 0) ?? 0));
  const selected = $derived(grid && tools.cursor !== undefined && tools.cursor < grid.boards * grid.cells ? tools.cursor
    : first * (grid?.cells ?? 0));
  const board = $derived(Math.floor(selected / (grid?.cells ?? 1)));
  const cell = $derived(hover?.cell ?? selected % (grid?.cells ?? 1));
  const counts = $derived(masks?.map(mask => mask.toString(2).replaceAll('0', '').length) ?? []);
  const count = $derived(counts.reduce((sum, n) => sum + n, 0));
  const full = $derived(grid ? (1 << grid.cells) - 1 : 0);

  function highlight(b: number, cell?: number) {
    return {
      onpointerenter: (event: PointerEvent) => { if (event.pointerType === 'mouse') hover = { board: b, cell }; },
      onpointerleave: () => hover = undefined,
      onfocus: (event: FocusEvent) => {
        if ((event.target as HTMLElement).matches(':focus-visible')) hover = { board: b, cell };
      },
      onblur: () => hover = undefined,
    };
  }

  function select(index: number) {
    tools.cursor = index;
  }

  function apply(next: number[]) {
    if (!reading && grid) onchange(customOpening(grid, next));
  }

  function change(values: Settings) {
    tools.cursor = undefined;
    onchange(values);
  }

  function paint(cell: number) {
    if (!grid || !masks) return;
    tools.cursor = board * grid.cells + cell;
    const next = masks.slice();
    const add = !(next[board]! & (1 << cell));
    const positions = tools.symmetry ? symmetricPositions(grid, board, cell) : [board * grid.cells + cell];
    for (const pos of positions) {
      const b = Math.floor(pos / grid.cells);
      const bit = 1 << (pos % grid.cells);
      next[b] = add ? next[b]! | bit : next[b]! & ~bit;
    }
    apply(next);
  }

  function fill(mask: number, all = false) {
    if (!grid || !masks) return;
    tools.cursor = selected;
    apply(masks.map((v, b) => all || b === board ? mask : v));
  }
</script>

<AnalysisPanel target="heatmap">
  {#snippet children(report, budget, status, blocked)}
    <PatternField name="opening" title="首步限制"
      {reading} disabled={!grid} error={error && (masks ? '请至少选择一格。' : '请重新选格或恢复尺寸。')}
      wide={!blocked} summary={!grid || !masks ? '' : `可选 ${count} / ${grid.cells * grid.boards} 格`}>
      {#snippet controls()}
        {#if custom}
          <strong>逐宫自定义</strong>
          {#if !reading}<button class="minor" onclick={() => change(ANY_OPENING)}>改为不限</button>{/if}
        {:else}
          {#each axes as [key, unit]}
            {#if reading}
              <strong>{OPENING_PATTERNS.find(p => p.value === settings[key])?.label}{unit}</strong>
            {:else}
              <select aria-label={'首步可选' + unit} value={settings[key]} disabled={!grid}
                onchange={event => change({ [key]: event.currentTarget.value })}>
                {#each OPENING_PATTERNS as pattern}
                  <option value={pattern.value}>{pattern.label}{unit}</option>
                {/each}
              </select>
            {/if}
          {/each}
        {/if}
      {/snippet}
      {#snippet preview()}
        {#if grid && masks}
          <OpeningMini {grid} {masks}/>
        {/if}
      {/snippet}
      {#if grid}
        <div class="workspace num">
          <div class="pattern-detail">
            {#if masks}
              <div class="tools">
                <strong class={{ empty: !count }}>{count ? `可选 ${count} / ${grid.cells * grid.boards} 格` : '请至少选择一格'}</strong>
                {#if reading}
                  <span>只读</span>
                {:else}
                  <label class="sym"><input type="checkbox" bind:checked={tools.symmetry}/>对称编辑</label>
                {/if}
              </div>
              <div class="maps" style:--cols={grid.cols} style:--rows={grid.rows}>
                <div class="map overview">
                  {#each masks as mask, i}
                    <button class={{ current: board === i }} aria-pressed={board === i} {...highlight(i)}
                      aria-label="第 {i + 1} 宫，可选 {counts[i]} 格" title="第 {i + 1} 宫 · {counts[i]} 格"
                      onclick={() => select(i * grid!.cells + selected % grid!.cells)}>
                      <svg viewBox="0 0 {grid.cols} {grid.rows}" stroke-linecap="round" fill="none" aria-hidden="true">
                        <path d={dotPath(full, grid.cols)} stroke="var(--line-strong)" stroke-width=".47"/>
                        <path d={dotPath(mask, grid.cols)} stroke="var(--accent)" stroke-width=".66"/>
                      </svg>
                    </button>
                  {/each}
                </div>
                <svg viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M2 10H22M15 3l7 7-7 7"/>
                </svg>
                <div class="map cells">
                  {#each masks as _, i}
                    {const active = $derived(!!(masks[board]! & (1 << i)))}
                    <button class={{ active, linked: i === cell }} aria-pressed={active}
                      {...highlight(board, i)} aria-label="第 {board + 1} 宫第 {i + 1} 格"
                      title="第 {board + 1} 宫第 {i + 1} 格 · {active ? '可选' : '不可选'}" onclick={() => reading ? select(board * grid!.cells + i) : paint(i)}>{i + 1}</button>
                  {/each}
                </div>
                <span>第 {board + 1} 宫</span>
                <span>第 {cell + 1} 格</span>
              </div>
              {#if !reading}
                <div class="tools actions">
                  <button onclick={() => fill(masks![board] === full ? 0 : full)}>{masks[board] === full ? '清空本宫' : '全选本宫'}</button>
                  <button onclick={() => fill(masks![board]!, true)} disabled={masks.every(mask => mask === masks![board])}>复制到各宫</button>
                  <button onclick={() => fill(0, true)} disabled={!count}>清空全部</button>
                </div>
              {/if}
              <p class="tone-note">{reading ? '选宫后可查看各格的首步限制。' : tools.symmetry
                ? '先选宫，再选格。对称位置会同步修改。' : '先选宫，再点击格子允许或取消起点。'}</p>
            {:else}
              <p class="tone-note">首步限制与棋盘尺寸不符。可恢复原尺寸，或重新选择起点。</p>
              {#if !reading}<button onclick={() => apply(new Array(grid!.boards).fill(0))}>重新选格</button>{/if}
            {/if}
          </div>
          {#if blocked}
            {@render status()}
          {:else}
            <OpeningHeatmap {grid} {masks} {selected} {hover} {report} {budget} {status}
              onselect={select} onapply={reading ? undefined : apply}/>
          {/if}
        </div>
      {/if}
    </PatternField>
  {/snippet}
</AnalysisPanel>

<style>
  strong + strong { border-left: 1px solid var(--line); padding-left: 8px; }
  select { padding-inline: 8px 4px; }
  .workspace { display: grid; gap: 14px; align-items: start; }
  .pattern-detail { min-width: 0; container-type: inline-size; }
  .tools, .sym { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
  .tools strong { color: var(--fg); font-size: var(--fs-sm); transition: color var(--dur); }
  .tools strong.empty { color: var(--danger); }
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
  .map {
    display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
    width: min(100%, var(--size, 176px), var(--size, 176px) * var(--cols) / var(--rows)); aspect-ratio: var(--cols) / var(--rows);
    gap: 1px; overflow: hidden; border-radius: 4px; background: var(--line-strong); box-shadow: 0 0 0 1px var(--board-rail);
  }
  .map button {
    padding: 0; border: 0; border-radius: 0; background: var(--surface);
    font: 550 13px/1 var(--font); font-variant-numeric: tabular-nums; min-height: 0; min-width: 0;
  }
  .overview button { padding: 9%; place-items: center; }
  .overview button.current { box-shadow: inset 0 0 0 2px var(--accent); background: var(--accent-soft); }
  .overview svg { width: 100%; height: 100%; display: block; }
  .cells .active { background: var(--primary); color: white; }
  .map button:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 15%, var(--surface)); }
  .cells .linked { box-shadow: inset 0 0 0 2px var(--fg); }
  .cells .linked.active { box-shadow: inset 0 0 0 2px var(--fg), inset 0 0 0 4px var(--surface); }
  .cells .active:hover:not(:disabled) { background: var(--primary-hover); }
  .map button:focus-visible { outline-offset: -3px; }
  @container (min-width: 500px) {
    .workspace {
      grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 18px;
      grid-template-areas: 'heat editor' 'heat reading'; grid-template-rows: auto 1fr;
    }
    .pattern-detail { grid-area: editor; }
  }
  @container (max-width: 499px) {
    .pattern-detail { gap: 7px; --size: clamp(120px, 16dvh, 156px); }
  }
  @container (max-width: 360px) {
    .maps { gap: 6px; grid-template-columns: 1fr 15px 1fr; }
    .actions button { padding-inline: 5px; }
  }
  @container (max-width: 270px) {
    .tools, .actions button { font-size: 11px; }
    .actions button { padding: 6px 2px; }
    .maps { gap: 5px; grid-template-columns: 1fr 10px 1fr; }
    .map button { font-size: 11px; }
  }
</style>
