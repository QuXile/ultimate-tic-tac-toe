<script lang="ts">
  import type { Snippet } from 'svelte';

  let { children }: { children?: Snippet } = $props();
</script>

<svelte:boundary>
  {@render children?.()}

  {#snippet failed(error: unknown)}
    <div class="error-boundary" role="alert">
      <h2>对局中断</h2>

      <p class="tone-error" title={error instanceof Error ? error.message : String(error)}>
        请刷新页面重试。
      </p>
      <p class="muted">已保存的存档不受影响。</p>
    </div>
  {/snippet}
</svelte:boundary>
