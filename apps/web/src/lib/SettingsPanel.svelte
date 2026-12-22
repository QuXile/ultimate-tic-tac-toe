<script lang="ts">
  import { MATCH_SETTINGS, RATE_SETTINGS, VIEW_SETTINGS } from '@uttt/core';
  import { game } from './game.svelte';
  import { params } from './params.svelte';
  import { canShare, joinOnly } from './room.svelte';
  import AiTabs from './AiTabs.svelte';
  import AppFields from './AppFields.svelte';
  import Icon from './Icon.svelte';
  import RoomSettings from './RoomSettings.svelte';
  import SidePanel from './SidePanel.svelte';

  const rates = $derived(params.panel === 'rates');
  const hasRoom = $derived(game.shared || (canShare && !joinOnly));
  let network = $state(false);
</script>

<SidePanel panel={rates ? 'seat' : 'settings'} title={rates ? '评估设置' : '设置'} topic={network ? 'room' : 'general'}>
  {#snippet toolbar()}
    {#if !rates && hasRoom}
      <div class="segments rail" role="group" aria-label="设置分类" style:--slot={network ? 1 : 0}>
        <button aria-pressed={!network} onclick={() => network = false}>常用设置</button>
        <button aria-pressed={network} onclick={() => network = true}>联机权限</button>
      </div>
    {/if}
  {/snippet}
  {#if rates}
    <AppFields title="局面评估 · MCTS" defs={RATE_SETTINGS}
      note="对局和棋谱优先评估当前局面。规则页用相同方法持续评估开局，不限总次数和时间。"/>
    <section class="block">
      <h3 class="block-title"><Icon name="help" size={18}/>如何看评估结果</h3>
      <p class="section-note">每次模拟都走到终局，和棋单独统计。抽样误差只反映模拟结果的波动。实战胜率还取决于双方的棋力。</p>
      <p class="section-note">快速模拟适合边下边看。逐手对弈适合复盘。提高每步模拟次数可让 AI 想得更深，增加对弈组数有助于减少抽样波动。</p>
      <p class="tone-note">评估在本机运行，不影响棋手和落子建议的设置。</p>
    </section>
  {:else if network && hasRoom}
    <RoomSettings/>
  {:else}
    <section class="block">
      <h3 class="block-title"><Icon name="person" size={18}/>棋手与 AI</h3>
      <AiTabs summary/>
    </section>
    <AppFields title="对局设置" defs={MATCH_SETTINGS}/>
    <AppFields title="本机回看" defs={VIEW_SETTINGS}/>
  {/if}
</SidePanel>

<style>
  .segments { margin: var(--panel-y) var(--panel-x) 4px; }
</style>
