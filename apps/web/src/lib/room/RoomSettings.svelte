<script lang="ts">
  import { describeSetting, ROOM_SETTINGS, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import Icon from '../Icon.svelte';

  let { joining = false, panel = false }: { joining?: boolean; panel?: boolean } = $props();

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
      extra: [
        ['手机如何开麦', '用浏览器打开设备信任的 HTTPS 邀请链接，在聊天中加入语音并授权使用麦克风。普通局域网 HTTP 链接只能收听。'],
      ],
    },
    {
      title: '对局辅助',
      fields: ROOM_SETTINGS.filter(field => field.key === 'allowHints' || field.key === 'allowRates'),
      extra: [
        ['建议和评估可以分开控制', '只允许建议时，轮到自己落子可看灯泡。额外开启 AI 评估后，还能比较所有候选。两项都关闭也不影响 AI 棋手落子。'],
        ['落子评级', '开启 AI 评估后，全员可在实战结束后分析棋谱。提前查看还需要房主允许建议、本人已入座。是否显示已下着法的评级由本机设置。'],
      ],
    },
    {
      title: '座位与操作',
      fields: ROOM_SETTINGS.filter(field => ['approveSeats', 'allowUndo', 'allowBranches', 'guestPause'].includes(field.key)),
      extra: [
        ['谁能改设置', '房主管理规则、棋手和联机权限，也可以只观战。新成员先观战，再选择座位。'],
        ['哪些内容会公开', '房间成员可以查看本局的全部分支和备注，包括开房前写下的内容。只有房主保存对局进度。'],
      ],
    },
  ] as const;

  function effectOf(field: SettingDef, values: Settings) {
    if (field.key === 'allowVoice' && !room.guest && values['allowVoice'] && room.talk.peers.length)
      return '当前有 ' + room.talk.peers.length + ' 人在通话，关闭语音会结束全员通话。';
    if (field.key === 'allowRates') {
      if (values['allowHints'] && !values['allowRates']) return '当前只显示建议位置，不显示胜率或评级。';
      if (!values['allowHints'] && values['allowRates']) return '当前可看胜率，实战结束后可查看评级。';
    }
    return '';
  }
</script>

<section class="block">
  {#if room.connecting}
    <p class="tone-note">正在连接房间，连接后可查看房主设置。</p>
  {:else}
    <div class="section-head">
      {#if !panel}<h3 class="block-title"><Icon name="seats" size={18}/>{joining ? '我开房时的联机设置' : '联机设置'}</h3>{/if}
      <SettingAccess locked={room.guest} label={scope}/>
    </div>
    {#if room.offline}
      <p class="tone-warning">与房间的连接已断开，当前显示上次收到的设置。</p>
    {:else if joining}
      <p class="section-note">加入朋友的房间后，使用对方的设置。</p>
    {:else if panel || game.shared}
      <p class="section-note">新成员先观战。所有人都可以查看本局的分支和备注，只有房主保存对局进度。</p>
    {:else}
      <p class="section-note">开放自己的房间时生效，私人对战不受影响。</p>
    {/if}
    {#each groups as group}
      <div class="permissions">
        <SettingsForm group={group.title} defs={group.fields} {icons} values={source}
          disabled={room.locked} reading={room.guest} extraFor={effectOf} onapply={changes => game.applyOptions(changes)}>
          {#snippet help()}
            <SettingHelp title={group.title} items={[
              ...group.fields.map(field => [field.label, describeSetting(field, source)] as const),
              ...group.extra,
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
