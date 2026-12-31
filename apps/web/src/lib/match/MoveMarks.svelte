<script lang="ts">
  import type { Assessment } from '@uttt/core';
  import { prefs } from '../prefs.svelte';
  import { ratings } from '../ai/ratings.svelte';
  import { MARK_GAP, pairSize, visibleMarks } from './marks';
  import MissingMark from './MissingMark.svelte';
  import RatingMark from './RatingMark.svelte';
  import ResultMark from './ResultMark.svelte';

  let { entry, step, size = 19, available = Infinity }: {
    entry: Assessment; step: number; size?: number; available?: number;
  } = $props();
  const pair = $derived(pairSize(size, available));
  const mark = $derived(visibleMarks(entry, prefs.rating, !pair));
  const side = $derived(mark.ai && mark.result ? pair : size);
</script>

{#if mark.ai || mark.result}
  <span class="marks" aria-hidden="true" style:gap="{MARK_GAP}px">
    {#if mark.ai === 'missing'}<MissingMark size={side} active={ratings.estimating(step)}/>
    {:else if mark.ai}<RatingMark grade={mark.ai} size={side}/>{/if}
    {#if mark.result}
      <ResultMark result={mark.result} size={side} tempo={mark.tempo}/>
    {/if}
  </span>
{/if}

<style>
  .marks { display: inline-flex; align-items: center; vertical-align: middle; flex: none; }
</style>
