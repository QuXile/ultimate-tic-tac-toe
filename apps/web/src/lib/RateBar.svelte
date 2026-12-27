<script lang="ts">
  import { rateUnderline, type percentages, type WinRateView } from './decide/rate';
  import Mark from './Mark.svelte';

  let { rate, empty = '评估中…' }: {
    rate: ReturnType<typeof percentages> & Partial<WinRateView> | null; empty?: string;
  } = $props();

  const decoration = $derived(rateUnderline(rate));
  const first = $derived(rate ? rate.p0.toFixed(1) + '%' : '—');
  const second = $derived(rate ? rate.p1.toFixed(1) + '%' : '—');
  const draw = $derived(rate ? '和 ' + rate.draws.toFixed(1) + '%' : empty);
  let scale = $state.raw([0, 0]);
  $effect.pre(() => {
    if (!rate) return;
    const total = rate.p0 + rate.p1 + rate.draws;
    scale = [rate.p0 / total, rate.p1 / total];
  });
</script>

<span class="rate-bar num" role="img" aria-label={rate ? `先手胜 ${first}，${draw}，后手胜 ${second}` + (rate.label ? '，' + rate.label : '') : draw}>
  <span class="values" aria-hidden="true">
    <strong><Mark inline player={0}/><span class={decoration}>{first}</span></strong>
    <span class={decoration}>{draw}</span>
    <strong><span class={decoration}>{second}</span><Mark inline player={1}/></strong>
  </span>
  <span class={['split', { ready: !!rate }]} aria-hidden="true">
    <i style:transform="scaleX({scale[0]})"></i>
    <i style:transform="scaleX({scale[1]})"></i>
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
  .split { display: block; position: relative; height: 6px; margin-top: 6px; background: var(--line-strong); border-radius: 2px; overflow: hidden; }
  i { position: absolute; inset: 0; background: var(--mark-0); transform-origin: left; }
  i:last-child { background: var(--mark-1); transform-origin: right; }
  :global(.colorblind) i:last-child {
    background-image: repeating-linear-gradient(120deg, transparent 0 7px, color-mix(in srgb, var(--surface) 56%, transparent) 7px 10px);
  }
  .split:not(.ready) i { opacity: 0; }
  .ready i { transition: transform 300ms cubic-bezier(.22, .61, .36, 1), opacity 120ms; }
  @container (max-width: 270px) {
    .values, strong { font-size: 12px; gap: 2px; }
    .split { margin-top: 5px; height: 4px; }
  }
  @container (max-width: 184px) {
    .values, strong { font-size: 11px; gap: 1px; }
  }
</style>
