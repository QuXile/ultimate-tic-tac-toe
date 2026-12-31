<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import type { Detail } from '../params.svelte';
  import Icon from '../Icon.svelte';
  import SideDetail from '../SideDetail.svelte';

  let { name, title, icon, summary, quick, children, warning = false, width = 412 }: {
    name: Detail; title: string; icon: ComponentProps<typeof Icon>['name']; summary: string;
    quick?: Snippet; children: Snippet; warning?: boolean; width?: number;
  } = $props();
</script>

<div class="setting-row">
  <SideDetail {name} {title} {icon} {width}>
    {#snippet trigger(props)}
      <button {...props} aria-label={summary ? title + '，' + summary : title}>
        <span class="glyph"><Icon name={icon} size={17}/></span>
        <span class="text">
          <strong>{title}</strong>
          {#if summary}<small class={{ warning }} title={summary}>{summary}</small>{/if}
        </span>
        <Icon name="chevronLeft" size={15}/>
      </button>
    {/snippet}
    <div class="detail">{@render children()}</div>
  </SideDetail>
  {@render quick?.()}
</div>

<style>
  .setting-row { display: flex; align-items: center; gap: 12px; min-width: 0; }
  button {
    display: flex; align-items: center; text-align: left; min-width: 0; gap: 10px; flex: 1;
    margin-inline-start: -5px; padding: 9px 5px; border: 0; background: none; font-weight: 400;
  }
  .glyph { color: var(--accent-strong); flex: none; display: flex; }
  .text { display: grid; min-width: 0; flex: 1; gap: 2px; }
  strong { color: var(--fg); font-size: var(--fs-md); font-weight: 550; }
  small {
    font-size: var(--fs-xs); color: var(--fg-2); white-space: normal; overflow-wrap: anywhere; transition: color var(--dur);
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
  }
  .warning { color: var(--danger); }
  .detail { display: grid; min-width: 0; grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); }
  @container (max-width: 350px) {
    button { gap: 6px; }
    .setting-row { gap: 9px; }
  }
  .detail :global(.section-note) { font-size: var(--fs-xs); color: var(--fg-2); }
  .detail :global(.section-note + .section-note) { margin-top: -6px; }
</style>
