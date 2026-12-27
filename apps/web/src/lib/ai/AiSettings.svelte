<script lang="ts">
  import type { EvaluationTarget, SeatTarget } from '../params.svelte';
  import SidePanel from '../SidePanel.svelte';
  import SeatSettings from './SeatSettings.svelte';
  import EvaluationSettings from './EvaluationSettings.svelte';

  let { target }: { target: SeatTarget | EvaluationTarget } = $props();
  const title = $derived(typeof target === 'number' ? '棋手设置' : target === 'hint' ? '落子建议设置' : '评估设置');
</script>

<SidePanel panel="seat" {title}>
  {#if target === 'hint' || typeof target === 'number'}
    <SeatSettings {target}/>
  {:else}
    <EvaluationSettings {target}/>
  {/if}
</SidePanel>
