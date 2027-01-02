<script lang="ts">
  import Icon from '../Icon.svelte';
  import { prefs } from '../prefs.svelte';
  import { blindSpotsEnabled, resultNames, type Solved } from './marks';
  import RatingMark from './RatingMark.svelte';
  import ResultMark from './ResultMark.svelte';
  import type { ReviewKey } from './reviewList';

  let { kind, size = 17 }: { kind: ReviewKey; size?: number } = $props();

  function isResult(key: ReviewKey): key is Solved {
    return key in resultNames;
  }
</script>

{#if kind === 'key'}<Icon name="hint" {size}/>
{:else if kind === 'lostWin'}<Icon name="trophy" {size}/>
{:else if kind === 'lostDraw'}<Icon name="balance" {size}/>
{:else if kind === 'conflict'}
  {#if blindSpotsEnabled(prefs.rating)}<RatingMark grade="blind" {size}/>{:else}<Icon name="swap" {size}/>{/if}
{:else if kind === 'note'}<Icon name="note" {size}/>
{:else if kind === 'missing'}<Icon name="clock" {size}/>
{:else if kind === 'fastest' || kind === 'longest'}
  <ResultMark result={kind === 'fastest' ? 'win' : 'loss'} tempo={kind} {size}/>
{:else if isResult(kind)}<ResultMark result={kind} {size}/>
{:else}<RatingMark grade={kind} {size}/>{/if}
