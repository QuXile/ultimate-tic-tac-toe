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
  }
  .busy { animation: pulse 1.5s ease-in-out infinite; }
  .waiting { background: transparent; border: 1.5px solid var(--fg-3); }
  .paused { background: transparent; border-inline: 2px solid var(--fg-3); border-radius: 0; width: 6px; }
  .error { color: var(--danger); }
  @keyframes pulse {
    0%, 100% { opacity: .48; }
    50% { opacity: 1; box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 14%, transparent); }
  }
  @media (prefers-reduced-motion: reduce) { .busy { animation: none; } }
</style>
