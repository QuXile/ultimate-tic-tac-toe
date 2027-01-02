<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  let { icon, title, detail, alert = false, compact = false, children }: {
    icon: ComponentProps<typeof Icon>['name'];
    title: string;
    detail?: string;
    alert?: boolean;
    compact?: boolean;
    children?: Snippet;
  } = $props();
</script>

<div class={['state', { compact, alert }]} role={alert ? 'alert' : undefined}>
  <span class="symbol"><Icon name={icon} size={compact ? 21 : 26}/></span>
  <strong>{title}</strong>
  {#if detail}<p>{detail}</p>{/if}
  {#if children}<div class="actions">{@render children()}</div>{/if}
</div>

<style>
  .state {
    display: flex; flex-direction: column; align-items: center; justify-content: safe center;
    gap: var(--sp-2); min-width: 0; min-height: 100%; padding: var(--panel-y) var(--sp-3);
    color: var(--fg-2); text-align: center; font-size: var(--fs-sm); text-wrap: balance;
    overflow-wrap: anywhere; animation: appear var(--dur) var(--ease);
  }
  .symbol {
    display: grid; place-items: center; flex: none; width: 52px; height: 52px;
    color: var(--fg-3); background: var(--surface-2); border-radius: 50%; margin-bottom: 3px;
  }
  strong { font-size: var(--fs-title); color: var(--fg); font-weight: 650; }
  p { max-width: 29em; margin: 0; }
  .alert .symbol { background: var(--danger-soft); color: var(--danger); }
  .alert strong { color: var(--danger); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); justify-content: center; }
  .actions :global(button) { font-size: var(--fs-sm); min-height: var(--control-sm); }
  .compact { padding: var(--sp-2); gap: var(--sp-1); }
  .compact .symbol { background: transparent; width: auto; height: auto; }
  .compact strong { color: var(--fg-2); font-size: var(--fs-sm); font-weight: 550; }
  .compact p { font-size: var(--fs-xs); }
  @container (height < 180px) {
    .state { padding-block: 6px; gap: var(--sp-1); }
    .symbol { display: none; }
  }
</style>
