<script lang="ts">
  import {
    DEFAULT_EVALUATION, EVALUATIONS, checkSettings, ruleName, evaluationIssue, STRATEGIES, resolveStrategy, withDefaults, type Settings,
  } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params, type EvaluationTarget } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { activeSettings, describeEvaluation, evaluationPresets } from '../settings/presets';
  import { settingsEqual } from '../settings/format';
  import AiChoice from './AiChoice.svelte';
  import Icon from '../Icon.svelte';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import PanelBody from '../PanelBody.svelte';
  import { CALIBRATION_MAX, CALIBRATION_MIN, calibrationFor } from './calibration';

  let { target }: { target: EvaluationTarget } = $props();
  let pending = $state<string | null>(null);
  const purposes = [
    { id: 'rates', title: '局面胜率', icon: 'chart' },
    { id: 'fairness', title: '公平性', icon: 'balance' },
    { id: 'heatmap', title: '首步热力图', icon: 'board' },
  ] as const;
  const sections = [{ id: 'default', title: '默认', icon: 'adjust' }, ...purposes] as const;
  const choices = [{ id: 'mcts', name: 'MCTS' }, { id: 'gnn', name: '神经网络' }];
  const index = $derived(sections.findIndex(item => item.id === target));
  const common = $derived(target === 'default');
  const map = $derived(target === 'heatmap');
  const position = $derived(target === 'rates');
  const config = $derived(map ? game.heatmapConfig : target === 'fairness' ? game.fairnessConfig : game.config);
  const displayed = $derived(map ? game.fairnessConfig ?? config : config);
  const profile = $derived(target === 'default' ? DEFAULT_EVALUATION : EVALUATIONS[target]);
  const models = $derived(modelsFor(target));
  const raw = $derived(prefs.appSettings);
  const resolved = $derived(profile.resolve(raw));
  const neural = $derived(resolved.neural);
  const mode = $derived(resolved.mode);
  const active = $derived(neural ? 'gnn' : 'mcts');
  const model = $derived(resolved.values[profile.model]);
  const strategy = $derived(String(resolved.values[profile.strategy] ?? 'auto'));
  const issue = $derived(evaluationIssue(profile.budget(raw), models));
  const fields = $derived(profile.fields(raw).filter(d => d.key !== profile.strategy));
  const values = $derived(withDefaults(fields, resolved.values));
  const visible = $derived(fields.some(d => d.visibleWhen?.(values) !== false));
  const affected = $derived(purposes.filter(({ id }) => raw[EVALUATIONS[id].enabled] &&
    raw[EVALUATIONS[id].engine] === 'default').map(p => p.title).join('、'));
  const calibration = $derived(config && calibrationFor(config, strategy));
  const range = [CALIBRATION_MIN, CALIBRATION_MAX].map(n => n.toLocaleString('zh-CN')).join(' 到 ');
  const calibrationNote = $derived(!calibration ? '仅适用于标准规则和宫内连线的专用策略。本局显示原始比例。'
    : mode !== 'quick' ? '逐手对弈按实际结果统计。切回快速模拟后可用。'
    : '根据强 AI 的对局结果修正胜、和、负概率。关闭后显示原始模拟比例。');
  let draft = $derived(values);
  const checked = $derived(checkSettings(fields, draft));
  const defaults = $derived(withDefaults(fields, {}));
  const builtin = $derived(evaluationPresets(fields, target, neural));

  function modelsFor(id: EvaluationTarget) {
    return id === 'heatmap' ? game.heatmapModels : id === 'fairness' ? game.fairnessModels : game.hintModels;
  }

  function engineName(id: EvaluationTarget) {
    const p = id === 'default' ? DEFAULT_EVALUATION : EVALUATIONS[id];
    const r = p.resolve(raw);
    if (r.neural) return game.modelName(String(r.values[p.model]));
    const key = resolveStrategy(modelsFor(id).profile, 'mcts', r.values[p.strategy]);
    return key ? key === 'classic' ? STRATEGIES[key][1] : 'MCTS · ' + STRATEGIES[key][1] : 'MCTS';
  }

  function summary(id: EvaluationTarget) {
    const p = id === 'default' ? DEFAULT_EVALUATION : EVALUATIONS[id];
    const r = p.resolve(raw);
    if (!r.on) return '已关闭';
    const method = r.mode === 'quick' ? '快速模拟' : r.mode === 'value' ? '直接预测' : r.mode === 'puct' ? '引导搜索' : '逐手对弈';
    const reason = evaluationIssue(p.budget(raw), modelsFor(id));
    return reason || engineName(id) + ' · ' + method;
  }

  function detail(id: typeof purposes[number]['id']) {
    const profile = EVALUATIONS[id];
    const { values, on } = profile.resolve(raw);
    if (!on) return '已关闭';
    const issue = evaluationIssue(profile.budget(raw), modelsFor(id));
    if (issue) return issue;
    const method = describeEvaluation(activeSettings(profile.fields(values), values));
    return engineName(id) + ' · ' + method;
  }

  function select(id: string, key?: string) {
    void game.applyOptions({ [profile.engine]: id, [id === 'gnn' ? profile.model : profile.strategy]: key! });
  }

  function commit(changes: Settings = draft) {
    const next = checkSettings(fields, { ...values, ...changes });
    if (!next.ok) return;
    draft = next.values;
    if (!settingsEqual(values, next.values)) void game.applyOptions(next.values);
  }
</script>

<div class="scope" role="group" aria-label="评估对象" style:--slot={index} style:--count={sections.length}>
  {#each sections as item}
    <button aria-pressed={target === item.id} onclick={() => params.editAi(item.id)}>
      <Icon name={item.icon} size={15}/>{item.title}
    </button>
  {/each}
</div>

<PanelBody topic={target}>
  {#if common}
    <section class="block">
      <div class="section-head">
        <h3 class="block-title">评估用途</h3>
        <SettingHelp title="评估用途" items={[
          ['跟随默认', '共用评估方式和每步搜索强度。各用途独立控制开关、模拟量和停止条件。'],
          ['单独设置', '复制当前默认方法，随后可独立修改。恢复跟随时，仍保留该用途的计算上限。'],
          ['计算位置', '只在本机计算。局面胜率跟随当前对局。公平性和热力图跟随正在查看的规则。'],
        ]}/>
        {#if game.shared}<SettingAccess label="本机可改"/>{/if}
      </div>
      <div class="uses">
        {#each purposes as item}
          {const p = $derived(EVALUATIONS[item.id])}
          {const description = $derived(detail(item.id))}
          <div class="use">
            <button onclick={() => params.editAi(item.id)} title={description}>
              <Icon name={item.icon} size={17}/>
              <strong>{item.title}</strong>
              <small>{raw[p.engine] === 'default' ? '跟随默认' : '单独设置'}</small>
              <Icon name="chevronRight" size={15}/>
              <span class="truncate num">{description}</span>
            </button>
            <input class="toggle" type="checkbox" aria-label={item.title} checked={raw[p.enabled] === true}
              onchange={event => game.applyOptions({ [p.enabled]: event.currentTarget.checked })}/>
          </div>
        {/each}
      </div>
    </section>
  {:else}
    <section class="block">
      <SettingsForm defs={[{ key: profile.enabled, label: sections[index]!.title, type: 'bool', default: true }]}
        values={raw} onchange={(key, value) => game.applyOptions({ [key]: value })}/>
      <p class="section-note">
        {#if position}
          优先评估当前局面，再补齐棋谱。对局、棋谱和图表共用本机结果。
        {:else}
          {config && displayed ? ruleName(displayed.settings, prefs.presets['rules']) + ' · ' + config.settings['cols'] + ' × ' + config.settings['rows'] : '请先修正规则设置'}。
          {map ? '逐格比较落子后的形势。首步限制只影响可选标记。' : '按当前首步限制评估开局。不同起点可能影响双方胜率。'}
        {/if}
      </p>
      {#if resolved.on}
        <div class="segments source" role="group" aria-label="方法来源" style:--count={2} style:--slot={resolved.follows ? 0 : 1}>
          <button aria-pressed={resolved.follows} onclick={() => game.applyOptions({ [profile.engine]: 'default' })}>跟随默认</button>
          <button aria-pressed={!resolved.follows} onclick={() => resolved.follows && game.applyOptions(profile.snapshot(raw))}>单独设置</button>
        </div>
        {#if resolved.follows}
          <div class="section-head">
            <strong class={['truncate', { 'tone-error': issue }]}>{summary(target)}</strong>
            <button class="minor" onclick={() => params.editAi('default')}>修改默认<Icon name="chevronRight" size={14}/></button>
          </div>
          {#if issue}
            <button onclick={() => game.applyOptions({ [profile.engine]: 'mcts', [profile.strategy]: 'auto' })}>此项单独改用 MCTS</button>
          {/if}
        {/if}
        {#if position && game.rateIssue && !issue}
          <p class="tone-error" role="alert">{game.rateIssue}
            <button class="minor" onclick={() => game.retryRates()}>重试</button>
          </p>
        {/if}
      {/if}
    </section>
  {/if}
  {#if resolved.on}
    {#if !resolved.follows}
      <section class="block">
        <div class="section-head">
          <h3 class="block-title">{common ? '默认方法' : '评估算法'}</h3>
          <SettingHelp title="评估方法" items={[
            ['快速模拟', '同一批共用一棵搜索树，适合观察趋势。默认标准规则下，这种模拟容易低估和棋。'],
            ['逐手对弈', '每步重新搜索，耗时更长。每组交换先后手，只统计完整的一组。'],
            ['神经网络', '直接预测通常只算一次。空盘时比较合法首步后的局面，取先手预计得分最高的一步。可用引导搜索分析后续走法，或用逐手对弈验证。'],
          ]}/>
        </div>
        {#if common}
          <p class="section-note">{affected ? '修改后将更新' + affected + '。' : '目前没有开启的项目跟随默认方法。'}</p>
        {/if}
        <AiChoice label={sections[index]!.title + '算法'} role={common ? '默认评估' : sections[index]!.title}
          {choices} {active} {models} config={displayed} bind:pending
          value={neural ? model : strategy} remember={id => raw[id === 'gnn' ? profile.model : profile.strategy]}
          onselect={select}/>
      </section>
    {/if}
    {#if !pending && visible}
      <section class="block">
        <div class="section-head">
          <h3 class="block-title"><Icon name="adjust" size={18}/>{resolved.follows ? '计算上限' : neural ? '神经网络参数' : 'MCTS 参数'}</h3>
          {#if issue}<SettingAccess locked label={neural ? '模型不可用 · 只读' : '请先选择策略'}/>
          {:else}
            <button class="minor" disabled={settingsEqual(draft, defaults)} onclick={() => commit(defaults)}>
              <Icon name="reset" size={14}/>恢复默认
            </button>
          {/if}
        </div>
        {#if !common && !resolved.follows && !issue}
          {#key active}
            <PresetPicker group={'ai:' + target + (neural ? ':gnn' : '')} label="评估预设"
              {builtin} draft={activeSettings(fields, checked.values)} invalid={!checked.ok}
              describe={describeEvaluation} onapply={commit}/>
          {/key}
        {/if}
        <div class="field-list">
          <SettingsForm defs={fields} values={draft} reading={!!issue} errors={checked.errors}
            onchange={(key, value) => draft = { ...draft, [key]: value }} oncommit={() => commit()}/>
        </div>
      </section>
    {/if}
    {#if !pending && position && !neural}
      <section class="block">
        <div class="section-head">
          <h3 class="block-title">概率校准</h3>
          <SettingHelp title="概率校准" items={[
            ['为什么需要校准', '快速模拟常低估和棋。比如，一批局面模拟出的平均和棋率是 25%，强 AI 实际下完却有约一半和棋。校准用这类差异修正预测。'],
            ['怎样修正', '综合当前手数、胜和负次数和模拟总数，估计强 AI 继续对弈的结果。单局仍可能出现意外，双方棋力也会影响胜率。'],
            ['何时生效', '适用于标准规则和宫内连线的快速模拟。两者都可自定义首步限制，宫内连线从第 7 手起校准。每步实际模拟 ' + range + ' 次时生效，超出范围沿用原始比例。终局始终显示实际结果。'],
            ['哪些地方会改变', '对局、棋谱、图表和导出的图片同步更新。切换时复用已有模拟，棋手选点、落子建议、公平性和热力图不变。此开关保存在本机，独立于预设。'],
          ]}/>
        </div>
        <SettingsForm defs={[{ key: 'calibration', type: 'bool', default: true, label: '校准 MCTS 胜率', description: calibrationNote }]}
          values={{ calibration: prefs.calibration }} disabled={!calibration || mode !== 'quick'}
          onchange={(_, enabled) => prefs.setCalibration(enabled === true)}/>
        {#if calibration && mode === 'quick'}
          <p class="section-note">{calibration === 'scoring' ? '第 7 手起，' : ''}每步实际模拟 {range} 次时生效。超出范围显示原始比例。</p>
        {/if}
      </section>
    {/if}
    {#if !pending && !common}
    <section class="block">
      <h3 class="block-title"><Icon name="help" size={18}/>如何看评估结果</h3>
      {#if neural}
        <p class="section-note">预测取决于模型对这套规则的掌握程度。模型给出的概率不计入对弈样本。</p>
        {#if !position && !issue}
          <p class="section-note">{map ? '热力图适合比较趋势。' : '空盘预测可能低估先手优势。'}比较相近的起点时，建议用逐手对弈复核。</p>
        {/if}
      {:else}
        <p class="section-note">每次模拟都走到终局，和棋单独统计。抽样误差只反映结果的波动，实战胜率还取决于双方棋力。</p>
      {/if}
      {#if !position && mode !== 'value'}
        {#if values[target + 'Tolerance'] === 0}
          <p class="section-note">{map ? '轮流评估所有起点。' : ''}持续评估会增加耗电。离开规则页或切到后台时暂停。改回自动停止时沿用已有样本。</p>
        {:else}
          <p class="section-note">{map ? '每格单独判断，达标后跳过。' : ''}至少 8 批、100 个样本后开始检查。此后批次总数每增加 25% 检查一次。连续三次误差和读数波动都达标后停止。</p>
        {/if}
      {/if}
      {#if mode === 'duel' || mode === 'verify'}
        <p class="section-note">只统计完整的换边对局。{map ? '逐格对弈耗时较长，建议先用快速模拟或直接预测。' : '一组两局算一批。'}</p>
      {/if}
    </section>
    {/if}
  {/if}
</PanelBody>

<style>
  .source { display: flex; }
  .source button { flex: 1; }
  .use { display: flex; align-items: center; gap: 14px; }
  .use + .use { border-top: 1px solid var(--line); }
  .use button {
    flex: 1; display: grid; gap: 2px 7px; align-items: center; padding: 9px 5px;
    grid-template-columns: auto minmax(0, 1fr) auto auto; min-width: 0; border: 0;
    background: transparent; color: var(--fg); text-align: left;
  }
  .use button:hover { background: var(--accent-soft); }
  .use button > :global(svg), .use small { color: var(--accent-strong); }
  .use span { grid-column: 2 / -1; color: var(--fg-2); font-size: var(--fs-sm); }
  .use input { flex: none; }
  .scope {
    position: relative; flex: none; display: flex; padding-inline: var(--panel-x);
    border-bottom: 1px solid var(--line); animation: panel-in var(--dur) var(--ease);
  }
  .scope::after {
    content: ''; position: absolute; bottom: 0; left: var(--panel-x); width: calc((100% - 2 * var(--panel-x)) / var(--count));
    height: 2px; background: var(--accent); pointer-events: none;
    transform: translateX(calc(var(--slot) * 100%)); transition: transform var(--reveal) var(--settle);
  }
  .scope button {
    display: flex; justify-content: center; align-items: center; flex: 1; gap: 5px;
    background: none; border: 0; border-radius: 0; min-height: 41px; padding: 4px 0;
    color: var(--fg-2); font-size: var(--fs-sm); white-space: nowrap;
  }
  .scope button:hover, .scope button[aria-pressed=true] { color: var(--accent-strong); }
  .scope button[aria-pressed=true] { font-weight: 600; }
  @container (max-width: 375px) { .scope button :global(svg) { display: none; } }
</style>
