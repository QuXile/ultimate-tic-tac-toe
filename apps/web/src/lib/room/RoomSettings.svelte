<script lang="ts">
  import { describeSetting, ROOM_SETTINGS, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import Icon from '../Icon.svelte';

  let { panel = false }: { panel?: boolean } = $props();

  const room = game.room;
  const source = $derived<Settings>(room.view?.options ?? prefs.appSettings);
  const scope = $derived(room.guest ? '只读 · 房主设置' : game.shared ? '全房间生效' : '开房后生效');
  const icons = {
    allowChat: 'chat', allowVoice: 'headset', allowHints: 'hint', allowRates: 'chart',
    approveSeats: 'seats', allowUndo: 'undo', allowBranches: 'branch', guestPause: 'pause',
  } as const;

  const groups = [
    {
      title: '房间交流',
      fields: ROOM_SETTINGS.filter(field => field.key === 'allowChat' || field.key === 'allowVoice'),
      extra: ['手机开麦', '通过受信任的 HTTPS 链接加入，在聊天中开启语音并授权麦克风。'],
    },
    {
      title: '对局辅助',
      fields: ROOM_SETTINGS.filter(field => field.key === 'allowHints' || field.key === 'allowRates'),
      extra: ['棋谱分析', '开启评估后，全员可在终局后分析。实战中还需允许建议且已入座。'],
    },
    {
      title: '座位与操作',
      fields: ROOM_SETTINGS.filter(field => ['approveSeats', 'allowUndo', 'allowBranches', 'guestPause'].includes(field.key)),
      extra: ['房主权限', '房主管理规则、棋手和联机权限，也可观战。'],
    },
  ] as const;

  function effectOf(field: SettingDef, values: Settings) {
    if (field.key === 'allowVoice' && !room.guest && values['allowVoice'] && room.talk.peers.length)
      return '关闭后将结束 ' + room.talk.peers.length + ' 人的通话。';
    if (field.key === 'allowRates') {
      if (values['allowHints'] && !values['allowRates']) return '仅用灯泡标出建议位置。';
      if (!values['allowHints'] && values['allowRates']) return '终局后可查看评级。';
    }
    return '';
  }
</script>

<section class="block">
  {#if room.connecting}
    <p class="tone-note">正在连接房间…</p>
  {:else}
    <div class="section-head">
      {#if !panel}<h3 class="block-title"><Icon name="seats" size={18}/>联机设置</h3>{/if}
      <SettingAccess locked={room.guest} label={scope}/>
    </div>
    {#if room.offline}
      <p class="tone-warning">已断线，显示上次同步的设置。</p>
    {/if}
    {#each groups as group}
      <div class="permissions">
        <SettingsForm group={group.title} defs={group.fields} {icons} values={source}
          disabled={room.locked} reading={room.guest} extraFor={effectOf} onapply={changes => game.applyOptions(changes)}>
          {#snippet help()}
            <SettingHelp title={group.title} items={[
              ...group.fields.map(field => [field.label, describeSetting(field, source)] as const),
              group.extra,
            ]}/>
          {/snippet}
        </SettingsForm>
      </div>
    {/each}
  {/if}
</section>

<style>
  .permissions { display: grid; min-width: 0; gap: 3px; }
  .permissions + .permissions { border-top: 1px solid var(--line); padding-top: 10px; }
</style>
