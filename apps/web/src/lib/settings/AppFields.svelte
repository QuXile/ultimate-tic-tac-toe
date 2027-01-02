<script lang="ts">
  import { describeSetting, MATCH_SETTINGS, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import SettingHelp from './SettingHelp.svelte';
  import { locate } from './locate';

  let { defs, title }: {
    defs: readonly SettingDef[]; title: string;
  } = $props();
  const room = game.room;
  const match = $derived(defs === MATCH_SETTINGS);
  const reading = $derived(match && room.guest);
  const scope = $derived(match
    ? reading ? '只读 · 房主设置' : game.shared ? '全房间生效' : undefined
    : game.shared ? '仅本机' : undefined);
  const source = $derived<Settings>(match && room.view ? room.view.options : prefs.appSettings);
  const icons = {
    moveDelayMs: 'clock', alternate: 'swap', showAhead: 'eye', showNoteBanner: 'note', hoverBoardPreview: 'history',
  } as const;
  const items = $derived([
    ...defs.map(field => [field.label, describeSetting(field, source)] as const),
    ...(match ? [
      ['思考时间', '思考计入落子间隔，首手无需等候。暂停时 AI 仍可思考，继续后才落子。'],
    ] as const : [
      ['回看', '只影响自己，计时和 AI 落子照常。回到最新一步可继续跟随对局。'],
    ] as const),
  ]);
</script>

<section class="block" aria-label={title} tabindex="-1" {@attach match ? undefined : locate('review')}>
  {#if match && room.connecting}
    <h3 class="block-title">{title}</h3>
    <p class="tone-note">正在连接房间…</p>
  {:else}
    <SettingsForm {defs} {icons} group={title} {reading} {scope} disabled={match && room.locked}
      values={source} onapply={changes => game.applyOptions(changes)}>
      {#snippet help()}<SettingHelp {title} {items}/>{/snippet}
    </SettingsForm>
    {#if match && room.offline}
      <p class="tone-warning">已断线，显示上次同步的设置。</p>
    {/if}
  {/if}
</section>
