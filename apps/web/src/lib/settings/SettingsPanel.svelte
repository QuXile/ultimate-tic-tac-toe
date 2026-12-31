<script lang="ts">
  import { describeSetting, MATCH_SETTINGS, VIEW_SETTINGS, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { canShare, joinOnly } from '../room/room.svelte';
  import AiTabs from '../ai/AiTabs.svelte';
  import RoomSettings from '../room/RoomSettings.svelte';
  import AppFields from './AppFields.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import SettingHelp from './SettingHelp.svelte';
  import Icon from '../Icon.svelte';
  import SidePanel from '../SidePanel.svelte';

  const hasRoom = $derived(game.shared || (canShare && !joinOnly));
  const network = $derived(params.networkSettings && hasRoom);
  const appearance = [
    { key: 'dark', type: 'bool', label: '深色模式', default: false,
      description: '切换当前设备的界面配色，不影响其他成员。' },
    { key: 'colorBlind', type: 'bool', label: '色盲模式', default: false,
      description: '先手用蓝色，后手用橙黄色。图表用方点和圆点区分双方，首步热力图用棋子形状标出优势方。' },
  ] as const satisfies readonly SettingDef[];
  const colors = $derived({ dark: prefs.dark, colorBlind: prefs.colorBlind });
  const appearanceHelp = $derived(appearance.map(field => [field.label, describeSetting(field, colors)] as const));

  function showNetwork(next: boolean) {
    if (network === next) return;
    params.panelScroll = 0;
    params.networkSettings = next;
  }
  function setAppearance(changes: Settings) {
    if ('dark' in changes) prefs.dark = !!changes['dark'];
    if ('colorBlind' in changes) prefs.colorBlind = !!changes['colorBlind'];
    prefs.save();
  }
</script>

<SidePanel panel="settings" title="设置" topic={network ? 'room' : 'general'}>
  {#snippet toolbar()}
    {#if hasRoom}
      <div class="segments" role="group" aria-label="设置分类" style:--slot={network ? 1 : 0}>
        <button aria-pressed={!network} onclick={() => showNetwork(false)}>常用设置</button>
        <button aria-pressed={network} onclick={() => showNetwork(true)}>联机权限</button>
      </div>
    {/if}
  {/snippet}
  {#if network}
    <RoomSettings panel/>
  {:else}
    <section class="block">
      <h3 class="block-title"><Icon name="person"/>棋手与 AI</h3>
      <AiTabs summary/>
    </section>
    <AppFields title="对局" defs={MATCH_SETTINGS}/>
    <section class="block">
      <SettingsForm group="外观" defs={appearance} scope={game.shared ? '仅本机' : undefined}
        icons={{ dark: prefs.dark ? 'moon' : 'sun', colorBlind: 'eye' }}
        values={colors} onapply={setAppearance}>
        {#snippet help()}<SettingHelp title="外观" items={appearanceHelp}/>{/snippet}
      </SettingsForm>
    </section>
    <AppFields title="回看" defs={VIEW_SETTINGS}/>
  {/if}
</SidePanel>

<style>
  .segments { margin: var(--panel-y) var(--panel-x) 4px; }
</style>
