<script lang="ts">
  import type { percentages } from './decide/rate';
  import Mark from './Mark.svelte';

  let { rate, pending = '', empty = '评估中…' }: {
    rate: ReturnType<typeof percentages> | null; pending?: string; empty?: string;
  } = $props();

  const first = $derived(rate ? rate.p0.toFixed(1) + '%' : '—');
  const second = $derived(rate ? rate.p1.toFixed(1) + '%' : '—');
  const draw = $derived(rate ? '和 ' + rate.draws.toFixed(1) + '%' : empty);
  const total = $derived(rate ? rate.p0 + rate.p1 + rate.draws : 1);
</script>

<span class="rate-bar num" role="img" aria-label={pending || (rate ? `先手胜 ${first}，${draw}，后手胜 ${second}` : draw)}>
  <span class="values" aria-hidden="true">
    <strong><Mark inline player={0}/>{first}</strong>
    <span>{draw}</span>
    <strong>{second}<Mark inline player={1}/></strong>
    {#if pending}<span class="pending">{pending}</span>{/if}
  </span>
  <span class={['split', { ready: !!rate }]} aria-hidden="true">
    <i style:transform="scaleX({rate ? rate.p0 / total : 0})"></i>
    <i style:transform="scaleX({rate ? rate.p1 / total : 0})"></i>
  </span>
</span>

<style>
  .rate-bar { display: block; min-width: 0; width: 100%; container-type: inline-size; }
  .values {
    display: grid; position: relative; align-items: center; grid-template-columns: 1fr auto 1fr; gap: 3px;
    color: var(--fg-2); white-space: nowrap; font-size: 13px; font-weight: 400; line-height: 1.3;
  }
  strong { display: flex; align-items: center; gap: 4px; color: var(--ink-0); font-size: 14px; font-weight: 650; }
  strong:last-of-type { justify-content: flex-end; color: var(--ink-1); }
  .pending {
    position: absolute; inset: 0; background: var(--surface); text-align: center;
    animation: wait 120ms 240ms backwards;
  }
  @keyframes wait { from { opacity: 0; } }
  .split { display: block; position: relative; height: 6px; margin-top: 5px; background: var(--line-strong); border-radius: 2px; overflow: hidden; }
  i { position: absolute; inset: 0; background: var(--mark-0); transform-origin: left; }
  i:last-child { background: var(--mark-1); transform-origin: right; }
  .ready i { transition: transform 300ms cubic-bezier(.22, .61, .36, 1); }
  @container (max-width: 270px) {
    .values, strong { font-size: 12px; gap: 2px; }
    .split { margin-top: 3px; height: 4px; }
  }
  @container (max-width: 184px) {
    .values, strong { font-size: 11px; gap: 1px; }
  }
</style>
