<script lang="ts">
  import { centerMarkSize } from '../match/marks';
  import type { candidateReading } from '../match/ratingText';
  import RatingMark from '../match/RatingMark.svelte';
  import ResultMark from '../match/ResultMark.svelte';

  let { reading, cell, font, numeric, stacked }: {
    reading: NonNullable<ReturnType<typeof candidateReading>>;
    cell: number; font: number; numeric: boolean; stacked: boolean;
  } = $props();

  const size = $derived(numeric ? Math.min(20, Math.round(cell * .24))
    : stacked ? Math.min(26, Math.round(cell * .32)) : centerMarkSize(cell));
  // 保和集合已按格宽缩写。长胜负区间仍须完整显示。
  const proofFont = $derived(Math.min(font, cell * .76 / Math.max(3, reading.proof.length)));
</script>

<span class={['values num', { columns: numeric && (reading.ai || reading.result) }]}
  aria-hidden="true" style:font-size="{font}px">
  {#if reading.ai || reading.score}
    <span class={['ai', { best: reading.ai === 'best', secondary: !!reading.result }]}>
      {#if reading.ai}<RatingMark grade={reading.ai} {size}/>{/if}
      {#if reading.score}<span>{reading.score}</span>{/if}
    </span>
  {/if}
  {#if reading.result}
    <span class={['proof', { win: reading.result === 'win', loss: reading.result === 'loss' }]}
      style:font-size="{proofFont}px">
      <ResultMark result={reading.result} tempo={reading.tempo} {size}/>
      {#if reading.proof}<span>{reading.proof}</span>{/if}
    </span>
  {/if}
</span>

<style>
  .values {
    display: grid; grid-template-columns: max-content; white-space: nowrap;
    gap: clamp(2px, var(--cell) * .05, 5px) clamp(2px, var(--cell) * .045, 4px);
    line-height: 1; color: var(--fg-2); font-weight: 550;
  }
  .columns { grid-template-columns: max-content max-content; }
  .ai, .proof {
    display: grid; grid-column: 1 / -1; grid-template-columns: subgrid;
    align-items: center; justify-items: start;
  }
  .ai > span, .proof > span { grid-column: -2 / -1; }
  .best, .win { color: var(--accent-strong); font-weight: 700; }
  .secondary { opacity: .8; }
  .proof { font-weight: 700; }
  .loss { color: var(--danger); }
  :global(.suggested) .ai, :global(.suggested) .proof { color: var(--fg); font-weight: 700; opacity: 1; }
</style>
