<script lang="ts">
  import { onMount } from 'svelte';
  import PanelState from './PanelState.svelte';
  import { params } from './params.svelte';

  let { name, error, dismiss }: { name: string; error: unknown; dismiss?: () => void } = $props();
  const title = $derived(name + '加载失败');
  const help = '请检查连接，确认进度已保存后再刷新。';

  // 旧页面按需加载的脚本可能已失效。只退出加载失败的抽屉，保留对局和光标。
  onMount(() => {
    console.error(title, error);
    if (!dismiss) return;
    dismiss();
    params.warn(title, help);
  });
</script>

{#if !dismiss}
  <PanelState icon="caution" {title} detail={help} alert/>
{/if}
