<script lang="ts">
  import { tick } from 'svelte';
  import {
    describeSetting, gameRule as rule, GOALS, openingMasks, ownershipBan, resolveGrid, ruleName,
    type SettingDef, type Settings, type SettingValue,
  } from '@uttt/core';
  import { editRules } from './edit';
  import WinConditions from './WinConditions.svelte';
  import { game } from '../game.svelte';
  import { settingsEqual } from '../settings/format';
  import { prefs } from '../prefs.svelte';
  import { params } from '../params.svelte';
  import { reveal } from '../motion';
  import OpeningAnalysis from './OpeningAnalysis.svelte';
  import { sentence } from '../uiText';
  import Icon from '../Icon.svelte';
  import RulePresets from './RulePresets.svelte';
  import RoutingField from './RoutingField.svelte';
  import InlineSetting from '../settings/InlineSetting.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import SidePanel from '../SidePanel.svelte';
  const validation = $derived(prefs.draft);
  const changed = $derived(!settingsEqual(validation.config?.settings ?? prefs.settings, game.config.settings));
  const live = $derived(game.shared || !game.notStarted);
  const pending = $derived(changed && (live || !!validation.error));
  let body = $state<HTMLDivElement>();
  const reading = $derived(game.room.guest || (params.inspectRules && pending));
  const draft = $derived<Settings>(reading ? game.config.settings : prefs.settings);
  const grid = $derived.by(() => {
    try { return resolveGrid(draft); } catch { return null; }
  });
  const masks = $derived.by(() => {
    if (!grid) return null;
    try { return openingMasks(grid, draft); } catch { return null; }
  });
  const fieldErrors = $derived<Readonly<Record<string, string>>>(reading ? {} : validation.fieldErrors);
  const ruleError = $derived(reading || Object.keys(fieldErrors).length > 0 ? null : validation.error);
  const invalid = $derived(!reading && validation.error !== null);
  const issues = $derived(rule.settings().filter(def => fieldErrors[def.key]).map(def => def.label));
  let adjustment = $state.raw<ReturnType<typeof editRules> | null>(null);
  const undo = $derived(!reading && adjustment?.next === draft ? adjustment : null);
  const missingGoal = $derived(!reading && !draft['winMacro'] && !draft['ranking'] && !Object.keys(GOALS).some(k => draft[k]));
  const message = $derived(reading ? '已保留新局草稿' + (validation.config ? ' · ' + ruleName(validation.config.settings, prefs.presets['rules']) : ' · 待修正')
    : missingGoal ? '请补选胜负条件。'
    : invalid ? (issues.length ? `请修正${issues.join('、')}。` : '请检查新局规则。')
    : undo ? '已同步调整' + (undo.adjusted.length === 1 ? '「' + undo.adjusted[0] + '」' : ' ' + undo.adjusted.length + ' 项设置') + '。'
    : game.shared ? '全员棋盘将重置，房间和座位保留。'
    : '重置棋盘时可保留本局存档。');
  const cols = $derived(Number(draft['cols']));
  const rows = $derived(Number(draft['rows']));
  function size(key: string): SettingDef {
    const def = rule.settings().find(d => d.key === key)!;
    const length = def.key !== 'cols' && def.key !== 'rows';
    const short = Math.min(cols, rows);
    const max = def.key === 'crossK' ? Math.min(def.max!, short ** 2) : length ? short : def.max!;
    const options = Array.from({ length: max - 1 }, (_, i) => ({ value: i + 2, label: String(i + 2) }));
    if (length) options.unshift({ value: 0, label: def.key === 'k' ? '自动' : '同宫内' });
    return { ...def, label: def.key === 'k' ? '宫内连子' : def.label.replace('长度', ''), type: 'select', options };
  }
  const owns = $derived(draft['ownership'] !== 'none');
  const sizes = $derived(['cols', 'rows', 'k'].map(size));
  const lengths = $derived((owns ? ['crossK', 'macroK'] : ['crossK']).map(size));
  const ownership = rule.settings().filter(d => d.key === 'ownership');
  let ownershipGroup: HTMLElement;
  let conditions: WinConditions;
  let separate = $state(false);
  const split = $derived(draft['banX'] !== draft['banO'] || !reading && separate);
  const limits = $derived(rule.settings().filter(d => d.key === 'banX' || split && d.key === 'banO' || d.key === 'unavailable')
    .map(def => ({
      ...def,
      label: !split && def.key === 'banX' ? '不得落子条件' : def.label,
      options: owns ? def.options : def.options?.filter(option => !ownershipBan(option.value)),
    })));
  const access = $derived([...ownership, ...limits]);

  function change(values: Settings) {
    if (reading) return;
    if ('cols' in values || 'rows' in values) params.ruleTools.cursor = undefined;
    const edit = editRules(draft, values);
    adjustment = edit.adjusted.length ? edit : null;
    prefs.useConfig(edit.next);
    game.syncIdleDraft();
  }

  let lastOpening = $state.raw<{ before: Settings; next: Settings }>();
  function editOpening(values: Settings) {
    if (reading || !grid) return;
    const before = draft;
    change(values);
    lastOpening = { before, next: prefs.settings };
  }

  function undoOpening() {
    if (reading || lastOpening?.next !== draft) return;
    const { before } = lastOpening;
    lastOpening = undefined;
    params.ruleTools.cursor = undefined;
    prefs.useConfig(before);
    game.syncIdleDraft();
  }

  function undoAdjustment() {
    if (!undo) return;
    prefs.useConfig(undo.before);
    adjustment = null;
    game.syncIdleDraft();
  }

  function setField(key: string, value: SettingValue) {
    if (!split && key === 'banX') return change({ banX: value, banO: value });
    if (key === 'banX' || key === 'banO') separate = true;
    change({ [key]: value });
  }

  function toggleSeparate(checked: boolean) {
    separate = checked;
    if (!checked && draft['banX'] !== draft['banO']) change({ banO: draft['banX']! });
  }

  async function showOwnership() {
    params.detail = null;
    await tick();
    ownershipGroup.scrollIntoView({ block: 'center' });
    ownershipGroup.querySelector('select')?.focus({ preventScroll: true });
  }

  function showIssue() {
    if (conditions.showIssue()) return;
    if (fieldErrors['firstBoards'] || fieldErrors['firstCells']) return params.showDetail('opening');
    params.detail = null;
    const field = body?.querySelector<HTMLElement>(':is(input, select)[aria-invalid=true], .objectives > .tone-error');
    if (!field) return;
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: 'center' });
  }

  async function toggleInspect() {
    if (!body) return;
    if (!reading) params.ruleTools.draftTop = body.scrollTop;
    params.inspectRules = !reading;
    await tick();
    body.scrollTop = reading ? 0 : params.ruleTools.draftTop;
  }

  function restoreLive(): void {
    separate = false;
    prefs.useConfig(game.config.settings);
    game.syncIdleDraft();
  }
</script>

{#snippet fields(defs: readonly SettingDef[], layout: 'plain' | 'stacked')}
  {#each defs as field (field.key)}
    <InlineSetting {field} {layout} {reading} values={draft} error={fieldErrors[field.key]}
      onchange={value => { if (draft[field.key] !== value) setField(field.key, value); }}/>
  {/each}
{/snippet}

<SidePanel panel="rules" bind:body title={reading ? '本局规则' : '规则'}>
  <section class="block choice">
    <RulePresets {reading} {draft} {invalid} {live} onapply={values => {
      separate = false;
      params.ruleTools.cursor = undefined;
      prefs.useConfig(values);
      game.syncIdleDraft();
    }}/>
  </section>

  <OpeningAnalysis {grid} {masks} {reading} settings={draft} pending={pending && !reading}
    error={fieldErrors['firstBoards'] ?? fieldErrors['firstCells']} onchange={editOpening}
    undo={lastOpening?.next === draft ? undoOpening : undefined}/>

  <section class="block board-size">
    <div class="section-head">
      <h3 class="block-title"><Icon name="board" size={18}/>棋盘与连线</h3>
      <SettingHelp title="棋盘与连线" items={[
        ['尺寸', '棋盘与宫的行列数相同。'],
        ['连子长度', `横、竖、斜方向均可连线。「自动」取行列数的较小值（${Math.min(cols, rows)}）。`],
        ['三种连线', '宫内连线影响归属和禁落。宫间连线跨宫界。全盘连宫按宫的归属判断。'],
        ['调整尺寸后', '若首步限制或落子映射失效，请重新设置或恢复原尺寸。'],
      ]}/>
      <span class="tone-note num">{cols * rows} 宫 · {(cols * rows) ** 2} 格</span>
    </div>
    <div class="sizes">
      {@render fields(sizes, 'stacked')}
    </div>
  </section>

  <section class="block">
    <div class="section-head">
      <h3 class="block-title"><Icon name="route" size={18}/>落子规则</h3>
      <SettingHelp title="落子规则" items={[
        ['落子映射', '按落子的格号指定对方下一手的目标宫。'],
      ]}/>
    </div>
    <div class="field-list">
      <RoutingField settings={draft} error={fieldErrors['routing']} {reading}
        onchange={routing => change({ routing })}/>
    </div>
  </section>
  <section class="block" bind:this={ownershipGroup}>
    <div class="section-head">
      <h3 class="block-title"><Icon name="ban" size={18}/>归属与禁落</h3>
      <SettingHelp title="归属与禁落" items={[
        ...access.map(def => [def.label, describeSetting(def, draft)] as const),
        ['分别设置禁落', '自由选宫也受限制。关闭后双方沿用先手条件。'],
        ['归属与落子', '宫内水印表示归属。不判归属会停用相关禁落、计分和胜负条件。'],
        ['棋盘标记', '右下角标明禁落方，灰色禁止符号表示双方禁落。在「设置 → 常规」选择空格斜线或逐格图标。'],
      ]}/>
      {#if !reading}
        <label class="split" title={split ? '关闭后双方都采用先手的条件' : '分别设置先手和后手的条件'}>
          <input type="checkbox" checked={split} onchange={event => toggleSeparate(event.currentTarget.checked)}/>
          分别设置禁落
        </label>
      {/if}
    </div>
    <div class="field-list">{@render fields(access, 'plain')}</div>
  </section>

  <section class="block objectives">
    <div class="section-head">
      <h3 class="block-title"><Icon name="trophy" size={18}/>计分与胜负</h3>
      <SettingHelp title="计分与胜负" items={[
        ['宫间连线与全盘连宫', '长度只在对应的计分或胜负条件启用后生效。'],
        ['计分方式', '总分为各项数量乘分值后相加。单独比较线数时只看条数。'],
        ['即时获胜', '每手落子后优先检查，满足任一项即胜。'],
        ['终局判定', '无人即时获胜时，终局按顺序比较，平局再比下一项。'],
      ]}/>
    </div>
    <div class={['sizes lines', { single: !owns }]}>
      {@render fields(lengths, 'stacked')}
    </div>
    <WinConditions bind:this={conditions} settings={draft} {reading} {missingGoal} errors={fieldErrors} onchange={change} {showOwnership}/>
    {#if ruleError && !missingGoal}<p class="tone-error" tabindex="-1" role="alert">{sentence(ruleError)}</p>{/if}
  </section>

  {#snippet actions()}
    {#if !game.room.guest && (pending || invalid || undo)}
      <footer class="page-actions">
        <div class={['scope', { changed: pending && !reading, invalid }]}>
          <Icon name={reading ? 'lock' : 'info'} size={15}/>
          <span role="status" title={undo?.adjusted.join('、') ?? validation.error ?? undefined}>{message}</span>
          {#if undo}
            <button class="minor" in:reveal title={'撤回本次修改及自动调整的' + undo.adjusted.join('、')} onclick={undoAdjustment}>
              <Icon name="undo" size={14}/>撤回
            </button>
          {/if}
          {#if invalid}
            <button class="minor" onclick={showIssue}>{missingGoal ? '去设置' : '定位'}</button>
          {/if}
          {#if pending && (live || !undo)}
            <button class="minor" onclick={toggleInspect}>
              <Icon name={reading ? 'edit' : 'eye'} size={15}/>{reading ? '返回编辑' : '查看本局'}
            </button>
            {#if !live && !reading}
              <button class="minor" title="恢复当前对局设置" aria-label="恢复当前对局设置" onclick={restoreLive}>
                <Icon name="reset" size={15}/>恢复
              </button>
            {/if}
          {/if}
        </div>
        {#if live && pending && !reading}
          <button onclick={restoreLive}><Icon name="reset" size={15}/>恢复本局规则</button>
          <button class="accent" disabled={invalid || game.room.locked} onclick={() => game.applyDraftAndReset()}>应用并重置棋盘</button>
        {/if}
      </footer>
    {/if}
  {/snippet}
</SidePanel>

<style>
  .choice { gap: 10px; }
  .board-size { gap: 8px; }
  .objectives { gap: 6px; }
  .split { display: flex; align-items: center; gap: 6px; margin-left: auto; font-size: var(--fs-sm); color: var(--accent-strong); cursor: pointer; }
  .sizes { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 10px; align-items: start; }
  .sizes.lines { grid-template-columns: repeat(2,minmax(0,1fr)); margin-block: 4px; }
  .sizes.single { grid-template-columns: minmax(0, 1fr); }
  footer.page-actions { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); padding-top: 8px; }
  .scope {
    display: flex; flex-wrap: wrap; align-items: center; grid-column: 1 / -1; min-height: 26px; gap: 2px 6px;
    color: var(--fg-2); font-size: var(--fs-xs); transition: color var(--dur);
  }
  .scope.changed { color: var(--warn); }
  .scope.invalid { color: var(--danger); }
  .scope .minor { flex: none; min-height: 26px; padding: 4px; font-size: var(--fs-xs); }
  .scope span { flex: 1 1 8em; margin-right: auto; overflow-wrap: anywhere; }
  .page-actions > button {
    display: flex; align-items: center; justify-content: center; gap: 5px;
    padding-inline: 4px;
  }
  @container (max-width: 360px) {
    .sizes { gap: 6px; }
    .page-actions button { font-size: var(--fs-xs); }
    .page-actions > button :global(svg) { display: none; }
  }
</style>
