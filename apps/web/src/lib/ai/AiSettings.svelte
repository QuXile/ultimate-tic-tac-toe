<script lang="ts">
  import { params, type AiTarget } from '../params.svelte';
  import { reveal } from '../motion';
  import SidePanel from '../SidePanel.svelte';
  import SeatSettings from './SeatSettings.svelte';
  import EvaluationSettings from './EvaluationSettings.svelte';
  import { sections } from './copy';

  let { target }: { target: AiTarget } = $props();
  const index = $derived(sections.findIndex(item => item.id === target));
</script>

<SidePanel panel="seat" title={typeof target === 'number' ? '棋手设置' : '评估设置'}>
  {#if typeof target !== 'number'}
    <div class="scope" in:reveal role="group" aria-label="评估对象" style:--slot={index} style:--count={sections.length}>
      {#each sections as item}
        <button aria-pressed={target === item.id} aria-label={item.title} onclick={() => params.editAi(item.id)}>
          {item.title}
        </button>
      {/each}
    </div>
  {/if}
  {#key target}
    <div class="content" in:reveal>
      {#if typeof target === 'number'}<SeatSettings {target}/>{:else}<EvaluationSettings {target}/>{/if}
    </div>
  {/key}
</SidePanel>

<style>
  .content { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .scope {
    position: relative; flex: none; display: flex; padding-inline: var(--panel-x);
    border-bottom: 1px solid var(--line);
  }
  .scope::after {
    content: ''; position: absolute; bottom: 0; left: var(--panel-x); width: calc((100% - 2 * var(--panel-x)) / var(--count));
    height: 2px; background: var(--accent); pointer-events: none;
    transform: translateX(calc(var(--slot) * 100%)); transition: transform var(--reveal) var(--settle);
  }
  .scope button {
    display: flex; justify-content: center; align-items: center; flex: 1; min-width: 0;
    background: none; border: 0; border-radius: 0; min-height: 41px; padding: 4px 0;
    color: var(--fg-2); font-size: var(--fs-sm); white-space: nowrap;
  }
  .scope button:hover, .scope button[aria-pressed=true] { color: var(--accent-strong); }
  .scope button[aria-pressed=true] { font-weight: 600; }
  @media (max-height: 395px) {
    .scope button { min-height: 33px; }
  }
  @container (max-width: 410px) {
    .scope button { font-size: 12px; }
  }
  @container (max-width: 325px) { .scope { --panel-x: 6px; } }
</style>
