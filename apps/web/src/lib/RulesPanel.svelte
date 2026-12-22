<script lang="ts">
  import { tick } from 'svelte';
  import { BUILTIN_PRESETS, diffSettings, presetsFor, type SettingDef, type Settings, type SettingValue } from '@uttt/core';
  import { currentPreset } from './presets';
  import { game } from './game.svelte';
  import { draftDiff } from './settings/format';
  import { prefs } from './prefs.svelte';
  import { params } from './params.svelte';
  import FairnessMeter from './FairnessMeter.svelte';
  import Icon from './Icon.svelte';
  import OpeningField from './OpeningField.svelte';
  import PresetPicker from './PresetPicker.svelte';
  import RoutingField from './RoutingField.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import SettingAccess from './SettingAccess.svelte';
  import SidePanel from './SidePanel.svelte';
  const validation = $derived(prefs.draft);
  const diff = $derived(draftDiff(prefs.rule, validation.config?.settings ?? prefs.settings, game.config));
  const live = $derived(game.shared || !game.notStarted);
  const pending = $derived((diff.ruleDiffers || diff.settingsDiffer) && (live || !!validation.error));
  let body = $state<HTMLDivElement>();
  let draftTop = 0;
  let inspect = $state(false);
  const reading = $derived(game.room.guest || (inspect && pending));
  const rule = $derived(reading ? game.rule : prefs.rule);
  const draft = $derived<Settings>(reading ? game.config.settings : prefs.settings);
  const builtin = $derived(presetsFor(rule.meta.id, BUILTIN_PRESETS));
  const changes = $derived(diffSettings(rule, draft));
  const fieldErrors = $derived<Readonly<Record<string, string>>>(reading ? {} : validation.fieldErrors);
  const ruleError = $derived(reading || Object.keys(fieldErrors).length > 0 ? null : validation.error);
  const invalid = $derived(!reading && validation.error !== null);
  const issues = $derived(rule.settings().filter(def => fieldErrors[def.key]).map(def => def.label));
  const message = $derived(reading ? '正在查看本局，未应用的修改已保留。'
    : invalid ? (issues.length ? `请修正${issues.join('、')}。` : '请检查新局规则。')
    : !live ? '开局前修改规则，棋盘会同步更新。'
    : !pending ? '修改仅用于新局，应用前不影响本局。'
    : game.shared ? '编辑新局 · 全员重置棋盘，房间和座位不变。'
    : '编辑新局 · 应用后重置棋盘，可保留本局存档。');
  const dims = new Set(['cols', 'rows', 'k']);
  const cols = $derived(Number(draft['cols']));
  const rows = $derived(Number(draft['rows']));
  const sizes = $derived(rule.settings().filter(d => dims.has(d.key)).map((def): SettingDef => {
    const length = def.key === 'k';
    const max = length ? Math.min(cols, rows) : def.max!;
    const options = Array.from({ length: max - 1 }, (_, i) => ({ value: i + 2, label: String(i + 2) }));
    if (length) options.unshift({ value: 0, label: '自动' });
    return { ...def, type: 'select', options };
  }));
  const options = $derived(rule.settings().filter(d => !dims.has(d.key) && d.key !== 'routing' && d.key !== 'firstCells')
    .map(def => def.key === 'target' ? { ...def, max: cols * rows } : def));

  function resize(key: string, value: SettingValue) {
    const next = { ...draft, [key]: value };
    const w = Number(next['cols']), h = Number(next['rows']);
    const reset: string[] = [];
    if (Number(next['k']) > Math.min(w, h)) { next['k'] = 0; reset.push('连子长度'); }
    if (Number(next['target']) > w * h) { next['target'] = 0; reset.push('获胜宫数'); }
    prefs.useConfig(prefs.ruleId, next);
    if (reset.length) params.notice(`${reset.join('和')}超出新棋盘，已改为自动。`);
    applied();
  }

  async function toggleInspect() {
    if (!body) return;
    if (!reading) draftTop = body.scrollTop;
    inspect = !reading;
    await tick();
    body.scrollTop = reading ? 0 : draftTop;
  }

  function applied(): void { game.syncIdleDraft(); }
  function restoreLive(): void {
    prefs.useConfig(game.config.ruleId, game.config.settings);
    applied();
  }
</script>

<SidePanel panel="rules" bind:body title={reading ? '本局规则' : '规则'}>
  <section class="block choice">
    {#if reading}
      <div class="section-head">
        <h3 class="block-title"><Icon name="rules" size={18}/>{rule.meta.name}</h3>
        <SettingAccess locked label={game.room.guest ? '只读 · 房主设置' : '只读 · 本局规则'}/>
      </div>
    {:else}
      <div class="options segments rail" role="radiogroup" aria-label="选择规则"
        style:--slot={game.rules.findIndex(item => item.meta.id === rule.meta.id)} style:--count={game.rules.length}>
        {#each game.rules as item (item.meta.id)}
          <label>
            <input type="radio" name="uttt-rule" checked={rule.meta.id === item.meta.id}
              onchange={() => {
                prefs.useRule(item.meta.id);
                applied();
              }}/>
            <span>{item.meta.name}</span>
          </label>
        {/each}
      </div>
    {/if}
    <div class="description">
      {#each game.rules as item}
        <p class={['section-note', { visible: rule.meta.id === item.meta.id }]}>{item.meta.description}</p>
      {/each}
    </div>
    {#if reading}
      <div class="preset-name"><span>规则预设</span><strong>{currentPreset(builtin, changes)?.name ?? '自定义'}</strong></div>
    {:else}
      {#key prefs.ruleId}
        <PresetPicker group={rule.meta.id} label="规则预设" {builtin} draft={changes} {invalid}
          describe={values => rule.describeSettings({ ...rule.defaults(), ...values })}
          onapply={values => { prefs.useConfig(rule.meta.id, { ...rule.defaults(), ...values }); applied(); }}/>
      {/key}
    {/if}
    <FairnessMeter {rule} settings={reading ? draft : validation.config?.settings ?? draft} {invalid}/>
  </section>

  <section class="block board-size">
    <div class="section-head">
      <h3 class="block-title"><Icon name="board" size={18}/>棋盘尺寸</h3>
      <span class="tone-note num" title="连子长度选自动时，取棋盘的短边长度">每宫 {cols} × {rows} · 连 {draft['k'] || Math.min(cols, rows)} 子</span>
    </div>
    <div class="sizes">
      <SettingsForm compact {reading} defs={sizes} values={draft} errors={fieldErrors} onchange={resize}/>
    </div>
  </section>

  <section class="block">
    <h3 class="block-title"><Icon name="route" size={18}/>落子规则</h3>
    <div class="field-list">
      {#key prefs.ruleId}
        <OpeningField settings={draft} error={fieldErrors['firstCells']} {reading}
          onchange={value => { prefs.setSetting('firstCells', value); applied(); }}/>
        <RoutingField settings={draft} error={fieldErrors['routing']} {reading}
          onchange={value => { prefs.setSetting('routing', value); applied(); }}/>
      {/key}
    </div>
  </section>
  <section class="block">
    <h3 class="block-title"><Icon name="trophy" size={18}/>封锁与胜负</h3>
    <div class="field-list">
      {#key reading}
        <SettingsForm defs={options} {reading} values={draft} errors={fieldErrors}
          onchange={(key, value) => prefs.setSetting(key, value)} oncommit={applied}/>
      {/key}
    </div>
    {#if ruleError}<p class="tone-error" role="alert">{ruleError}</p>{/if}
  </section>

  {#snippet actions()}
    {#if !game.room.guest}
      <footer class={['page-actions', { idle: !live }]}>
        <div class={['scope', { changed: pending && !reading, invalid }]}>
          <Icon name={reading ? 'lock' : 'info'} size={15}/>
          <span role="status" title={invalid ? validation.error ?? undefined : undefined}>{message}</span>
          {#if pending}
            <button class="minor inspect" onclick={toggleInspect}>
              <Icon name={reading ? 'edit' : 'eye'} size={15}/>{reading ? '返回编辑' : '查看本局'}
            </button>
            {#if !live && !reading}
              <button class="minor" title="恢复当前对局设置" aria-label="恢复当前对局设置" onclick={restoreLive}>
                <Icon name="reset" size={15}/>恢复
              </button>
            {/if}
          {/if}
        </div>
        {#if live && reading}
          <div class="draft num">
            <span>待应用的新局</span>
            <strong>{prefs.rule.meta.name} · {prefs.settings['cols']} × {prefs.settings['rows']}</strong>
          </div>
        {:else if live}
          <button disabled={!pending} onclick={restoreLive}><Icon name="reset" size={15}/>恢复当前对局设置</button>
          <button class="primary" disabled={!pending || invalid || game.room.locked} onclick={() => game.applyDraftAndReset()}>应用并重置棋盘</button>
        {/if}
      </footer>
    {/if}
  {/snippet}
</SidePanel>

<style>
  .choice { gap: 10px; }
  .board-size { gap: 8px; }
  .description { display: grid; align-items: center; }
  .description p { grid-area: 1 / 1; visibility: hidden; text-wrap: pretty; }
  .description .visible { visibility: visible; }
  .preset-name { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--fg-2); }
  .preset-name strong { color: var(--fg); }
  .sizes { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 10px; align-items: start; }
  footer.page-actions { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); padding-top: 8px; }
  footer.idle { padding-bottom: 8px; }
  .scope {
    display: flex; align-items: center; grid-column: 1 / -1; min-height: 26px; gap: 6px;
    color: var(--fg-2); font-size: var(--fs-xs); transition: color var(--dur);
  }
  .scope.changed { color: var(--warn); }
  .scope.invalid { color: var(--danger); }
  .scope .minor { min-height: 26px; padding: 4px; font-size: var(--fs-xs); }
  .scope .inspect { margin-left: auto; }
  .draft {
    grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between;
    min-height: var(--control-h); background: var(--surface-2); padding-inline: 10px;
    font-size: var(--fs-sm); color: var(--fg-2); border-radius: var(--r-sm);
  }
  .page-actions > button {
    display: flex; align-items: center; justify-content: center; gap: 5px;
    padding-inline: 4px;
  }
  @container (max-width: 392px) { .scope { min-height: 2lh; } }
  @container (max-width: 360px) {
    .sizes { gap: 6px; }
    .page-actions button { font-size: 12px; }
    .page-actions > button :global(svg) { display: none; }
  }
</style>
