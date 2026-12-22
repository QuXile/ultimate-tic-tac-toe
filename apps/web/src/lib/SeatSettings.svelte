<script lang="ts">
  import { checkSettings, HINT_SETTINGS, resolveAiSettings, type SettingDef, type Settings } from '@uttt/core';
  import { game } from './game.svelte';
  import type { SeatTarget } from './params.svelte';
  import { settingsEqual } from './settings/format';
  import { mctsCost } from './mctsCost';
  import { activeSettings, aiPresets, currentPreset, describeAi } from './presets';
  import PresetPicker from './PresetPicker.svelte';
  import AppFields from './AppFields.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import SettingAccess from './SettingAccess.svelte';
  import Mark from './Mark.svelte';
  import SidePanel from './SidePanel.svelte';
  import SeatChoice from './SeatChoice.svelte';
  import SeatMembers from './SeatMembers.svelte';
  import { prefs } from './prefs.svelte';
  import Icon from './Icon.svelte';
  import SwapSeats from './SwapSeats.svelte';

  let { target }: { target: SeatTarget } = $props();
  const hint = $derived(target === 'hint');
  const seat = $derived(game.seatFor(target));
  const factory = $derived(seat.kind === 'ai' && game.rule.ais.find(item => item.id === seat.aiId));
  const defs = $derived(factory ? factory.settings() : []);
  const fields = $derived(hint ? defs.filter(def => def.key !== 'noteInfo') : defs);
  const defaults = $derived(factory ? resolveAiSettings(factory, undefined) : {});
  const values = $derived<Settings>(seat.kind === 'ai' ? seat.settings : {});

  let draft = $derived(values);
  const checked = $derived(checkSettings(defs, draft));
  const { editable, disabled } = $derived(game.seatAccess(target));
  const copies = $derived.by(() => {
    if (!factory) return [];
    const ai = factory;
    return ([0, 1, 'hint'] as const).filter(to => to !== target && game.seatAccess(to).editable).map(to => {
      const current = game.seatFor(to);
      const matching = current.kind === 'ai' && current.aiId === ai.id;
      const settings = { ...checked.values };
      if ((hint || to === 'hint') && 'noteInfo' in settings) {
        const previous = matching ? current : prefs.aiSeat(game.config.ruleId, to, ai);
        settings['noteInfo'] = previous.settings['noteInfo'] ?? false;
      }
      const same = checked.ok && matching && settingsEqual(current.settings, settings);
      const name = to === 'hint' ? '落子建议' : to === 0 ? 'X 方' : 'O 方';
      return { to, name, same, settings };
    });
  });
  const builtin = $derived(aiPresets(defs, defaults));
  const search = $derived(activeSettings(defs, checked.values));

  function commit() {
    if (seat.kind === 'ai' && checked.ok && !settingsEqual(values, checked.values)) {
      game.setSeat(target, { ...seat, settings: checked.values });
    }
  }

  function mctsExtra(def: SettingDef, settings: Settings): string {
    if (def.key !== 'iterations') return '';
    return mctsCost(settings, hint || !game.shared ? game.projection.rates[game.track.cursor] : undefined);
  }
</script>

<SidePanel panel="seat" title={hint ? '落子建议设置' : '棋手设置'}>
  <section class="block">
    <div class="section-head">
      <h3 class="block-title"><Icon name={hint ? 'hint' : 'person'} size={18}/>{hint ? '建议算法' : '落子方式'}</h3>
      {#if hint && game.shared}<SettingAccess label="本机可改"/>
      {:else if !hint}<SwapSeats/>{/if}
    </div>
    {#if hint}
      <p class={['panel-note', { available: !game.hintUnavailable }]} role="status">
        <Icon name={game.hintUnavailable ? 'lock' : 'hint'} size={15}/>
        {game.hintUnavailable ?? '当前可查看落子建议'}
      </p>
    {/if}
    {#if editable}
      <SeatChoice {target}/>
    {:else}
      <div class="section-head">
        <strong>{factory ? factory.name : '人类'}</strong>
        <SettingAccess locked label={game.room.guest ? '只读 · 房主设置' : game.speculating ? '推演中只读' : '回看中只读'}/>
      </div>
    {/if}
    {#if factory}
      <p class="section-note">{factory.description}{factory.id !== 'random' ? (hint || !game.shared ? '在本机计算。' : '在房间服务器计算。') : ''}</p>
    {:else if target !== 'hint' && game.room.host && game.room.occupant(target) && editable}
      <p class="section-note">切换到 AI 后，当前棋手会回到观战席，对局暂停。</p>
    {:else if !game.shared && editable}
      <p class="section-note">由玩家落子。切换到 AI 时，对局会暂停。</p>
    {/if}
    {#if !editable && !game.room.guest}
      <p class="section-note">{game.speculating ? '退出推演后可调整棋手。' : '回到实战最新一步后可调整棋手。'}</p>
    {/if}
  </section>
  {#if target !== 'hint' && game.shared && !game.reviewing && !game.speculating}
    <SeatMembers player={target} {seat}/>
  {/if}
  {#if hint}<AppFields title="提示时机" defs={HINT_SETTINGS}/>{/if}
  {#if factory && fields.length}
    <section class="block">
      <div class="section-head">
        <h3 class="block-title"><Icon name="adjust" size={18}/>{factory.name} 参数</h3>
        {#if editable}
          <button class="minor" title="恢复 {factory.name} 的默认参数" disabled={disabled || settingsEqual(defaults, draft)}
            onclick={() => { draft = defaults; commit(); }}>
            <Icon name="reset" size={14}/>恢复默认
          </button>
        {/if}
      </div>
      {#if editable}
        {#key factory.id}
          <PresetPicker group={'ai:' + factory.id} label="思考预设" {builtin} draft={search} invalid={!checked.ok}
            {disabled} describe={describeAi} onapply={settings => { draft = { ...values, ...settings }; commit(); }}/>
        {/key}
        <p class="tone-note">同一算法的预设可共用。{hint ? '自动提示时间单独保存。' : '备注开关单独保存。'}</p>
      {:else}
        <strong>{currentPreset(builtin, search)?.name ?? '自定义'} · {describeAi(search)}</strong>
      {/if}
      <div class="field-list">
        <SettingsForm defs={fields} values={draft} reading={!editable} {disabled} errors={checked.errors}
          onchange={(key, value) => draft = { ...draft, [key]: value }}
          oncommit={commit} extraFor={factory.id === 'mcts' ? mctsExtra : undefined}/>
      </div>
    </section>
  {/if}
  {#snippet actions()}
    {#if factory && copies.length}
      {const aiId = $derived(factory.id)}
      <footer class="page-actions copies" aria-label="复制 AI 设置">
        <span><Icon name="copy" size={16}/>复制到</span>
        {#each copies as copy (copy.to)}
          <button disabled={game.seatAccess(copy.to).disabled || !checked.ok || copy.same} class={{ matched: copy.same }}
            aria-label={copy.same ? copy.name + '设置已相同' : '复制到' + copy.name}
            title={!checked.ok ? '请先修正参数' : copy.same ? '算法和参数已相同' : `将 ${copy.name} 切换为 ${factory.name} 并复制参数`}
            onclick={() => game.setSeat(copy.to, { kind: 'ai', aiId, settings: copy.settings })}>
            {#if copy.to === 'hint'}
              <Icon name="hint" size={16}/>落子建议
            {:else}
              <span class="mark"><Mark player={copy.to}/></span>方
            {/if}
            {#if copy.same}<span class="done"><Icon name="check" size={14}/></span>{/if}
          </button>
        {/each}
      </footer>
    {/if}
  {/snippet}
</SidePanel>

<style>
  .copies, .copies > span, .copies button { display: flex; align-items: center; }
  .copies { font-size: 13px; color: var(--fg-2); }
  .copies > span { gap: 6px; margin-right: 4px; }
  .copies button { position: relative; flex: 1; justify-content: center; gap: 4px; padding-inline: 3px; font-weight: 550; }
  .copies button:hover:not(:disabled) { color: var(--accent-strong); background: var(--accent-soft); border-color: var(--accent); }
  .copies button.matched { color: var(--accent-strong); opacity: 1; cursor: default; border-color: var(--line); background: var(--surface-2); }
  .copies .mark { width: 17px; height: 17px; }
  .done { display: flex; position: absolute; right: max(3px, 10% - 8px); }
  .available { color: var(--accent-strong); }
  @container (max-width: 366px) {
    .copies > span :global(svg) { display: none; }
    .copies { gap: 6px; }
    .copies button { font-size: 12px; gap: 2px; }
    .done { position: static; }
  }
</style>
