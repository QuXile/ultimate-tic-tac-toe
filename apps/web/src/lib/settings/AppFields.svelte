<script module lang="ts">
  const topics = {
    match: { icon: 'board', items: [
      ['落子间隔和思考时间', '想看清每一步，可以调大落子间隔。想让 AI 多算一会儿，请在对应棋手的参数里调整限时或搜索上限。'],
      ['两段时间会重叠', '例如间隔设为 1 秒，AI 用 0.6 秒算好，就再等约 0.4 秒。若用了 2 秒，算好就落子。开局第一手无需等待间隔。'],
      ['暂停时', '轮到 AI 时，暂停后它仍可继续思考。算好的走法会保留到继续对局时。'],
    ] },
    room: { icon: 'seats', items: [
      ['谁能改设置', '房主管理规则、棋手和联机权限，也可以只观战。新成员先观战，再选择座位。'],
      ['哪些内容会公开', '房间成员可以查看本局的全部分支和备注，包括开房前写下的内容。只有房主保存对局进度。'],
      ['建议和评估可以分开控制', '落子建议推荐具体走法。评估显示双方胜率、和棋概率等信息。两项都关闭也不影响 AI 棋手落子。'],
      ['手机如何开麦', '用浏览器打开设备信任的 HTTPS 邀请链接，在聊天中加入语音并授权使用麦克风。普通局域网 HTTP 链接只能收听。'],
    ] },
    review: { icon: 'history', items: [
      ['预览和回看', '开启悬停预览后，鼠标移开棋谱就恢复原局面。点击某一步会停留在该步，回到实战最新一步即可继续跟随对局。'],
      ['实战仍在继续', '回看不会暂停计时或 AI 落子，联机时也不会改变其他成员看到的局面。'],
      ['避免提前看到后续走法', '关闭「回看时显示未来的落子」，棋盘就只显示到当前步。棋谱中的后续记录仍然保留。'],
    ] },
    hint: { icon: 'clock', items: [
      ['什么时候显示', '自动提示只在实战进行中、轮到你落子时触发。回看和推演不会自动提示。'],
      ['等待时间和计算时间', '例如设为 5 秒，程序会尽量提前计算，到第 5 秒再显示。届时若还没算完，算好后才显示。'],
      ['如何提前计算', '限时搜索会预留每步限时。固定次数的 MCTS 可参考本机当前局面的模拟速度估算用时。实际耗时随局面和设备变化。'],
    ] },
  } as const;
</script>

<script lang="ts">
  import { MATCH_SETTINGS, ROOM_SETTINGS, VIEW_SETTINGS, checkSettings, withDefaults, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import SettingAccess from './SettingAccess.svelte';
  import SettingHelp from './SettingHelp.svelte';
  import Icon from '../Icon.svelte';

  let { defs, title, note, compact = false }: {
    defs: readonly SettingDef[]; title: string; note?: string; compact?: boolean;
  } = $props();
  const shared = $derived(defs === MATCH_SETTINGS || defs === ROOM_SETTINGS);
  const { icon, items } = $derived(defs === MATCH_SETTINGS ? topics.match : defs === ROOM_SETTINGS ? topics.room
    : defs === VIEW_SETTINGS ? topics.review : topics.hint);
  const roomHeadings = { allowChat: '房间交流', allowHints: '对局辅助', approveSeats: '座位与操作' };
  const reading = $derived(shared && game.room.guest);
  const disabled = $derived(shared && game.room.locked);
  const source = $derived<Settings>(shared && game.room.view ? game.room.view.options : prefs.appSettings);
  let draft = $derived(source);
  const checked = $derived(checkSettings(defs, draft));
  const atDefaults = $derived(defs.every(def => draft[def.key] === def.default));

  async function apply(changes: Settings) {
    if (!await game.applyOptions(changes)) draft = source;
  }
</script>

<section class="block">
  <header class="section-head">
    {#if compact}<span class="tone-note">仅在本机生效</span>
    {:else}<h3 class="block-title"><Icon name={icon} size={18}/>{title}</h3>{/if}
    <SettingHelp {title} {items}/>
    {#if game.shared && !compact}
      <SettingAccess locked={reading} label={reading ? '只读 · 房主设置' : shared ? '全房间生效' : '本机可改'}/>
    {/if}
    {#if !reading}
      <button class="minor" type="button" disabled={atDefaults || disabled} title="恢复「{title}」的默认设置" onclick={() => apply(withDefaults(defs, {}))}>
        <Icon name="reset" size={14}/>恢复默认
      </button>
    {/if}
  </header>
  {#if note}<p class="panel-note">{note}</p>{/if}
  <div class="field-list">
    <SettingsForm {defs} {disabled} {reading} {compact} values={draft} errors={checked.errors}
      headings={defs === ROOM_SETTINGS ? roomHeadings : undefined}
      onchange={(key, value) => draft = { ...draft, [key]: value }}
      oncommit={(key, value) => {
        if (!checked.errors[key] && value !== source[key]) void apply({ [key]: value });
      }}/>
  </div>
</section>
