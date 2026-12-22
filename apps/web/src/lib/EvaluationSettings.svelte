<script lang="ts">
  import {
    EVALUATIONS, checkSettings, ruleById, withDefaults, type Settings,
  } from '@uttt/core';
  import { modelIssue } from '../../models/catalog';
  import { game } from './game.svelte';
  import { params, type EvaluationTarget } from './params.svelte';
  import { prefs } from './prefs.svelte';
  import { activeSettings, describeEvaluation, evaluationPresets } from './presets';
  import { settingsEqual } from './settings/format';
  import AiChoice from './AiChoice.svelte';
  import Icon from './Icon.svelte';
  import ModelField from './ModelField.svelte';
  import PresetPicker from './PresetPicker.svelte';
  import SettingAccess from './SettingAccess.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import PanelBody from './PanelBody.svelte';

  let { target }: { target: EvaluationTarget } = $props();
  const sections = [
    { id: 'rates', title: '局面胜率', icon: 'chart' },
    { id: 'fairness', title: '公平性', icon: 'balance' },
    { id: 'heatmap', title: '首步热力图', icon: 'board' },
  ] as const;
  const index = $derived(sections.findIndex(item => item.id === target));
  const map = $derived(target === 'heatmap');
  const position = $derived(target === 'rates');
  const config = $derived(map ? game.heatmapConfig : position ? game.config : game.fairnessConfig);
  const profile = $derived(EVALUATIONS[target]);
  const models = $derived(map ? game.heatmapModels : position ? game.hintModels : game.fairnessModels);
  const choices = $derived(profile.selector.options!.map(o => ({ id: String(o.value), name: o.label })));
  const active = $derived(String(prefs.appSettings[profile.selector.key]));
  const neural = $derived(active === 'gnn');
  const model = $derived(prefs.appSettings[profile.model]);
  const issue = $derived(neural && modelIssue(model, models));
  const fields = $derived([...(neural ? profile.gnn : profile.mcts), ...profile.shared]);
  const values = $derived(withDefaults(fields, prefs.appSettings));
  const mode = $derived(values[neural ? profile.search : profile.method]);
  let draft = $derived(values);
  const checked = $derived(checkSettings(fields, draft));
  const defaults = $derived(withDefaults(fields, {}));
  const builtin = $derived(evaluationPresets(fields, target, neural));

  function select(id: string) {
    const changes: Record<string, string> = { [profile.selector.key]: id };
    if (id === 'gnn' && modelIssue(model, models)) changes[profile.model] = models.available[0]!.id;
    void game.applyOptions(changes);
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
  <section class="block">
    <div class="section-head">
      <h3 class="block-title">评估算法</h3>
      {#if game.shared}<SettingAccess label="本机可改"/>{/if}
    </div>
    <AiChoice label={sections[index]!.title + '算法'} {choices} {active} {models} onselect={select}/>
    <p class="section-note">
      {#if position}
        优先评估当前局面，再补齐棋谱。对局、棋谱和图表共用本机结果。
      {:else}
        {config ? ruleById(config.ruleId).meta.name + ' · ' + config.settings['cols'] + ' × ' + config.settings['rows'] : '请先修正规则设置'}。
        {map ? '逐格比较落子后的形势。首步限制只影响可选标记。' : '评估规则页的空棋盘，包含当前的第一步限制。'}
      {/if}
    </p>
    {#if neural}
      <ModelField {models} value={model} onchange={id => game.applyOptions({ [profile.model]: id })}/>
    {/if}
    {#if position && game.rateIssue && !issue}
      <p class="tone-error" role="alert">{game.rateIssue}
        <button class="minor" onclick={() => game.retryRates()}>重试</button>
      </p>
    {/if}
  </section>
  {#if active !== 'off'}
    <section class="block">
      <div class="section-head">
        <h3 class="block-title"><Icon name="adjust" size={18}/>{neural ? '神经网络参数' : 'MCTS 参数'}</h3>
        {#if issue}<SettingAccess locked label="模型不可用 · 只读"/>
        {:else}
          <button class="minor" disabled={settingsEqual(draft, defaults)} onclick={() => commit(defaults)}>
            <Icon name="reset" size={14}/>恢复默认
          </button>
        {/if}
      </div>
      {#if !issue}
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
    <section class="block">
      <h3 class="block-title"><Icon name="help" size={18}/>如何看评估结果</h3>
      {#if neural}
        <p class="section-note">预测取决于模型对这套规则的掌握程度。模型给出的概率不计入对弈样本。</p>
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
</PanelBody>

<style>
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
  @container (max-width: 325px) { .scope button :global(svg) { display: none; } }
</style>
