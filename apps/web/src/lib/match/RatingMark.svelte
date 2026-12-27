<script module lang="ts">
  import type { Assessment, Grade } from '@uttt/core';

  const q = 'c0-3.7 4.5-3.7 4.5-.3 0 2.8-2.25 2-2.25 4.75m0 3.35h.02';
  const marks: Record<Grade, { d: string; tone: string; filled?: boolean }> = {
    best: { d: 'M0-7 2-2.3 7-2 3.2 1.4 4.4 6.3 0 3.6-4.4 6.3-3.2 1.4-7-2-2-2.3Z', tone: 'var(--accent-strong)', filled: true },
    excellent: { d: 'M0-5.8V1.4M0 5.2h.02', tone: 'var(--accent)' },
    good: { d: 'M-5-0.1-1.5 3.7 5.5-4', tone: 'var(--ink-0)' },
    inaccuracy: { d: 'M-4.85-2.8' + q + 'M4-5v6.65M4 5h.02', tone: 'var(--warn)' },
    mistake: { d: 'M-3.2-2.9C-3.2-6.8 3.2-6.9 3.2-3.2 3.2-.3 0-.8 0 1.6M0 5.5h.02', tone: 'var(--ink-1)' },
    blunder: { d: 'M-5.8-2.8' + q + 'M1.3-2.8' + q, tone: 'var(--danger)' },
    forced: { d: 'M-5.5 0H5.5M1-4.6 5.5 0 1 4.6', tone: 'var(--fg-2)' },
    equal: { d: 'M-4.5-2H4.5M-4.5 2H4.5', tone: 'var(--fg-2)' },
    unrated: { d: 'M-4.4 0H4.4', tone: 'var(--fg-3)' },
  };
</script>

<script lang="ts">
  let { grade, exact, brilliant = false, tempo, size = 19 }: {
    grade: Grade; exact: boolean; brilliant?: boolean; tempo?: Assessment['tempo']; size?: number;
  } = $props();
  const mark = $derived(marks[grade]);
  const paired = $derived(grade === 'blunder' || grade === 'inaccuracy');
</script>

<svg aria-hidden="true" width={size} height={size} viewBox="-12 -12 24 24" class={{ exact }}
  style:color={mark.tone} stroke-linejoin="round" stroke-linecap="round">
  <circle r="10.9" stroke="currentColor" stroke-width="1.7" stroke-dasharray={exact ? undefined : '3.3 2.93'} stroke-linecap="butt"/>
  <path d={mark.d} fill={mark.filled ? 'var(--cut)' : 'none'} stroke="var(--cut)"
    stroke-width={mark.filled ? 1 : paired ? 2.25 : grade === 'excellent' ? 3.3 : 2.8}/>
  {#if tempo}
    <g transform="translate(8.6 -8.6)" stroke="var(--surface)" stroke-width="1.6" fill="var(--warn)">
      <path d="M-6.8-4.3-3-1.6 0-6 3-1.6 6.8-4.3 5.2 4H-5.2Z"/>
      <path d="M-5 1.1H5" stroke-width=".95"/>
    </g>
  {/if}
  {#if brilliant}
    <g transform="translate(8.7 -8.1)" fill="var(--status-spec)" stroke="var(--surface)">
      <path d="M-6-1.6-3.5-5H3.5L6-1.6 0 5Z" stroke-width="1.5"/>
      <path d="M-5-1.6H5M-2-1.6 0 4 2-1.6 0-5Z" stroke-width=".75" fill="none"/>
    </g>
  {/if}
</svg>

<style>
  svg { display: block; overflow: visible; flex: none; --cut: currentColor; fill: color-mix(in srgb, currentColor 7%, var(--surface)); }
  .exact { fill: currentColor; --cut: var(--surface); }
</style>
