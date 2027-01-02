<script module lang="ts">
  import { neutralNames, type AiSymbol } from './marks';

  const q = 'c0-3.9 5-4 5-.4 0 2.4-2.5 2.7-2.5 4.8m0 4h.02';
  const marks = {
    brilliant: 'M-3.8-6V.9M-3.8 5.9h.02M3.8-6V.9M3.8 5.9h.02',
    critical: 'M0-6V.9M0 5.9h.02',
    best: 'M0-8.2 2.5-3 8-2.3 4 1.6 5 7.1 0 4.5-5 7.1-4 1.6-8-2.3-2.5-3Z',
    good: 'M-6.2-.2-2 4.2 6.3-4.7',
    inaccuracy: 'M-7 1.7Q-4-4.2 0 0T7-1.7',
    mistake: 'M-3.5-3C-3.3-7.6 3.5-7.3 3.5-3.4 3.5-.8 0-.8 0 1.4M0 6h.02',
    blunder: 'M-6.7-2.8' + q + 'M1.7-2.8' + q,
    forced: 'M-7 0H2.5M-2-5 3 0-2 5M7-6V6',
    symmetric: 'M-2.9-5.5-8 0-2.9 5.5ZM2.9-5.5 8 0 2.9 5.5ZM0-7V-5M0-1V1M0 5V7',
    flat: 'M-6-3H6M-6 3H6',
  } satisfies Record<Exclude<AiSymbol, 'trap' | 'trapSevere' | 'blind'>, string>;
  const weights: Partial<Record<AiSymbol, number>> = {
    best: 1.15, symmetric: 1.5, forced: 2.5, blunder: 2.5, critical: 3.8, brilliant: 3.4,
  };
</script>

<script lang="ts">
  let { grade, size = 19 }: {
    grade: AiSymbol; size?: number;
  } = $props();
  const neutral = $derived(grade in neutralNames);
</script>

<svg aria-hidden="true" width={size} height={size} viewBox="-12 -12 24 24" class={grade}
  stroke-linejoin="round" stroke-linecap="round">
  <rect x="-11" y="-11" width="22" height="22" rx="5" fill="var(--tint)"
    stroke="currentColor" stroke-opacity={neutral ? .45 : .85} stroke-width="1.8"/>
  {#if grade === 'trap'}
    <path d="M0-8.5 2.55-3.1 8.45-2.25 4.18 1.94 5.24 7.9 0 5.06-5.24 7.9-4.18 1.94-8.45-2.25-2.55-3.1Z" fill="currentColor"/>
    <path d="M3.3-6.1 -1.6-.4 1.55.05-2.9 6.9" fill="none" stroke="var(--tint)" stroke-width="1.8"/>
  {:else if grade === 'trapSevere'}
    <path d="M0-9.4 2.8-3.5 9.3-2.6 4.65 2 5.8 8.5 0 5.4-5.8 8.5-4.65 2-9.3-2.6-2.8-3.5Z" fill="var(--surface)"/>
    <path d="M3-6.5-1.6-.5 1.35.35-2.7 7.5 M.8.2 3.75-.55 6.2 1.1" fill="none" stroke="currentColor" stroke-width="2"/>
  {:else if grade === 'blind'}
    <g fill="none" stroke="currentColor">
      <path d="M-8.5 0Q-4.9-6.7 0-6.7T8.5 0Q4.9 6.7 0 6.7T-8.5 0Z" stroke-width="2.1"/>
      <path d="M0-3.1V.15" stroke-width="2.65"/>
    </g>
    <circle cy="3.15" r="1.3" fill="currentColor"/>
  {:else}
    <path d={marks[grade]} fill={grade === 'best' || grade === 'symmetric' ? 'currentColor' : 'none'}
      stroke="currentColor" stroke-width={weights[grade] ?? 3.1}/>
  {/if}
</svg>

<style>
  svg {
    display: block; overflow: visible; flex: none; color: var(--tone, var(--fg-2));
    --tint: color-mix(in srgb, currentColor 10%, var(--surface));
  }
  :global(.dark) svg { color: color-mix(in srgb, var(--tone, #40545e) 42%, white); }
  .brilliant { --tone: #006f84; }
  .critical { --tone: #395dae; }
  .best { --tone: #006b58; }
  .good { --tone: #3c6c51; }
  .inaccuracy { --tone: #975b02; }
  .mistake, .trap { --tone: #b3410e; }
  .blunder, .trapSevere { --tone: #b52848; }
  .brilliant rect, .trapSevere rect { fill: currentColor; }
  .brilliant path { stroke: var(--surface); }
  .blind { --tone: #6746ac; }
  :global(.dark) .trap { color: #f59c73; }
  :global(.dark) .trapSevere { color: #fa8398; }
  :global(.dark) .blind { color: #ba9af5; }
  :global(.colorblind) .trap { color: var(--warn); }
  :global(.colorblind) .trapSevere { color: var(--danger); }
  :global(.colorblind) .best { --tone: #006570; }
  :global(.colorblind) .good { --tone: #3a6173; }
  :global(.colorblind) .mistake { --tone: #8e3b78; }
  :global(.colorblind) .blunder { --tone: #9c145e; }
</style>
