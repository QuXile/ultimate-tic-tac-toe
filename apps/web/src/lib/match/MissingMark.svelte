<script lang="ts">
  let { size = 19, active = false }: {
    size?: number; active?: boolean;
  } = $props();
</script>

<svg class={{ active }} aria-hidden="true" width={size} height={size} viewBox="0 0 24 24">
  <rect x="1" y="1" width="22" height="22" rx="5"
    fill="var(--surface)" stroke="currentColor" stroke-width="1.8"
    stroke-linecap="round" pathLength="100" stroke-dasharray="6.5 6" stroke-dashoffset="3.25"/>
  <g fill="currentColor">
    <circle cx="6.4" cy="12" r="1.75"/>
    <circle cx="12" cy="12" r="1.75"/>
    <circle cx="17.6" cy="12" r="1.75"/>
  </g>
</svg>

<style>
  svg { display: block; flex: none; color: var(--fg-3); }
  @media (prefers-reduced-motion: no-preference) {
    .active circle { animation: pulse 1.15s ease-in-out infinite; }
    .active circle:nth-child(2) { animation-delay: .14s; }
    .active circle:nth-child(3) { animation-delay: .28s; }
  }
  @keyframes pulse { 0%, 65%, 100% { opacity: 1; } 32% { opacity: .22; } }
</style>
