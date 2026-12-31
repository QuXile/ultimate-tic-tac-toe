<script lang="ts">
  import { tick } from 'svelte';
  import { gameRule as rule, GOALS, ownershipBan, ruleName, type SettingDef, type Settings, type SettingValue } from '@uttt/core';
  import { editRules } from './edit';
  import WinConditions from './WinConditions.svelte';
  import { game } from '../game.svelte';
  import { settingsEqual } from '../settings/format';
  import { prefs } from '../prefs.svelte';
  import { params } from '../params.svelte';
  import { reveal } from '../motion';
  import FairnessMeter from './FairnessMeter.svelte';
  import Icon from '../Icon.svelte';
  import OpeningField from './OpeningField.svelte';
  import RulePresets from './RulePresets.svelte';
  import RoutingField from './RoutingField.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import SidePanel from '../SidePanel.svelte';
  const validation = $derived(prefs.draft);
  const changed = $derived(!settingsEqual(validation.config?.settings ?? prefs.settings, game.config.settings));
  const live = $derived(game.shared || !game.notStarted);
  const pending = $derived(changed && (live || !!validation.error));
  let body = $state<HTMLDivElement>();
  const reading = $derived(game.room.guest || (params.inspectRules && pending));
  const draft = $derived<Settings>(reading ? game.config.settings : prefs.settings);
  const fieldErrors = $derived<Readonly<Record<string, string>>>(reading ? {} : validation.fieldErrors);
  const ruleError = $derived(reading || Object.keys(fieldErrors).length > 0 ? null : validation.error);
  const invalid = $derived(!reading && validation.error !== null);
  const issues = $derived(rule.settings().filter(def => fieldErrors[def.key]).map(def => def.label));
  let adjustment = $state.raw<ReturnType<typeof editRules> | null>(null);
  const undo = $derived(!reading && adjustment?.next === draft ? adjustment : null);
  const missingGoal = $derived(!reading && !draft['winMacro'] && !draft['ranking'] && !Object.keys(GOALS).some(k => draft[k]));
  const message = $derived(reading ? '正在查看本局，未应用的修改已保留。'
    : missingGoal ? '请补选胜负条件。'
    : invalid ? (issues.length ? `请修正${issues.join('、')}。` : '请检查新局规则。')
    : undo ? '已同步调整' + (undo.adjusted.length === 1 ? '「' + undo.adjusted[0] + '」' : ' ' + undo.adjusted.length + ' 项设置') + '。'
    : !live ? '开局前修改规则，棋盘会同步更新。'
    : !pending ? '修改仅用于新局，应用前不影响本局。'
    : game.shared ? '编辑新局 · 全员重置棋盘，房间和座位不变。'
    : '编辑新局 · 应用后重置棋盘，可保留本局存档。');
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

  function change(values: Settings) {
    if (reading) return;
    if ('cols' in values || 'rows' in values) params.ruleTools.cursor = undefined;
    const edit = editRules(draft, values);
    adjustment = edit.adjusted.length ? edit : null;
    prefs.useConfig(edit.next);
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

{#snippet fields(defs: readonly SettingDef[])}
  <div class="field-list">
    {#key reading}
      <SettingsForm {defs} {reading} values={draft} errors={fieldErrors}
        onchange={setField}/>
    {/key}
  </div>
{/snippet}

<SidePanel panel="rules" bind:body title={reading ? '本局规则' : '规则'}>
  <section class="block choice">
    <FairnessMeter />
    <RulePresets {reading} {draft} {invalid} {live} onapply={values => {
      separate = false;
      params.ruleTools.cursor = undefined;
      prefs.useConfig(values);
      game.syncIdleDraft();
    }}/>
  </section>

  <section class="block board-size">
    <div class="section-head">
      <h3 class="block-title"><Icon name="board" size={18}/>棋盘与连线</h3>
      <SettingHelp title="棋盘与连线" items={[
        ['棋盘和宫的行列数相同', `当前有 ${cols} 列、${rows} 行，共 ${cols * rows} 宫。每宫 ${cols * rows} 格，整盘共 ${(cols * rows) ** 2} 格。`],
        ['连子长度', `横向、纵向或斜向连成一线所需的棋子数。选「自动」时取行列数中较小的一个，当前为 ${Math.min(cols, rows)}。`],
        ['三种连线', '宫内连线决定归属和落子限制。宫间连线必须跨过宫界。全盘连宫只看宫的归属。后两项可以独立设置长度。'],
        ['调整尺寸后', '自定义的首步限制和落子映射可能不再适用。请按新尺寸重新选格和指定目标宫，或恢复原尺寸。'],
      ]}/>
      <span class="tone-note num">每宫 {cols} × {rows} · 连 {draft['k'] || Math.min(cols, rows)} 子</span>
    </div>
    <div class="sizes">
      <SettingsForm compact {reading} defs={sizes} values={draft} errors={fieldErrors} onchange={setField}/>
    </div>
  </section>

  <section class="block">
    <div class="section-head">
      <h3 class="block-title"><Icon name="route" size={18}/>落子规则</h3>
      <SettingHelp title="落子规则" items={[
        ['首步限制', '先选宫，再选格。例如「四角宫」配「中央格」，在九宫棋盘上共有 4 个起点。落下首子后限制失效，不改变后续规则和 AI 适用范围。'],
        ['位置范围', '中央取最靠近中心的位置。外圈包括四角，边位去掉四角。2 × 2 只有角，边位也取整圈。'],
        ['逐宫自定义', '点击「编辑」可以给不同宫指定不同的格子。对称编辑会同时改变所有对称位置。'],
        ['首步热力图', '热力图比较所有可能的起点，包括受限格。修改首步限制只改变哪些格能选。若要双方机会接近，可以查看「最接近均衡」列出的起点。'],
        ['落子映射', '从首步起，每次落子的格号都决定对方下一手的目标宫。例如 3 × 3 棋盘上落在第 1 格，同号指引会送到第 1 宫，中心对称会送到第 9 宫。'],
      ]}/>
    </div>
    <div class="field-list">
      <OpeningField settings={draft} error={fieldErrors['firstBoards'] ?? fieldErrors['firstCells']} {reading}
        onchange={change}/>
      <RoutingField settings={draft} error={fieldErrors['routing']} {reading}
        onchange={routing => change({ routing })}/>
    </div>
  </section>
  <section class="block" bind:this={ownershipGroup}>
    <div class="section-head">
      <h3 class="block-title"><Icon name="ban" size={18}/>归属与禁落</h3>
      <SettingHelp title="归属与禁落" items={[
        ['不判归属', '停用依赖归属的禁落条件、分值和胜负条件。恢复归属时可重新选择，刚刚的联动调整也可以撤回。'],
        ['谁不能下', '条件按双方各自的视角判断。选「本方已连线」时，先连线的人不能再下，对方仍有机会。自由选宫也受相同限制。'],
        ['如何看棋盘', '实线框与底色标出当前落子宫。斜纹与右下角减号表示哪方不得落子。轮到另一方在此落子时只保留角标。灰色禁止符号表示双方都不能下。'],
        ['宫内与宫间', '只有宫内连线能改变落子限制和归属。宫间线不影响落子权限。'],
        ['归属与落子', '宫中央的大棋子表示归属。按归属限制时，每次易主或解除归属，双方能否落子都会随之更新。'],
        ['分别设置', '开启后可为先后手指定不同条件。关闭时，双方都采用先手的条件。'],
        ['无处可下', '下一方在全盘都不能落子时，立即结算，不跳过回合。'],
      ]}/>
      {#if !reading}
        <label class="split" title={split ? '关闭后双方都采用先手的条件' : '分别设置先手和后手的条件'}>
          <input type="checkbox" checked={split} onchange={event => toggleSeparate(event.currentTarget.checked)}/>
          分别设置禁落
        </label>
      {/if}
    </div>
    {@render fields([...ownership, ...limits])}
  </section>

  <section class="block objectives">
    <div class="section-head">
      <h3 class="block-title"><Icon name="trophy" size={18}/>计分与胜负</h3>
      <SettingHelp title="计分与胜负" items={[
        ['宫间连线与全盘连宫', '宫间连线由跨过宫界的连续棋子组成。全盘连宫由归属同一方的宫连成。长度只在对应的计分或胜负条件启用后生效。'],
        ['计分方式', '总分按当前棋盘上的数量和各项分值相乘后相加。单独比较某类线数时，只看条数。'],
        ['即时获胜', '每次落子后先检查。满足任意一项即胜，即使这手也触发了终局判定。'],
        ['终局判定', '如果无人即时获胜，达到结算条件时再按顺序比较。例如全盘连宫即胜，无人连成时比总分，同分再比宫数。'],
      ]}/>
    </div>
    <div class="sizes lines">
      <SettingsForm compact {reading} defs={lengths} values={draft} errors={fieldErrors} onchange={setField}/>
      {#if !owns}
        <div class="inactive">全盘连宫<span class="tone-note">不判归属时停用</span></div>
      {/if}
    </div>
    <WinConditions bind:this={conditions} settings={draft} {reading} {missingGoal} errors={fieldErrors} onchange={change} {showOwnership}/>
    {#if ruleError && !missingGoal}<p class="tone-error" tabindex="-1" role="alert">{ruleError}</p>{/if}
  </section>

  {#snippet actions()}
    {#if !game.room.guest}
      <footer class={['page-actions', { idle: !live }]}>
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
        {#if live && reading}
          <div class="draft num" in:reveal>
            <span>待应用的新局</span>
            <strong>{validation.config ? ruleName(validation.config.settings, prefs.presets['rules']) : '待修正'} · {prefs.settings['cols']} × {prefs.settings['rows']}</strong>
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
  .objectives { gap: 6px; }
  .split { display: flex; align-items: center; gap: 6px; margin-left: auto; font-size: var(--fs-sm); color: var(--accent-strong); cursor: pointer; }
  .sizes { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 10px; align-items: start; }
  .sizes.lines { grid-template-columns: repeat(2,minmax(0,1fr)); margin-block: 4px; }
  .inactive { display: grid; align-content: start; gap: 3px; color: var(--fg-2); }
  .inactive span { display: flex; align-items: center; min-height: var(--control-h); }
  footer.page-actions { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); padding-top: 8px; }
  footer.idle { padding-bottom: 8px; }
  .scope {
    display: flex; flex-wrap: wrap; align-items: center; grid-column: 1 / -1; min-height: 26px; gap: 2px 6px;
    color: var(--fg-2); font-size: var(--fs-xs); transition: color var(--dur);
  }
  .scope.changed { color: var(--warn); }
  .scope.invalid { color: var(--danger); }
  .scope .minor { flex: none; min-height: 26px; padding: 4px; font-size: var(--fs-xs); }
  .scope span { flex: 1 1 8em; margin-right: auto; }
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
