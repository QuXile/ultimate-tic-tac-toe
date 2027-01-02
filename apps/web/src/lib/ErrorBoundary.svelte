<script lang="ts">
  import type { Snippet } from 'svelte';
  import PanelState from './PanelState.svelte';

  let { children }: { children?: Snippet } = $props();
</script>

<svelte:boundary onerror={error => console.error('对局中断', error)}>
  {@render children?.()}

  {#snippet failed()}
    <main>
      <PanelState icon="caution" title="对局中断" detail="请刷新页面重试。已保存的存档不受影响。" alert/>
    </main>
  {/snippet}
</svelte:boundary>

<style>
  main { height: 100dvh; overflow: auto; }
</style>
