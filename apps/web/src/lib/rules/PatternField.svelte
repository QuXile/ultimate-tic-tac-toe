<script lang="ts">
  import type { Snippet } from 'svelte';
  import SideDetail from '../SideDetail.svelte';
  import Icon from '../Icon.svelte';

  let { name, title, summary, disabled, error, repair, reading, controls, preview, children, wide = false }: {
    name: 'routing' | 'opening';
    title: string; summary: string; disabled: boolean; reading: boolean; wide?: boolean; error?: string;
    repair?: { label: string; apply: () => void };
    controls: Snippet; preview?: Snippet; children: Snippet;
  } = $props();
</script>

<div class={['rule-control', name]}>
  {#if error && repair && !disabled && !reading}
    <div>
      {title} <button class="minor" onclick={repair.apply}>{repair.label}</button>
      <span class="issue tone-note">{error}</span>
    </div>
  {:else}
    <SideDetail {name} {title} icon={name === 'opening' ? 'board' : 'route'} width={wide ? 764 : 412}>
      {#snippet trigger(props, pinned)}
        {const action = $derived(pinned ? '取消固定' : reading ? '查看' : '编辑')}
        <button class="entry" {...props} aria-label={action + title} title={action + title} {disabled}>
          <span class="key">{title}<Icon name={pinned ? 'pin' : reading ? 'eye' : 'edit'} size={14}/><span>{action}</span></span>
          {#if error || summary}<span class={['tone-note num', { issue: error }]}>{error || summary}</span>{/if}
          {#if preview && !error}<span class="preview">{@render preview()}</span>{/if}
        </button>
      {/snippet}
      {@render children()}
    </SideDetail>
  {/if}
  <div class="controls">{@render controls()}</div>
</div>

<style>
  .rule-control {
    display: grid; grid-template-columns: minmax(0, 1fr) var(--value-w);
    gap: 8px; align-items: center; container-type: inline-size;
  }
  .opening { grid-template-columns: minmax(0, 1fr) min(52%, 188px); }
  .controls { display: flex; justify-content: flex-end; gap: 6px; align-items: center; }
  .controls :global(select) { width: 100%; min-width: 0; height: var(--control-h); font-size: var(--fs-sm); }
  .entry {
    display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) auto; text-align: left;
    gap: 2px 6px; min-height: var(--control-h); background: none; padding: 3px 6px; margin-left: -6px;
    color: var(--fg); border: none; font-weight: 500;
  }
  .key { display: flex; align-items: center; gap: 3px; }
  .key :global(svg) { color: var(--accent-strong); margin-left: 3px; }
  .key span { color: var(--accent-strong); font-size: var(--fs-sm); white-space: nowrap; }
  .tone-note { display: block; grid-column: 1; text-wrap: pretty; font-weight: 400; }
  .preview { grid-area: 1/2/span 2; display: flex; }
  .issue, .controls :global(select[aria-invalid=true]) { color: var(--danger); border-color: var(--danger); }
  @container (max-width: 408px) { .preview { display: none; } }
  @container (max-width: 322px) {
    .opening .controls { display: grid; grid-template-columns: 1fr; gap: 4px; }
  }
  @container (max-width: 350px) {
    .key span { display: none; }
  }
</style>
