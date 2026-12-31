<script lang="ts">
  import type { Assessment } from '@uttt/core';
  import { resultNames, type Solved } from './marks';

  let { result, size = 19, tempo }: {
    result: Solved; size?: number; tempo?: Assessment['tempo'];
  } = $props();
  const lower = $derived(result === 'lower');
  const bound = $derived(lower || result === 'upper');
  const win = $derived(result === 'win');
</script>

<svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32"
  class={{ negative: result === 'loss' || result === 'upper', draw: result === 'draw', bound }}
  stroke-linecap="round" stroke-linejoin="round">
  <title>{resultNames[result]}</title>
  {#if bound}
    <circle cx="16" cy="16" r="14.5" fill="var(--soft)" stroke="currentColor" stroke-width="2.8"/>
    <path d="M6.25 13L8.75 11.25V16.85M8.25 22.65L15 13.1M15.6 19.5C16.3 17.02 20.35 17.15 20.35 19.6C20.35 21.05 18.55 21.75 15.6 24.4H20.7"
      fill="none" stroke="currentColor" stroke-width="2.42"/>
    <path d={lower ? 'M17.9 10.2H26.1M22 6.1V14.3' : 'M17.9 10.2H26.1'} fill="none" stroke="currentColor" stroke-width="2.95"/>
  {:else}
    <circle cx="16" cy="16" r="16" fill="currentColor"/>
    {#if result === 'draw'}
      <path d="M7 10.25L10 8.25V15.5M9.1 23.75L20.65 8.25M18.85 18.2C19.64 15.3 24.55 15.35 24.55 18.3C24.55 20 22.5 21.17 18.85 24H24.75"
        fill="none" stroke="white" stroke-width="2.7"/>
    {:else if win}
      <path d="M11.5 11.5L16.75 8V24M11.75 24H21.75" fill="none" stroke="white" stroke-width="3.3"/>
    {:else}
      <g fill="none" stroke="white">
        <path d="M16 7.5C20.45 7.5 22.4 11 22.4 16S20.45 24.5 16 24.5S9.6 21 9.6 16S11.55 7.5 16 7.5Z" stroke-width="3.05"/>
        <path d="M11.45 21.3L20.55 10.7" stroke-width="2.35"/>
      </g>
    {/if}
  {/if}
  {#if tempo === 'fastest' && win}
    <path d="M27-5H36L30 2H36L22 15L25 6H19Z" class="bolt"/>
  {:else if tempo === 'longest' && result === 'loss'}
    <path d="M22-5H36V-2L30.6 3V4L36 9V12H22V9L27.4 4V3L22-2Z" class="hourglass"/>
  {/if}
</svg>

<style>
  svg {
    display: block; overflow: visible; flex: none; color: #007762;
    --soft: color-mix(in srgb, currentColor 10%, var(--surface));
  }
  .negative { color: #bf3839; }
  .draw { color: #52657e; }
  /* 在填色前画外沿，保留小图标上闪电的尖端和沙漏的细腰。 */
  .bolt, .hourglass { paint-order: stroke fill; stroke: var(--surface); stroke-width: 3; }
  .bolt { fill: #aa5e00; }
  .hourglass { fill: #385875; }
  :global(.dark) .bolt { fill: #ffc24f; }
  :global(.dark) .hourglass { fill: #aed5f5; }
  :global(.colorblind) svg:not(.draw,.negative) { color: #006d79; }
  :global(.colorblind) .negative { color: #a71c66; }
  :global(.dark) svg.bound:not(.negative) { color: var(--accent-strong); }
  :global(.dark) .bound.negative { color: var(--danger); }
</style>
