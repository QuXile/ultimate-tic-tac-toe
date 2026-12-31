<script lang="ts">
  import { untrack, type Snippet } from 'svelte';

  let { leftLabel, rightLabel, left, right, wideLeft = false, startRight = false }: {
    leftLabel: string; rightLabel: string; left: Snippet; right: Snippet;
    wideLeft?: boolean; startRight?: boolean;
  } = $props();

  // 以面板可用宽度切换布局。任务开始或结束时不改变用户正在查看的一栏。
  const id = $props.id();
  let selected = $state(untrack(() => startRight ? 1 : 0));
</script>

<div class="pair">
  <div class="segments" role="group" aria-label="切换内容" style:--slot={selected}>
    {#each [leftLabel, rightLabel] as label, i}
      <label>
        <input type="radio" name={id} value={i} bind:group={selected} aria-controls={id + '-' + i}/>
        <span>{label}</span>
      </label>
    {/each}
  </div>
  <div class={['columns', { wideLeft }]}>
    <div class={['pane', { inactive: selected !== 0 }]} id={id + '-0'}>{@render left()}</div>
    <div class={['pane', { inactive: selected !== 1 }]} id={id + '-1'}>{@render right()}</div>
  </div>
</div>

<style>
  .pair { container: detail-pair / inline-size; }
  .segments { display: none; }
  .columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px; }
  .columns.wideLeft { grid-template-columns: minmax(0, 54fr) minmax(0, 46fr); }
  .pane { display: flex; flex-direction: column; min-width: 0; position: relative; }
  .pane + .pane::before { content: ''; position: absolute; inset: 0 auto 0 -16px; border-left: 1px solid var(--line); }
  @container detail-pair (width < 592px) {
    .columns { display: flex; flex-direction: column; }
    .pane + .pane::before, .inactive { display: none; }
    .segments { display: flex; margin-bottom: 14px; }
  }
</style>
