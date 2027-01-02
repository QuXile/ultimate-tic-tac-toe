<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fairness, heatmap } from '../ai/fairness';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import Icon from '../Icon.svelte';

  let { scope, enabled, retry, children }: {
    scope: 'fairness' | 'heatmap'; enabled: boolean; retry: () => void; children: Snippet;
  } = $props();

  const task = $derived(scope === 'fairness' ? fairness : heatmap);
  const title = $derived(scope === 'fairness' ? '当前评估' : '首步热力图');
  const paused = $derived(params.openingPaused[scope]);
</script>

<div class="toolbar">
  <div class="label">{@render children()}</div>
  {#if enabled}
    {#if $task.error}
      <button class="minor" aria-label={'重试' + title} onclick={retry}><Icon name="reset" size={14}/>重试</button>
    {:else if $task.state === 'complete'}
      <b><Icon name="check" size={14}/>已完成</b>
    {:else}
      <button class="minor" aria-label={(paused ? '继续' : '暂停') + title}
        onclick={() => params.openingPaused[scope] = !paused}>
        <Icon name={paused ? 'play' : 'pause'} size={14}/>{paused ? '继续' : '暂停'}
      </button>
    {/if}
  {/if}
  {#if game.room.ratesAllowed}
    <button class="minor" aria-label={title + '设置'} title={title + '设置'}
      onclick={() => params.showSettings('evaluation', `${scope}Settings`)}><Icon name="adjust" size={16}/></button>
  {/if}
</div>

<style>
  .toolbar, .label, b { display: flex; align-items: center; gap: var(--sp-2); }
  .toolbar { min-height: 30px; margin-block: -4px; font-size: var(--fs-xs); color: var(--fg-2); }
  .label { flex: 1; min-width: 0; }
  .label :global(strong) { color: var(--fg); font-size: var(--fs-sm); }
  .label :global(span), button, b { flex: none; }
  button { min-height: 30px; }
  button:last-child { width: 30px; justify-content: center; }
  b { color: var(--accent-strong); gap: 3px; font-weight: 500; }
  @container (max-width: 355px) {
    .toolbar, .label { gap: var(--sp-1); }
  }
</style>
