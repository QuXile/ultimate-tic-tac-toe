<script lang="ts">
  import type { Snippet } from 'svelte';
  import { reveal } from './motion';
  import { params } from './params.svelte';

  let { topic, remember = false, body = $bindable(), children }: {
    topic?: string | number;
    remember?: boolean;
    body?: HTMLDivElement;
    children: Snippet;
  } = $props();
</script>

{#key topic}
  <div class="body scroll-y" bind:this={body} in:reveal
    onscroll={event => { if (remember) params.panelScroll = event.currentTarget.scrollTop; }}>
    {@render children()}
  </div>
{/key}

<style>
  .body { position: relative; flex: 1; }
  .body > :global(.block[tabindex="-1"]:focus) { outline: none; }
  .body > :global(.block:focus .block-title) { color: var(--accent-strong); }
  .body > :global(.block:focus .section-head) { animation: locate 600ms var(--ease); }
  @keyframes locate {
    from { background: var(--accent-soft); box-shadow: 0 0 0 5px var(--accent-soft); }
  }
  .body:has(> :global(.block)) { overflow-anchor: none; }
  .body > :global(.block) {
    margin-left: var(--panel-x); width: min(100cqi - 2 * var(--panel-x), 100% - var(--panel-x) - 5px);
    padding-block: var(--panel-y);
  }
  @media (max-height: 360px) {
    .body { flex-basis: auto; min-height: 84px; }
  }
</style>
