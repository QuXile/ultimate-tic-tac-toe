<script lang="ts">
  let { state }: { state: string } = $props();
</script>

{#if state !== 'off'}
  <i class={state} aria-hidden="true"></i>
{/if}

<style>
  i {
    display: block; width: 7px; height: 7px; flex: none; border-radius: 50%;
    color: var(--accent); background: currentColor;
    transition: color var(--quick), background-color var(--quick), box-shadow var(--dur);
  }
  .busy {
    box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 14%, transparent);
    animation: signal-on var(--emphasis) var(--settle);
  }
  .waiting { background: transparent; border: 1.5px solid var(--fg-3); }
  .paused { background: transparent; border-inline: 2px solid var(--fg-3); border-radius: 0; }
  .error { color: var(--danger); }
  @keyframes signal-on {
    from { scale: .8; }
    45% { scale: 1.18; }
  }
</style>
