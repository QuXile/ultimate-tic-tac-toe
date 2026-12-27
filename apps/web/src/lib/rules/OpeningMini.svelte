<script lang="ts">
  import type { Grid } from '@uttt/core';
  import { dotPath } from '../board/geometry';

  let { grid, masks, size = 40 }: { grid: Grid; masks: readonly number[]; size?: number } = $props();
  const w = $derived(grid.cols + 1);
  const h = $derived(grid.rows + 1);
</script>

<svg width={size} height={size} viewBox="0 0 {w * grid.cols - 1} {h * grid.rows - 1}" aria-hidden="true">
  {#each masks as mask, i}
    <g transform="translate({i % grid.cols * w} {Math.floor(i / grid.cols) * h})">
      <rect width={grid.cols} height={grid.rows} rx=".25" fill="var(--surface-3)"/>
      <path d={dotPath(mask, grid.cols)} stroke="var(--accent)" stroke-linecap="square" stroke-width=".98"/>
    </g>
  {/each}
</svg>
