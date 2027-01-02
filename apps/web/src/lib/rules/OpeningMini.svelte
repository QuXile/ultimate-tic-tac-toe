<script lang="ts">
  import type { Grid } from '@uttt/core';
  import { dotPath } from '../board/geometry';

  let { grid, masks, size = 40, shades }: {
    grid: Grid; masks: readonly number[]; size?: number; shades?: ReadonlyMap<number, number[]>;
  } = $props();
  const w = $derived(grid.cols + 1);
  const h = $derived(grid.rows + 1);
  const bands = $derived.by(() => {
    if (!shades?.size) return [];
    return Array.from(shades, ([shade, cells]) => ({
      shade, path: cells.map(i => {
        const board = Math.floor(i / grid.cells), cell = i % grid.cells;
        const x = board % grid.cols * w + cell % grid.cols;
        const y = Math.floor(board / grid.cols) * h + Math.floor(cell / grid.cols);
        return `M${x} ${y}h1v1h-1Z`;
      }).join(''),
    }));
  });
</script>

<svg width={size} height={size} viewBox="0 0 {w * grid.cols - 1} {h * grid.rows - 1}" aria-hidden="true">
  {#each masks as _, i}
    <rect x={i % grid.cols * w} y={Math.floor(i / grid.cols) * h} width={grid.cols} height={grid.rows} rx=".25" fill="var(--surface-3)"/>
  {/each}
  {#each bands as {shade, path} (shade)}
    <path d={path} fill="color-mix(in srgb, var(--mark-{shade >= 0 ? 0 : 1}) {Math.abs(shade) * 2}%, var(--surface))"/>
  {/each}
  {#each masks as mask, i}
    <path transform="translate({i % grid.cols * w} {Math.floor(i / grid.cols) * h})"
      d={dotPath(mask, grid.cols)} stroke="var(--accent-strong)" stroke-linecap={bands.length ? 'round' : 'square'} stroke-width={bands.length ? .46 : .92}/>
  {/each}
</svg>
