<script lang="ts">
  import { routingOf, type Grid, type Settings } from '@uttt/core';
  import Mark from '../Mark.svelte';
  import { stamp } from '../motion';

  let { grid, routing, example, onassign, pick = $bindable() }: {
    grid: Grid;
    routing: Settings[string] | undefined;
    example?: number;
    pick?: number;
    onassign?: (cell: number, board: number) => void;
  } = $props();

  const routes = $derived(routingOf(grid, routing));
  const selected = $derived(pick !== undefined && pick < grid.cells ? pick : example ?? (onassign ? 0 : grid.cols - 1));
  const destination = $derived(routes[selected]!);
</script>

<div class={['demo', { editing: !!onassign }]} style:--cols={grid.cols} style:--rows={grid.rows}>
  <div class="sample">
    <div class="grid left">
      {#each routes as to, i}
        <button type="button" class={{ on: selected === i, tr: i === grid.cols - 1, bl: i === grid.cells - grid.cols }}
          aria-label="第 {i + 1} 格，指向第 {to + 1} 宫" aria-pressed={selected === i}
          title="第 {i + 1} 格 → 第 {to + 1} 宫" onclick={() => pick = i}>
          {#if selected === i && !onassign}<span in:stamp><Mark player={0}/></span>{:else}{i + 1}{/if}
        </button>
      {/each}
    </div>
    <span class="caption">{#if onassign}选中{:else}<i><Mark player={0}/></i>落在{/if}第 {selected + 1} 格</span>
  </div>
  <svg viewBox="0 0 42 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2 10H38M30 2l8 8-8 8" />
  </svg>
  <div class="sample">
    <div class="grid right">
      {#each routes as _, i}
        {#if onassign}
          <button type="button" class={{ on: destination === i, tr: i === grid.cols - 1, bl: i === grid.cells - grid.cols }} aria-pressed={destination === i}
            aria-label="指向第 {i + 1} 宫" onclick={() => onassign?.(selected, i)}>{i + 1}</button>
        {:else}
          <div class={{ on: destination === i }}></div>
        {/if}
      {/each}
    </div>
    <span class="caption" role="status">{#if onassign}指向{:else}<i><Mark player={1}/></i>去{/if}第 {destination + 1} 宫</span>
  </div>
</div>

<style>
  .demo {
    --cap: 144px; --corner: 4px;
    display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) 24px minmax(0, 1fr);
    gap: 12px; padding-block: 4px;
  }
  .sample {
    --color: var(--mark-0); --ink: var(--ink-0);
    min-width: 0; display: grid; justify-items: center; gap: 10px;
  }
  .sample:last-child { --color: var(--mark-1); --ink: var(--ink-1); }
  .grid {
    display: grid; width: min(100%, var(--cap), var(--cap) * var(--cols) / var(--rows));
    aspect-ratio: var(--cols) / var(--rows);
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
    border-radius: var(--corner); overflow: hidden;
    background: var(--board-line); gap: 1px; box-shadow: 0 0 0 1px var(--board-rail);
  }
  button, .right div {
    position: relative; display: grid; place-items: center; min-width: 0;
    font: 550 13px/1 var(--font); font-variant-numeric: tabular-nums;
    padding: 0; border: 0; border-radius: 0; color: var(--fg-2); background: var(--surface);
  }
  button:first-child { border-top-left-radius: var(--corner); }
  button.tr { border-top-right-radius: var(--corner); }
  button.bl { border-bottom-left-radius: var(--corner); }
  button:last-child { border-bottom-right-radius: var(--corner); }
  button:hover:not(:disabled), .grid .on {
    color: var(--ink); background: color-mix(in srgb, var(--color) 10%, var(--surface));
  }
  .left button.on { box-shadow: inset 0 0 0 2px var(--color); }
  @media (hover: hover) {
    .grid button:hover { box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--color) 40%, transparent); }
    .left button.on:hover { box-shadow: inset 0 0 0 2px var(--color); }
  }
  .grid span { display: flex; position: absolute; inset: 9%; }
  button:focus-visible { outline-offset: -2px; }
  svg { color: var(--fg-3); margin-bottom: 30px; }
  .demo:not(.editing) .right {
    gap: 2px; padding: 2px; border-radius: 5px; background: var(--board-rail); box-shadow: none;
  }
  .right div {
    border-radius: 3px;
    background-image: linear-gradient(90deg, transparent calc(100% - 1px), var(--line) 0),
      linear-gradient(transparent calc(100% - 1px), var(--line) 0);
    background-size: calc(100% / var(--cols)) calc(100% / var(--rows));
  }
  .right :is(button, div) {
    outline: 2px dashed transparent; outline-offset: -2px;
    transition: color var(--dur), background-color var(--dur), box-shadow var(--dur), outline-color var(--dur);
  }
  .right .on { outline-color: var(--color); }
  .right button:focus-visible { outline: 2px solid var(--accent); }
  i { width: 18px; height: 18px; }
  .caption { display: flex; align-items: center; gap: 4px; color: var(--ink); font-size: var(--fs-sm); white-space: nowrap; }
  @media (max-height: 840px), (max-width: 1100px) {
    .demo { --cap: 116px; gap: 8px; }
    .sample { gap: 7px; }
  }
  @media (max-height: 730px) and (min-width: 741px) { .demo { --cap: 96px; } }
  .demo.editing { --cap: 176px; }
</style>
