<script lang="ts">
  import type { Snippet } from 'svelte';
  import { params } from './params.svelte';
  import SideDetail from './SideDetail.svelte';
  import Icon from './Icon.svelte';

  let { name, title, value, custom, summary, options, disabled, error, repair, reading, onchange, preview, children, wide = false }: {
    name: 'routing' | 'opening';
    title: string; value: string; custom: string; summary: string;
    options: readonly { value: string; label: string; disabled?: boolean }[];
    disabled: boolean; wide?: boolean; error?: string; repair?: { value: string; label: string };
    reading: boolean; onchange: (value: string) => void; preview?: Snippet; children: Snippet;
  } = $props();

  function choose(next: string) {
    onchange(next);
    if (next === 'custom') params.showDetail(name);
  }
</script>

<div class="rule-control">
  {#if error && repair && !disabled && !reading}
    <div>
      {title} <button class="minor" onclick={() => choose(repair!.value)}>{repair.label}</button>
      <span class="issue tone-note">{error}</span>
    </div>
  {:else}
    <SideDetail {name} {title} icon={name === 'opening' ? 'board' : 'route'} width={wide ? 764 : 412}>
      {#snippet trigger(props, pinned)}
        {const action = $derived(pinned ? '收起' : reading ? '查看' : '编辑')}
        <button class="entry" {...props} aria-label={action + title} {disabled}>
          <span class="key">{title}<span><Icon name={pinned ? 'chevronRight' : reading ? 'eye' : 'edit'} size={14}/>{action}</span></span>
          <span class={['tone-note num', { issue: error }]}>{error || summary}</span>
          {#if preview && !error}<span class="preview">{@render preview()}</span>{/if}
        </button>
      {/snippet}
      {@render children()}
    </SideDetail>
  {/if}
  {#if reading}
    <strong>{options.find(item => item.value === value)?.label ?? custom}</strong>
  {:else}
    <select aria-label={title} {value} {disabled} aria-invalid={!!error} onchange={event => choose(event.currentTarget.value)}>
      {#each options as item}
        <option value={item.value} disabled={item.disabled}>{item.label}</option>
      {/each}
      <option value="custom">{custom}</option>
    </select>
  {/if}
</div>

<style>
  .rule-control {
    display: grid; grid-template-columns: minmax(0, 1fr) var(--value-w);
    gap: 8px; align-items: center; container-type: inline-size;
  }
  .entry {
    display: grid; align-items: center; grid-template-columns: 1fr auto; text-align: left;
    gap: 2px 6px; min-height: 46px; background: none; padding: 3px 6px; margin-left: -6px;
    color: var(--fg); border: none; font-weight: 500;
  }
  .entry:hover:enabled, .entry[aria-expanded=true] { background: var(--accent-soft); }
  .key, .key span { display: flex; align-items: center; gap: 6px; }
  .key span { gap: 3px; color: var(--accent-strong); font-size: var(--fs-sm); white-space: nowrap; }
  .tone-note { display: block; grid-column: 1; text-wrap: pretty; font-weight: 400; }
  .preview { grid-area: 1/2/span 2; display: flex; }
  strong { justify-self: end; }
  select { width: 100%; font-size: var(--fs-sm); height: var(--control-h); }
  .issue, select[aria-invalid=true] { color: var(--danger); border-color: var(--danger); }
  @container (max-width: 350px) {
    .preview { display: none; }
    .key { gap: 4px; }
  }
</style>
