<script lang="ts">
  import Icon from '../Icon.svelte';
  let { locked = false, label }: { locked?: boolean; label: string } = $props();
</script>

<span class={{ locked }}>
  <Icon name={locked ? 'lock' : 'edit'} size={13}/>{label}
</span>

<style>
  span {
    display: inline-flex; gap: 5px; align-items: center; padding: 3px 7px; border-radius: var(--r-sm);
    background: var(--accent-soft); color: var(--accent-strong); white-space: nowrap; font-size: var(--fs-xs); font-weight: 550;
  }
  .locked { background: var(--surface-3); color: var(--fg-2); }
</style>
