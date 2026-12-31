<script lang="ts">
  import { onMount } from 'svelte';
  import { params } from './params.svelte';

  let { name, error, dismiss }: { name: string; error: unknown; dismiss?: () => void } = $props();
  const reason = $derived(error instanceof Error ? error.message : String(error));
  const help = '请检查连接。若页面已更新，请确认进度已保存，再刷新页面。';

  // 旧页面按需加载的脚本可能已随版本更新而失效。只退出加载失败的抽屉，保留对局和光标。
  onMount(() => {
    if (!dismiss) return;
    dismiss();
    params.error(name + '加载失败。', help + '\n' + reason);
  });
</script>

{#if !dismiss}
  <div class="fallback" role="alert" title={reason}>
    <strong>{name}加载失败</strong>
    <p>{help}</p>
  </div>
{/if}

<style>
  .fallback { padding: 18px; font-size: var(--fs-sm); text-align: left; }
  strong { color: var(--danger); }
  p { color: var(--fg-2); margin: 6px 0 0; }
</style>
