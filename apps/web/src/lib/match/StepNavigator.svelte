<script lang="ts">
  import type { Snippet } from 'svelte';
  import { stepInputValue } from '../settings/format';
  import Icon from '../Icon.svelte';

  let { value, max, min = 0, label, detail = '', title, previous, next, onselect, onpreview, track, extra }: {
    value: number; max: number; min?: number; label: string; detail?: string; title?: string;
    previous: string; next: string; onselect: (step: number) => void; onpreview?: (step: number) => void; track: Snippet; extra?: Snippet;
  } = $props();

  const text = $derived('第 ' + value + ' 步，共 ' + max + ' 步' + (detail ? '，' + detail : ''));
  function type(raw: string) {
    const step = stepInputValue(raw);
    if (step !== null) onselect(Math.min(max, Math.max(min, step)));
  }
</script>

<div class="navigator num">
  <button class="minor" type="button" disabled={value <= min} aria-label={previous} onclick={() => onselect(value - 1)}>
    <Icon name="chevronLeft"/>
  </button>
  <div class="track-wrap">
    <div class="track" aria-hidden="true">{@render track()}</div>
    <input type="range" {min} max={Math.max(min + 1, max)} step="1" {value} disabled={max <= min}
      aria-label={label} aria-valuetext={text} {title} oninput={e => (onpreview ?? onselect)(e.currentTarget.valueAsNumber)}
      onchange={e => { if (onpreview) onselect(e.currentTarget.valueAsNumber); }}/>
  </div>
  <button class="minor" type="button" disabled={value >= max} aria-label={next} onclick={() => onselect(value + 1)}>
    <Icon name="chevronRight"/>
  </button>
  {@render extra?.()}
  <div class="stepper">
    <input class="num" type="number" {min} {max} step="1" disabled={max <= min}
      {value} aria-label={label} oninput={e => type(e.currentTarget.value)}
      onkeydown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onblur={e => e.currentTarget.value = String(value)}/>
    <span aria-hidden="true">/ {max}</span>
    <span class="sr-only" role="status">{text}。</span>
  </div>
</div>

<style>
  .navigator, .stepper { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .navigator { flex: 1; }
  .minor { padding: 0; width: 30px; height: 32px; justify-content: center; color: var(--fg-2); }
  .minor:hover:not(:disabled) { color: var(--accent-strong); }
  .track-wrap { position: relative; display: grid; align-items: center; min-width: 0; flex: 1; }
  .track {
    position: absolute; inset-inline: 6px; height: 4px; display: flex; border-radius: 2px;
    background: var(--track-bg); overflow: hidden; pointer-events: none;
  }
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
