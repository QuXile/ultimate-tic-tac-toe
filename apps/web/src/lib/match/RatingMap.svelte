<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { scale } from 'svelte/transition';
  import { gameRule, position, type Assessment, type Player } from '@uttt/core';
  import { game } from '../game.svelte';
  import Mark from '../Mark.svelte';
  import RatingMark from './RatingMark.svelte';
  import { gradeText } from './ratingText';

  let { step, player, board, overview, byId, played, focus, onhover, onzoom }: {
    step: number; player: Player; board: number; overview: boolean;
    byId: ReadonlyMap<number, Assessment>; played: number; focus: number;
    onhover: (id?: number) => void; onzoom: (board: number) => void;
  } = $props();

  const grid = $derived(game.projection.grid);
  const before = $derived(position(gameRule, game.archive, grid, step - 1));
  const indices = $derived(Array.from({ length: grid.cells }, (_, i) => i));
  const pivot = $derived((board % grid.cols + .5) / grid.cols * 100 + '% ' +
    (Math.floor(board / grid.cols) + .5) / grid.rows * 100 + '%');

  function cellOf(e: MouseEvent) {
    const cell = (e.target as Element).closest<HTMLElement>('[data-spot]');
    return cell ? Number(cell.dataset['spot']) : undefined;
  }
</script>

<div class="mini" role="group" aria-label="落子前的局面" style:--turn={'var(--mark-' + player + ')'} style:--cols={grid.cols} style:--rows={grid.rows}
  onpointerleave={() => onhover()}>
  {#key overview}
    <div class={['map', { overview, dense: grid.cells > 12 }]} style:transform-origin={pivot}
      transition:scale={{ start: overview ? 1.22 : .8, duration: prefersReducedMotion.current ? 0 : 155 }}>
      {#each overview ? indices : [board] as b}
        <button class={['palace board-grid', { targeted: b === Math.floor(played / grid.cells) }]} type="button"
          aria-label={overview ? '放大第 ' + (b + 1) + ' 宫' : '当前第 ' + (b + 1) + ' 宫，查看全局'}
          onpointermove={e => { if (e.pointerType === 'mouse') onhover(cellOf(e)); }}
          onclick={() => onzoom(b)}>
          {#each indices as i}
            {const id = $derived(b * grid.cells + i)}
            {const stone = $derived(before.cells[id])}
            {const rate = $derived(byId.get(id))}
            <span class={['cell', {
              active: focus === id, played: id === played,
              topRight: i === grid.cols - 1, bottomLeft: i === grid.cells - grid.cols,
            }]} data-spot={id}
              title={rate ? (b + 1) + ' 宫 ' + (i + 1) + ' 格 · ' + gradeText(rate) : undefined}>
              {#if stone}
                <span class="stone"><Mark player={stone === 1 ? 0 : 1}/></span>
              {:else if rate || id === played}
                {#if !overview || !rate}<span class="dot"></span>{/if}
                {#if rate}
                  <span class="badge"><RatingMark grade={rate.grade} exact={rate.exact} brilliant={rate.brilliant} tempo={rate.tempo}/></span>
                {/if}
              {/if}
            </span>
          {/each}
        </button>
      {/each}
    </div>
  {/key}
</div>

<style>
  .mini {
    --inner: 1px;
    --rim: 2px;
    --corner: 5px;
    width: min(100%, var(--map-height) * var(--cols) / var(--rows));
    margin-inline: auto;
    aspect-ratio: var(--cols) / var(--rows);
    display: grid;
    overflow: hidden;
    border-radius: var(--corner);
    background: var(--board-rail);
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  }
  .map { grid-area: 1 / 1; display: grid; min-width: 0; min-height: 0; }
  .overview {
    --corner: 2px;
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
    gap: 3px; padding: 3px;
  }
  .palace {
    cursor: zoom-out; padding: 0; border: 0; transition: none;
    -webkit-tap-highlight-color: transparent; user-select: none;
  }
  .palace:focus-visible { outline-offset: -3px; z-index: 1; }
  .overview .palace { cursor: zoom-in; }
  .overview .palace:not(.targeted):hover { --paper: var(--surface-2); }
  .overview .cell.played { --rim: 1.5px; }
  .overview.dense { --rim: 1px; gap: 2px; padding: 2px; }
  .cell.active:not(.played) { background: var(--accent-soft); box-shadow: inset 0 0 0 var(--rim) var(--accent); }
  .dot { width: 9.5%; aspect-ratio: 1; background: var(--turn); opacity: .52; border-radius: 50%; }
  .stone { position: absolute; inset: 14%; }
  .badge { position: absolute; top: max(4px, 6%); right: max(4px, 6%); width: clamp(14px, 30%, 24px); aspect-ratio: 1; }
  .badge :global(svg) { width: 100%; height: 100%; }
  .overview .badge, .overview .stone { inset: 14%; width: auto; aspect-ratio: auto; }
  .overview .played .badge { inset: 18%; }
  .overview.dense .badge { inset: 9%; }
  .overview .dot { width: 30%; }
</style>
