<script lang="ts">
  import Icon from '../Icon.svelte';
  import { ratings } from './ratings.svelte';
  import { taskControl } from './taskState';

  let { initial = false, compact = false }: { initial?: boolean; compact?: boolean } = $props();
  const action = $derived(initial ? taskControl(ratings.paused) : taskControl(ratings.idlePaused, !!ratings.idleError));
  const actions = { pause: '暂停', resume: '继续', retry: '重试' };
  const label = $derived(actions[action] + (initial ? '分析' : '深入分析'));
</script>

<button class={{ primary: initial, compact }} aria-label={label} title={label}
  onclick={() => initial ? ratings.pause() : ratings.toggleIdle()}>
  {#key action}<Icon name={action === 'pause' ? 'pause' : 'play'} size={15}/>{/key}
  <span>{actions[action]}</span>
</button>

<style>
  button {
    display: inline-flex; align-items: center; justify-content: center; flex: none; gap: 5px;
    height: 32px; padding: 0 10px; font-size: inherit; line-height: 1; white-space: nowrap;
  }
  button:not(.primary) { color: var(--accent-strong); background: var(--accent-soft); border-color: transparent; }
  button:not(.primary):hover { border-color: var(--accent); }
  button :global(svg) { animation: icon-in var(--dur) var(--settle); }
  button.compact { height: 28px; padding-inline: 7px; }
  @container (max-width: 390px) {
    button { padding-inline: 6px; gap: 3px; }
  }
  @container (max-width: 350px) {
    button { width: 31px; padding: 0; }
    span { display: none; }
  }
</style>
