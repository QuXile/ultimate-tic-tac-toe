<script lang="ts">
  import { describeSetting, HINT_SETTINGS, MATCH_SETTINGS, VIEW_SETTINGS, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { canShare, joinOnly } from '../room/room.svelte';
  import AiTabs from '../ai/AiTabs.svelte';
  import EvaluationSettings from '../ai/EvaluationSettings.svelte';
  import { hintTime } from '../ai/ratingSettings';
  import RoomSettings from '../room/RoomSettings.svelte';
  import AppFields from './AppFields.svelte';
  import DisplaySettings from './DisplaySettings.svelte';
  import { locate } from './locate';
  import SettingsForm from './SettingsForm.svelte';
  import SettingHelp from './SettingHelp.svelte';
  import { sentence } from '../uiText';
  import Icon from '../Icon.svelte';
  import SidePanel from '../SidePanel.svelte';

  const hasRoom = $derived(game.shared || (canShare && !joinOnly));
  const categories = [
    { id: 'general', title: '常规' }, { id: 'evaluation', title: '评估' }, { id: 'room', title: '联机' },
  ] as const;
  const tabs = $derived(categories.filter(t => t.id !== 'room' || hasRoom));
  const page = $derived(params.settingsPage === 'room' && !hasRoom ? 'general' : params.settingsPage);
  const scope = $derived(game.shared ? '仅本机' : undefined);
  const appearance = [
    { key: 'dark', type: 'bool', label: '深色模式', default: false },
    { key: 'colorBlind', type: 'bool', label: '色盲模式', default: false,
      description: '先手蓝、后手橙黄。图表用方点和圆点区分双方，热力图用棋子标出优势方。' },
  ] as const satisfies readonly SettingDef[];
  const colors = $derived({ dark: prefs.dark, colorBlind: prefs.colorBlind });
  const appearanceHelp = appearance.map(field => [field.label, describeSetting(field, {})] as const);

  // 分析的总用时不在这个表单里，不让组内校验把单次建议限时当作隐藏项。
  const hints = [...HINT_SETTINGS, { ...hintTime, visibleWhen: () => prefs.rating['limit'] === 'total' }];
  const hintValues = $derived({ ...prefs.appSettings, hintMs: prefs.rating['hintMs']! });
  const hintBlock = $derived(game.room.hintBlock(game.aiTurn));
  const hintHelp = $derived(hints.filter(field => field.visibleWhen?.(hintValues) !== false)
    .map(field => [field.label, describeSetting(field, hintValues)] as const));
  function setHints({ hintMs, ...timing }: Settings) {
    if (Object.keys(timing).some(k => timing[k] !== prefs.appSettings[k])) prefs.setAppSettings(timing);
    if (hintMs !== undefined && hintMs !== prefs.rating['hintMs']) prefs.setRating({ hintMs });
  }
  function setAppearance(changes: Settings) {
    if ('dark' in changes) prefs.dark = !!changes['dark'];
    if ('colorBlind' in changes) prefs.colorBlind = !!changes['colorBlind'];
    prefs.save();
  }
</script>

<SidePanel panel="settings" title="设置" topic={page}>
  {#snippet toolbar()}
    <div class="segments" role="group" aria-label="设置分类" style:--count={tabs.length}
      style:--slot={tabs.findIndex(t => t.id === page)}>
      {#each tabs as tab (tab.id)}
        <button aria-pressed={page === tab.id} aria-label={tab.title + '设置'}
          onclick={() => params.showSettings(tab.id)}>{tab.title}</button>
      {/each}
    </div>
  {/snippet}
  {#if page === 'general'}
    <section class="block">
      <h3 class="block-title"><Icon name="person"/>棋手</h3>
      <AiTabs/>
    </section>
    <AppFields title="对局流程" defs={MATCH_SETTINGS}/>
    <section class="block">
      <SettingsForm group="外观" defs={appearance} {scope}
        icons={{ dark: prefs.dark ? 'moon' : 'sun', colorBlind: 'eye' }}
        values={colors} onapply={setAppearance}>
        {#snippet help()}<SettingHelp title="外观" items={appearanceHelp}/>{/snippet}
      </SettingsForm>
    </section>
    <DisplaySettings general/>
    <AppFields title="棋谱回看" defs={VIEW_SETTINGS}/>
  {:else if page === 'evaluation'}
    <EvaluationSettings/>
    <section class="block" aria-label="落子建议" tabindex="-1" {@attach locate('suggestions')}>
      <SettingsForm group="落子建议" defs={hints} {scope} values={hintValues} onapply={setHints}
        icons={{ hintTurns: 'hint', hintDelaySeconds: 'clock', aiHintDelaySeconds: 'clock', hintMs: 'clock' }}>
        {#snippet help()}<SettingHelp title="落子建议" items={hintHelp}/>{/snippet}
      </SettingsForm>
      {#if hintBlock}<p class="tone-warning">{sentence(hintBlock)}</p>{/if}
    </section>
    <DisplaySettings/>
  {:else}
    <RoomSettings panel/>
  {/if}
</SidePanel>

<style>
  .segments { margin: var(--panel-y) var(--panel-x) 4px; }
</style>
