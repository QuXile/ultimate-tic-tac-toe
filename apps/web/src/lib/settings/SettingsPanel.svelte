<script lang="ts">
  import { MATCH_SETTINGS, VIEW_SETTINGS } from '@uttt/core';
  import { game } from '../game.svelte';
  import { canShare, joinOnly } from '../room/room.svelte';
  import AiTabs from '../ai/AiTabs.svelte';
  import AppFields from './AppFields.svelte';
  import Icon from '../Icon.svelte';
  import RoomSettings from '../room/RoomSettings.svelte';
  import SidePanel from '../SidePanel.svelte';

  const hasRoom = $derived(game.shared || (canShare && !joinOnly));
  let network = $state(false);
</script>

<SidePanel panel="settings" title="设置" topic={network ? 'room' : 'general'}>
  {#snippet toolbar()}
    {#if hasRoom}
      <div class="segments" role="group" aria-label="设置分类" style:--slot={network ? 1 : 0}>
        <button aria-pressed={!network} onclick={() => network = false}>常用设置</button>
        <button aria-pressed={network} onclick={() => network = true}>联机权限</button>
      </div>
    {/if}
  {/snippet}
  {#if network && hasRoom}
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
