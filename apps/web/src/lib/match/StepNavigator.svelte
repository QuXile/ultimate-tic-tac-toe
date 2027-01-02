<script lang="ts">
  import type { Snippet } from 'svelte';
  import { stepInputValue } from '../settings/format';
  import Icon from '../Icon.svelte';

  let { value, max, drag = $bindable(null), label, detail = '', previous, next, onselect, track, marks, extra }: {
    value: number; max: number; drag?: number | null; label: string; detail?: string;
    marks?: readonly number[];
    previous: string; next: string; onselect: (step: number) => void; track: Snippet; extra?: Snippet;
  } = $props();

  const shown = $derived(drag ?? value);
  const text = $derived('第 ' + shown + ' 步，共 ' + max + ' 步' + (detail ? '，' + detail : '') +
    (marks?.includes(shown) ? '，符合筛选' : ''));
  let pointer: number | undefined;
  let draft = $state<string>();

  // 拖动期间只换棋盘。原生滑块的方向键和辅助技术没有按下的指针，逐步确认。
  function begin(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || !max) return;
    pointer = event.pointerId;
    drag = value;
  }

  function slide(input: HTMLInputElement) {
    if (pointer === undefined) onselect(input.valueAsNumber);
    else if (drag !== null) drag = input.valueAsNumber;
    else input.value = String(value); // 已按 Esc，忽略这次手势的后续移动
  }

  function finish(event: PointerEvent) {
    if (pointer !== event.pointerId) return;
    pointer = undefined;
    const step = drag;
    drag = null;
    if (event.type === 'pointerup' && step !== null && step !== value && step <= max) onselect(step);
  }

  function cancelDrag() {
    pointer = undefined;
    drag = null;
  }

  function commit(input: HTMLInputElement) {
    const step = stepInputValue(draft ?? '');
    draft = undefined;
    if (step !== null) onselect(Math.min(max, Math.max(0, step)));
    input.value = String(value);
  }
</script>

<svelte:window onpointerup={finish} onpointercancel={finish} onblur={cancelDrag}/>

<div class="navigator num">
  <button class="minor" type="button" disabled={value <= 0} aria-label={previous} onclick={() => onselect(value - 1)}>
    <Icon name="chevronLeft"/>
  </button>
  <div class="track-wrap">
    <div class="track" aria-hidden="true">
      {@render track()}
      {#if max && marks?.length}
        <svg viewBox="0 0 {max} 1" preserveAspectRatio="none">
          <path d={marks.map(n => 'M' + n + ' 0v1').join('')} vector-effect="non-scaling-stroke"/>
        </svg>
      {/if}
    </div>
    {#if max && drag === null}
      {#key value}
        <span class="arrival" aria-hidden="true" style:--fraction={value / max}></span>
      {/key}
    {/if}
    <input type="range" min="0" max={Math.max(1, max)} step="1" value={shown} disabled={max <= 0}
      aria-label={label} aria-valuetext={text} onpointerdown={begin} oninput={e => slide(e.currentTarget)}
      onkeydown={e => {
        if (e.key === 'Escape' && drag !== null) {
          e.preventDefault();
          e.stopPropagation();
          drag = null;
        }
      }}/>
  </div>
  <button class="minor" type="button" disabled={value >= max} aria-label={next} onclick={() => onselect(value + 1)}>
    <Icon name="chevronRight"/>
  </button>
  {@render extra?.()}
  <div class="stepper">
    <input class="num" type="number" min="0" {max} step="1" disabled={max <= 0}
      value={draft ?? shown} aria-label={label} oninput={e => draft = e.currentTarget.value}
      onchange={e => commit(e.currentTarget)}
      onkeydown={e => {
        if (e.isComposing) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          draft = undefined;
          e.currentTarget.value = String(value);
          e.currentTarget.blur();
        } else if (e.key === 'Enter') e.currentTarget.blur();
      }}
      onblur={e => commit(e.currentTarget)}/>
    <span aria-hidden="true">/ {max}</span>
    <span class="sr-only" role="status">{text}。</span>
  </div>
</div>

<style>
  .navigator, .stepper { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .navigator { flex: 1; }
  .minor { padding: 0; width: 30px; height: 32px; justify-content: center; color: var(--fg-2); }
  .minor:hover:not(:disabled) { color: var(--accent-strong); }
  .minor :global(svg) { transition: scale var(--quick) var(--settle); }
  .minor:enabled:active :global(svg) { scale: .84; }
  .track-wrap { position: relative; display: grid; align-items: center; min-width: 0; flex: 1; }
  .track {
    position: absolute; inset-inline: 6px; height: 4px; display: flex; border-radius: 2px;
    background: var(--track-bg); overflow: hidden; pointer-events: none;
  }
  .track svg {
    position: absolute; inset: 0; width: 100%; height: 100%; stroke: var(--cell-last-ring); stroke-width: 3;
    animation: appear var(--dur) var(--ease);
  }
  .arrival {
    position: absolute; pointer-events: none; width: 14px; height: 14px; left: calc((100% - 14px) * var(--fraction));
    background: var(--track-dot); border-radius: 50%; opacity: 0;
    animation: arrive var(--emphasis) var(--settle);
  }
  @keyframes arrive { from { opacity: .4; } to { scale: 2; } }
  .track-wrap input {
    position: relative; width: 100%; min-width: 0; height: 30px; margin: 0;
    appearance: none; background: transparent; cursor: pointer; touch-action: pan-y;
  }
  .track-wrap input:disabled { visibility: hidden; }
  .track-wrap input::-webkit-slider-thumb {
    appearance: none; width: 14px; height: 14px; border-radius: 50%;
    background: var(--track-dot); border: 2px solid var(--surface);
    box-shadow: var(--handle-ring, 0 0 0 1px var(--line-strong)); transform: scale(var(--handle-scale, 1));
    transition: transform var(--dur) var(--settle), box-shadow var(--dur);
  }
  .track-wrap input::-moz-range-thumb {
    width: 10px; height: 10px; border-radius: 50%;
    background: var(--track-dot); border: 2px solid var(--surface);
    box-shadow: var(--handle-ring, 0 0 0 1px var(--line-strong)); transform: scale(var(--handle-scale, 1));
    transition: transform var(--dur) var(--settle), box-shadow var(--dur);
  }
  .track-wrap input:enabled:is(:hover, :active) {
    --handle-scale: 1.15;
    --handle-ring: 0 0 0 3px color-mix(in srgb, var(--track-dot) 18%, transparent);
  }
  .stepper { margin-left: 6px; gap: 7px; color: var(--fg-3); white-space: nowrap; font-size: var(--fs-sm); }
  .stepper > span[aria-hidden] { min-width: 4.2ch; }
  .stepper input {
    width: 42px; height: 30px; padding: 0; appearance: textfield;
    text-align: center; color: var(--fg); font-weight: 600; border-color: var(--line);
  }
  .stepper input::-webkit-outer-spin-button, .stepper input::-webkit-inner-spin-button { appearance: none; margin: 0; }
  @container (max-width: 390px) {
    .navigator { gap: 2px; }
    .minor { width: 27px; }
    .stepper { margin-left: 3px; gap: 4px; }
    .stepper input { width: 36px; }
  }
</style>
