<script lang="ts">
  import { sentence } from '../uiText';
  import type { ComponentProps, Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { describeSetting, type SettingDef, type Settings, type SettingValue } from '@uttt/core';
  import Icon from '../Icon.svelte';

  let { field, values, icon, error, extra, reading = false, disabled = false, layout = 'inline', locate, onchange, children }: {
    field: SettingDef;
    values: Settings;
    icon?: ComponentProps<typeof Icon>['name'];
    error?: string;
    extra?: string;
    reading?: boolean;
    layout?: 'inline' | 'plain' | 'stacked';
    disabled?: boolean;
    locate?: Attachment<HTMLElement>;
    onchange: (value: SettingValue, settled: boolean) => void;
    children?: Snippet;
  } = $props();

  const id = $props.id();
  const value = $derived(values[field.key] ?? field.default);
  const toggle = $derived(field.type === 'bool');
  const note = $derived(describeSetting(field, values));
  const range = $derived((field.type === 'float' || field.type === 'int') && field.min !== undefined && field.max !== undefined
    ? field.min + ' – ' + field.max.toLocaleString('zh-CN') : '');
  const attrs = $derived({
    id, disabled, 'aria-invalid': !!error,
    'aria-describedby': note || extra || error || range ? id + '-note' : undefined,
  });
  let prior: SettingValue;

  function number(input: HTMLInputElement, settled: boolean) {
    if (input.value === '') {
      if (!settled) return;
      input.value = String(prior ?? value);
    }
    onchange(input.valueAsNumber, settled);
  }
</script>

<div class={['item', layout, { reading, invalid: !!error }]}>
  <div class="line" title={note || undefined}>
    {#snippet caption()}
      {#if layout === 'inline'}
        <Icon name={icon ?? (toggle ? 'check' : field.type === 'select' ? 'adjust' : 'chart')} size={17}/>
      {/if}
      <span>
        {field.label}
        {#if range && !reading}<small class="range" aria-hidden="true">范围 {range}</small>{/if}
      </span>
    {/snippet}
    {#if reading}
      <span class="caption">{@render caption()}</span>
      <strong class={['num', { off: value === false }]}>
        {toggle ? value ? '已开启' : '已关闭' : field.options?.find(o => o.value === value)?.label ?? value}
      </strong>
    {:else}
      <label class="caption" for={id}>{@render caption()}{@render children?.()}</label>
      {#if toggle}
        <input {...attrs} {@attach locate} class="toggle" type="checkbox" checked={value === true}
          onchange={event => onchange(event.currentTarget.checked, true)}/>
      {:else if field.type === 'select'}
        <select {...attrs} {@attach locate} value={value}
          onchange={event => onchange(field.options![event.currentTarget.selectedIndex]!.value, true)}>
          {#each field.options ?? [] as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      {:else}
        <input {...attrs} {@attach locate} class="num" type="number" value={String(value)}
          inputmode={field.type === 'float' ? 'decimal' : 'numeric'}
          min={field.min} max={field.max} step={field.type === 'float' ? 'any' : 1}
          onfocus={() => prior = value}
          oninput={event => number(event.currentTarget, false)}
          onchange={event => number(event.currentTarget, true)}
          onblur={event => { if (!event.currentTarget.value) number(event.currentTarget, true); }}
          onkeydown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}/>
      {/if}
    {/if}
  </div>
  {#if note || extra || error || range}
    <div id="{id}-note" class="notes">
      {#if note}<span class="sr-only">{note}</span>{/if}
      {#if range && !reading}<span class="sr-only">范围 {range}</span>{/if}
      {#if error}<span class="tone-error" role="alert">{sentence(error)}{#if layout === 'inline'}本组未生效。{/if}</span>
      {:else if extra}<span class="extra">{extra}</span>{/if}
    </div>
  {/if}
</div>

<style>
  .item { min-width: 0; }
  .line, .caption { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .line { min-height: var(--control-h); font-size: var(--fs-md); }
  .caption { flex: 1; min-height: inherit; font-weight: 500; transition: color var(--dur); }
  .caption > span { flex: 1; overflow-wrap: anywhere; }
  .caption > :global(svg), .line:focus-within .caption { color: var(--accent-strong); }
  .line:has(:enabled) label { cursor: pointer; }
  select, input[type="number"] {
    flex: none; width: min(46%, var(--value-w)); min-width: 0; min-height: var(--control-sm);
    font-size: var(--fs-sm); padding-inline: 8px; font-weight: 400;
  }
  .reading .caption, .off { color: var(--fg-2); font-weight: 450; }
  strong { font-size: var(--fs-sm); font-weight: 600; max-width: 48%; text-align: right; overflow-wrap: anywhere; }
  .stacked .line { display: grid; min-height: 0; gap: 6px; font-size: var(--fs-sm); }
  .stacked :is(.caption, label) { color: var(--fg-2); }
  .stacked strong { max-width: 100%; text-align: left; }
  .stacked select { width: 100%; min-height: var(--control-h); }
  .invalid :is(input, select) { border-color: var(--danger); color: var(--danger); }
  :disabled { opacity: .5; cursor: not-allowed; }
  .notes { display: grid; font-size: var(--fs-xs); overflow-wrap: anywhere; }
  .caption > span:has(.range) { line-height: 1.25; }
  .range {
    display: block; color: var(--fg-3); font-size: var(--fs-xs); font-weight: 400;
    animation: appear var(--quick) var(--ease);
  }
  .item:not(:focus-within, .invalid) .range { display: none; }
  .extra { color: var(--fg-2); }
  @container (max-width: 350px) {
    .line, .caption { gap: 6px; }
    select, input[type="number"] { padding-inline: 5px; }
  }
  @media (pointer: coarse) {
    select, input[type="number"] { min-height: var(--control-h); }
    input[type="number"] { font-size: 16px; }
  }
</style>
