<script lang="ts">
  import { describeSetting, MATCH_SETTINGS, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import SettingHelp from './SettingHelp.svelte';

  let { defs, title, embedded = false }: {
    defs: readonly SettingDef[]; title: string; embedded?: boolean;
  } = $props();
  const room = game.room;
  const match = $derived(defs === MATCH_SETTINGS);
  const reading = $derived(match && room.guest);
  const scope = $derived(match
    ? reading ? '只读 · 房主设置' : game.shared ? '全房间生效' : undefined
    : embedded || game.shared ? '仅本机' : undefined);
  const source = $derived<Settings>(match && room.view ? room.view.options : prefs.appSettings);
  const icons = {
    moveDelayMs: 'clock', alternate: 'swap', showAhead: 'eye', showNoteBanner: 'note', hoverBoardPreview: 'history',
  } as const;
  const items = $derived([
    ...defs.map(field => [field.label, describeSetting(field, source)] as const),
    ...(match ? [
      ['落子间隔和思考时间', '调大间隔可以看清每一步。要让 AI 多算一会儿，可在对应棋手的参数里调整时限或搜索上限。'],
      ['两段时间会重叠', '例如间隔设为 1 秒，AI 用 0.6 秒算好，就再等约 0.4 秒。若用了 2 秒，算好就落子。开局第一手无需等待间隔。'],
      ['暂停时', '轮到 AI 时，暂停后它仍可继续思考。算好的走法会保留到继续对局时。'],
    ] as const : [
      ['回到实战', '点击棋谱可停在选中的一步。回到实战最新一步即可继续跟随对局。隐藏后续落子时，棋谱仍保留完整记录。'],
      ['实战仍在继续', '回看不会暂停计时或 AI 落子，联机时也不会改变其他成员看到的局面。'],
    ] as const),
  ]);
</script>

<section class="block">
  {#if match && room.connecting}
    <h3 class="block-title">{title}</h3>
    <p class="tone-note">正在连接房间，连接后可查看对局设置。</p>
  {:else}
    <SettingsForm {defs} {icons} group={embedded ? '' : title} {reading} {scope} disabled={match && room.locked}
      values={source} onapply={changes => game.applyOptions(changes)}>
      {#snippet help()}<SettingHelp {title} {items}/>{/snippet}
    </SettingsForm>
    {#if match && room.offline}
      <p class="tone-warning">与房间的连接已断开，当前显示上次收到的设置。</p>
    {/if}
  {/if}
</section>
