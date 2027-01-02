<script lang="ts">
  import type { Assessment } from '@uttt/core';
  import { prefs } from '../prefs.svelte';
  import RatingMark from './RatingMark.svelte';
  import { specialEvidence } from './ratingText';

  let { entry, choices, label }: {
    entry: Assessment; choices: readonly Assessment[]; label: (id: number) => string;
  } = $props();
  const evidence = $derived(specialEvidence(entry, choices, label, prefs.rating));
</script>

{#if evidence}
  <div class="evidence num">
    <strong><RatingMark grade={evidence.symbol} size={16}/>{evidence.title}</strong>
    {#each evidence.rows as row}
      <span>{row.stage}</span><b>{row.value}</b><span>{row.detail}</span>
    {/each}
  </div>
{/if}

<style>
  .evidence {
    display: grid; grid-template-columns: auto auto minmax(0, 1fr); align-items: baseline; gap: 3px 10px;
    background: var(--surface-2); color: var(--fg-2); font-size: var(--fs-xs); line-height: 1.5;
    padding: 8px 10px; margin-top: 8px; border-radius: var(--r-sm); text-wrap: pretty;
  }
  strong { display: flex; grid-column: 1 / -1; align-items: center; gap: 6px; margin-bottom: 2px; font-size: var(--fs-sm); }
  strong, b { color: var(--fg); font-weight: 600; }
  b { text-align: right; }
</style>
