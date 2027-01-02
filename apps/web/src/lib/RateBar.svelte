<script lang="ts">
  import { compactVerdict, rateUnderline, type percentages, type WinRateView } from './decide/rate';
  import Mark from './Mark.svelte';

  let { rate, empty = '评估中…', compact = false, smooth = false }: {
    rate: ReturnType<typeof percentages> & Partial<WinRateView> | null; empty?: string; compact?: boolean; smooth?: boolean;
  } = $props();

  const decoration = $derived(compact ? '' : rateUnderline(rate));
  const first = $derived(rate ? rate.p0.toFixed(1) + '%' : '—');
  const second = $derived(rate ? rate.p1.toFixed(1) + '%' : '—');
  const ending = $derived(compact ? undefined : rate?.ending);
  const verdict = $derived(rate && compactVerdict(rate));
  const center = $derived(!rate ? empty : !rate.split ? '和 ' + rate.draws.toFixed(1) + '%' :
    rate.source === 'adjusted' ? (verdict || '界限') + ' · 修正' : rate.source === 'end' ? rate.p0 === 50 ? '终局和棋' : '终局' :
    rate.source === 'proved' ? rate.p0 === 50 ? '已证必和' : '已证' : verdict ? 'AI · 已证' + verdict : 'AI · 和棋平分');
  const reading = $derived(!rate ? empty : [rate.label, rate.bound && rate.verdict, rate.split ? '和棋平分' : center, '先手 ' + first, '后手 ' + second].filter(Boolean).join('，'));
  // 仅同一对象的连续采样插值。选步、切换候选和悬浮预览时，条形须与新读数同步。
  const total = $derived(rate ? rate.p0 + rate.p1 + rate.draws : 0);
</script>

<span class={['rate-bar num', { compact }]} role="img" aria-label={reading}>
  <span class="values" aria-hidden="true">
    <strong><Mark inline player={0}/>{#if ending?.winner === 0}<b>{ending.code}</b>{/if}<span class={decoration}>{first}</span></strong>
    <span class={['truncate', decoration]} title={rate?.bound && !compact ? rate.title : undefined}>{#if ending?.winner === null}<b>{ending.code}</b> {/if}{compact && rate?.split ? '' : center}</span>
    <strong><span class={decoration}>{second}</span>{#if ending?.winner === 1}<b>{ending.code}</b>{/if}<Mark inline player={1}/></strong>
  </span>
  <span class={['split', { ready: !!rate, smooth }]} aria-hidden="true">
    <i style:transform="scaleX({rate && total ? rate.p0 / total : 0})"></i>
    <i style:transform="scaleX({rate && total ? rate.p1 / total : 0})"></i>
  </span>
</span>

<style>
  .rate-bar { display: block; min-width: 0; width: 100%; container-type: inline-size; }
  .values {
    display: grid; position: relative; align-items: center; grid-template-columns: 1fr minmax(0, auto) 1fr; gap: 3px;
    color: var(--fg-2); white-space: nowrap; font-size: var(--fs-sm); font-weight: 400; line-height: 1.3;
  }
  strong { display: flex; align-items: center; gap: 4px; color: var(--ink-0); font-size: var(--fs-md); font-weight: 650; }
  strong:last-of-type { justify-content: flex-end; color: var(--ink-1); }
  b { font-size: .94em; }
  .split { display: block; position: relative; height: 6px; margin-top: 6px; background: var(--line-strong); border-radius: 2px; overflow: hidden; }
  i { position: absolute; inset: 0; background: var(--mark-0); transform-origin: left; }
  i:last-child { background: var(--mark-1); transform-origin: right; }
  :global(.colorblind) i:last-child {
    background-image: repeating-linear-gradient(120deg, transparent 0 7px, color-mix(in srgb, var(--surface) 56%, transparent) 7px 10px);
  }
  .split:not(.ready) i { opacity: 0; }
  .ready i { transition: opacity var(--quick) var(--ease); }
  .ready.smooth i { transition: transform var(--reveal) var(--settle), opacity var(--quick) var(--ease); }
  @container (max-width: 270px) {
    .values, strong { font-size: var(--fs-xs); gap: 2px; }
    .split { margin-top: 5px; height: 4px; }
  }
  @container (max-width: 184px) {
    .values, strong { font-size: var(--fs-dense); gap: 1px; }
  }
  .compact .values { height: 15px; grid-template-columns: auto minmax(0, 1fr) auto; gap: 1px; font-size: var(--fs-dense); text-align: center; }
  .compact strong { font-size: var(--fs-dense); gap: 1px; }
  .compact .split { margin-top: 3px; height: 4px; }
  @container (max-width: 145px) {
    .compact .values, .compact strong { font-size: 10px; }
  }
</style>
