<script lang="ts">
  import { MATCH_SETTINGS, VIEW_SETTINGS, roomOptions, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { canShare, joinOnly } from '../room/room.svelte';
  import AiTabs from '../ai/AiTabs.svelte';
  import AppFields, { roomGroups } from './AppFields.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import SettingRow from './SettingRow.svelte';
  import SettingAccess from './SettingAccess.svelte';
  import Icon from '../Icon.svelte';
  import SidePanel from '../SidePanel.svelte';

  const hasRoom = $derived(game.shared || (canShare && !joinOnly));
  const options = $derived(game.room.view?.options ?? roomOptions(prefs.appSettings));
  const local = $derived(prefs.options);
  const network = $derived(params.networkSettings && hasRoom);
  const appearance: SettingDef[] = [
    { key: 'dark', type: 'bool', label: '深色模式', default: false },
    { key: 'colorBlind', type: 'bool', label: '色盲模式', default: false,
      description: '先手用蓝色，后手用橙黄色。图表用方点和圆点区分双方，首步热力图用棋子形状标出优势方。' },
  ];
  function showNetwork(next: boolean) {
    params.detail = null;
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
    <section class="block">
      <div class="section-head">
        <h3 class="block-title"><Icon name="seats"/>联机权限</h3>
        <SettingAccess locked={game.room.guest} label={game.room.guest ? '只读 · 房主设置' : game.shared ? '全房间生效' : '开房后生效'}/>
      </div>
      <p class="section-note">新成员先观战。所有人都可以查看本局的分支和备注，只有房主保存对局进度。</p>
      {#each roomGroups as group}
        {const summary = $derived(group.name === 'communication'
          ? (options.allowChat ? '可发消息' : '聊天只读') + (options.allowVoice ? ' · 可用语音' : ' · 已关闭语音')
          : group.name === 'assistance'
            ? (options.allowHints ? '允许落子建议' : '禁止落子建议') + (options.allowRates ? ' · 允许评估' : ' · 禁止评估')
            : (options.approveSeats ? '入座需同意' : '自由入座') + (options.allowUndo ? ' · 可申请悔棋' : ' · 不可悔棋'))}
        <SettingRow name={group.name} title={group.title} icon={group.icon} {summary}>
          <AppFields title={group.title} defs={group.fields} room/>
        </SettingRow>
      {/each}
    </section>
  {:else}
    <section class="block">
      <h3 class="block-title"><Icon name="person"/>棋手与 AI</h3>
      <AiTabs summary/>
    </section>
    <section class="block">
      <div class="section-head">
        <h3 class="block-title"><Icon name="board"/>对局</h3>
        {#if game.shared}<SettingAccess locked={game.room.guest} label={game.room.guest ? '只读 · 房主设置' : '全房间生效'}/>{/if}
      </div>
      <SettingRow name="play" title="落子与换边" icon="clock"
        summary={'AI 间隔 ' + options.moveDelayMs + ' 毫秒 · ' + (options.alternate ? '新局换边' : '保留座位')}>
        <AppFields title="对局设置" defs={MATCH_SETTINGS}/>
      </SettingRow>
    </section>
    <section class="block">
      <div class="section-head">
        <h3 class="block-title"><Icon name="eye"/>本机显示</h3>
        {#if game.shared}<SettingAccess label="本机可改"/>{/if}
      </div>
      <SettingRow name="appearance" title="外观与配色" icon={prefs.dark ? 'moon' : 'sun'}
        summary={(prefs.dark ? '深色' : '浅色') + (prefs.colorBlind ? ' · 色盲模式' : ' · 标准配色')}>
        {#snippet quick()}
          <label>深色<input type="checkbox" class="toggle" aria-label="深色模式" checked={prefs.dark}
            onchange={event => setAppearance({ dark: event.currentTarget.checked })}/></label>
        {/snippet}
        <SettingsForm defs={appearance} values={{ dark: prefs.dark, colorBlind: prefs.colorBlind }} onapply={setAppearance}/>
      </SettingRow>
      <SettingRow name="playback" title="本机回看" icon="history"
        summary={(local.hoverBoardPreview ? '悬停预览' : '点击回看') + (local.showNoteBanner ? ' · 显示备注横幅' : ' · 隐藏备注横幅')}>
        {#snippet quick()}
          <label>显示后续<input type="checkbox" class="toggle" aria-label="回看时显示未来的落子" checked={local.showAhead}
            onchange={event => prefs.setAppSettings({ showAhead: event.currentTarget.checked })}/></label>
        {/snippet}
        <AppFields title="本机回看" defs={VIEW_SETTINGS}/>
      </SettingRow>
    </section>
  {/if}
</SidePanel>

<style>
  .segments { margin: var(--panel-y) var(--panel-x) 4px; }
  label { display: flex; align-items: center; gap: 7px; color: var(--fg-2); font-size: var(--fs-xs); cursor: pointer; }
</style>
