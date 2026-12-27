<script module lang="ts">
  import { ROOM_SETTINGS } from '@uttt/core';

  export const roomGroups = [
    { name: 'communication', title: '房间交流', icon: 'chat', fields: ROOM_SETTINGS.filter(d => d.key === 'allowChat' || d.key === 'allowVoice') },
    { name: 'assistance', title: '对局辅助', icon: 'hint', fields: ROOM_SETTINGS.filter(d => d.key === 'allowHints' || d.key === 'allowRates') },
    { name: 'access', title: '座位与操作', icon: 'seats', fields: ROOM_SETTINGS.filter(d => ['approveSeats', 'allowUndo', 'allowBranches', 'guestPause'].includes(d.key)) },
  ] as const;
  const roomHeadings = Object.fromEntries(roomGroups.map(group => [group.fields[0]!.key, group.title]));

  const topics = {
    match: { icon: 'board', items: [
      ['落子间隔和思考时间', '想看清每一步，可以调大落子间隔。想让 AI 多算一会儿，请在对应棋手的参数里调整限时或搜索上限。'],
      ['两段时间会重叠', '例如间隔设为 1 秒，AI 用 0.6 秒算好，就再等约 0.4 秒。若用了 2 秒，算好就落子。开局第一手无需等待间隔。'],
      ['暂停时', '轮到 AI 时，暂停后它仍可继续思考。算好的走法会保留到继续对局时。'],
    ] },
    room: { icon: 'seats', items: [
      ['谁能改设置', '房主管理规则、棋手和联机权限，也可以只观战。新成员先观战，再选择座位。'],
      ['哪些内容会公开', '房间成员可以查看本局的全部分支和备注，包括开房前写下的内容。只有房主保存对局进度。'],
      ['建议和评估可以分开控制', '只允许建议时，轮到自己落子可看灯泡。额外开启 AI 评估后，还能比较所有候选。两项都关闭也不影响 AI 棋手落子。'],
      ['落子评级', '开启 AI 评估后，全员可在实战结束后分析棋谱。实战中还需要房主允许建议、本人已入座。是否显示已下着法的评级由本机设置。'],
      ['手机如何开麦', '用浏览器打开设备信任的 HTTPS 邀请链接，在聊天中加入语音并授权使用麦克风。普通局域网 HTTP 链接只能收听。'],
    ] },
    review: { icon: 'history', items: [
      ['预览和回看', '开启悬停预览后，鼠标移开棋谱就恢复原局面。点击某一步会停留在该步，回到实战最新一步即可继续跟随对局。'],
      ['实战仍在继续', '回看不会暂停计时或 AI 落子，联机时也不会改变其他成员看到的局面。'],
      ['避免提前看到后续走法', '关闭「回看时显示未来的落子」，棋盘就只显示到当前步。棋谱中的后续记录仍然保留。'],
    ] },
    hint: { icon: 'hint', items: [
      ['与棋谱共用分析', '灯泡标出一个首选，其他落点也可显示评级。按建议落子或改走别处，棋谱都沿用这次分析。'],
      ['什么时候显示', '人类与 AI 的提示时间分别设置。AI 回合设为立即时，暂停也会提示。回看和推演不会自动提示。'],
      ['等待时间和计算时间', '例如设为 5 秒，程序会尽量提前计算，到第 5 秒再显示。届时若还没算完，算好后才显示。'],
      ['如何提前计算', '先参考每步限时和最近一次分析耗时，预留计算时间。实际用时随局面和设备变化。'],
    ] },
  } as const;
</script>

<script lang="ts">
  import { MATCH_SETTINGS, VIEW_SETTINGS, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import SettingHelp from './SettingHelp.svelte';
  import Icon from '../Icon.svelte';

  let { defs, title, note, room = false }: {
    defs: readonly SettingDef[]; title: string; note?: string; room?: boolean;
  } = $props();
  const shared = $derived(room || defs === MATCH_SETTINGS || defs === ROOM_SETTINGS);
  const { icon, items } = $derived(defs === MATCH_SETTINGS ? topics.match : room || defs === ROOM_SETTINGS ? topics.room
    : defs === VIEW_SETTINGS ? topics.review : topics.hint);
  const reading = $derived(shared && game.room.guest);
  const disabled = $derived(shared && game.room.locked);
  const source = $derived<Settings>(shared && game.room.view ? game.room.view.options : prefs.appSettings);
  const standalone = $derived(defs === ROOM_SETTINGS);
  const scope = $derived(!shared ? '仅在本机生效' : reading ? '只读 · 房主设置'
    : game.shared ? '全房间生效' : room || standalone ? '开房后生效' : '当前对局');
</script>

<section class="block">
  {#if standalone}
    <h3 class="block-title"><Icon name={icon} size={18}/>{title}</h3>
    {#if note}<p class="panel-note">{note}</p>{/if}
  {/if}
  <SettingsForm {defs} {disabled} {reading} {scope} values={source}
    headings={standalone ? roomHeadings : undefined} onapply={changes => game.applyOptions(changes)}>
    {#snippet help()}<SettingHelp {title} {items}/>{/snippet}
  </SettingsForm>
</section>
