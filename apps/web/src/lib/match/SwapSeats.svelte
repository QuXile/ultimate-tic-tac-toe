<script lang="ts">
  import { game } from '../game.svelte';
  import Icon from '../Icon.svelte';
</script>

{#if !game.shared || game.room.mayPropose}
  <button class="swap" disabled={!game.canSwap} onclick={() => game.swapSeats()}
    title={game.reviewing || game.speculating ? '回到对局末尾后可交换' : game.room.opponent
      ? '申请换边，相关棋手同意后生效' : '互换棋手和 AI 参数，棋盘和历史落子不变'}>
    <Icon name="swap" size={15}/>交换双方
  </button>
{/if}

<style>
  .swap {
    display: flex; align-items: center; gap: 4px; padding: 4px 6px; margin-block: -4px; white-space: nowrap;
    border: 0; font-size: var(--fs-xs); background: transparent; color: var(--accent-strong);
  }
  .swap:hover:not(:disabled) { background: var(--accent-soft); }
</style>
