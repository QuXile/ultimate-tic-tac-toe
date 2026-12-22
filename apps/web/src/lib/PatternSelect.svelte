<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  let { title, value, custom, summary, options, expanded = $bindable(), disabled, error, repair, reading, onchange, preview }: {
    title: string;
    value: string;
    custom: string;
    summary: string;
    options: readonly { value: string; label: string; disabled?: boolean }[];
    expanded: boolean;
    disabled: boolean;
    error?: string;
    repair?: { value: string; label: string };
    reading: boolean;
    onchange: (value: string) => void;
    preview?: Snippet;
  } = $props();

  const id = $props.id();
  const action = $derived(expanded ? '收起' : '编辑');
  function choose(next: string) {
    expanded = next === 'custom';
    onchange(next);
  }
</script>

<div class="rule-control">
  <div class="key">
    {#if reading}
      <span>{title}</span>
    {:else}
      <label for={id}>{title}</label>
      {#if error && repair && !disabled}
        <button class="minor" onclick={() => choose(repair!.value)}>{repair.label}</button>
      {:else if !disabled}
        <button class="minor" aria-label={action + title} title={action + title}
          aria-expanded={expanded} onclick={() => expanded = !expanded}>
          <Icon name="down" size={14}/>{action}
        </button>
      {/if}
    {/if}
  </div>
  {#if reading}
    <strong>{options.find(item => item.value === value)?.label ?? custom}</strong>
  {:else}
    <select {id} {value} {disabled} aria-invalid={!!error} onchange={event => choose(event.currentTarget.value)}>
      {#each options as item}
        <option value={item.value} disabled={item.disabled}>{item.label}</option>
      {/each}
      <option value="custom">{custom}</option>
    </select>
  {/if}
  {#if error || summary}<span class={['tone-note num', { issue: !!error }]} role="status">{error || summary}</span>{/if}
  {#if preview && !expanded && !reading && !error}
    <div class="preview">{@render preview()}</div>
  {/if}
</div>

<style>
  .rule-control {
    display: grid; grid-template-columns: minmax(0, 1fr) auto var(--value-w);
    align-items: center; gap: 2px 6px; container-type: inline-size;
  }
  .key { display: flex; align-items: center; gap: 6px; color: var(--fg-2); min-height: 24px; }
  label { color: var(--fg); font-weight: 500; cursor: pointer; min-width: 5em; }
  .minor { min-height: inherit; padding: 2px 4px; }
  .minor[aria-expanded=true] { background: var(--accent-soft); }
  strong, select { grid-area: 1 / 3 / span 2; }
  strong { justify-self: end; }
  select { width: 100%; font-size: var(--fs-sm); height: var(--control-h); }
  .tone-note { grid-column: 1; text-wrap: pretty; }
  .issue, select[aria-invalid=true] { color: var(--danger); border-color: var(--danger); }
  .preview { grid-area: 1 / 2 / span 2; margin-right: 8px; }
  @container (max-width: 350px) {
    .preview { display: none; }
    .key { gap: 2px; }
  }
  @media (pointer: coarse) {
    .key { min-height: 30px; }
  }
</style>
