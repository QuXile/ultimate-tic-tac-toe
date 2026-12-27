<script lang="ts">
  import { checkSettings, EVALUATIONS, formatMargin, withDefaults, type Settings } from '@uttt/core';
  import { prefs } from '../prefs.svelte';
  import { params } from '../params.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import { activeSettings, describeEvaluation, evaluationPresets } from '../settings/presets';
  import { settingsEqual } from '../settings/format';
  import Icon from '../Icon.svelte';

  let { target, neural }: { target: 'fairness' | 'heatmap'; neural: boolean } = $props();
  const profile = $derived(EVALUATIONS[target]);
  const raw = $derived(prefs.appSettings);
  const compute = $derived(neural ? profile.fields.gnn : profile.fields.mcts);
  const tolerance = $derived(profile.tolerance);
  const defs = $derived([...compute, tolerance]);
  const values = $derived(withDefaults(profile.all, raw));
  const validate = (input: Settings) => checkSettings(profile.all, input);
  const current = $derived(activeSettings(defs, values));
  const direct = $derived(neural && raw[profile.search] === 'value');
  const builtin = $derived(evaluationPresets(defs, target, neural));
  const goal = $derived(Number(raw[tolerance.key]));
  const paused = $derived(params.ruleTools.paused[target]);

  function commit(changes: Settings) {
    const next = validate({ ...values, ...changes });
    if (next.ok && !settingsEqual(values, next.values)) prefs.setAppSettings(next.values);
  }
</script>

{#key neural}
  <PresetPicker group={'ai:' + target + (neural ? ':gnn' : '')} label="评估预设"
    {builtin} draft={current} describe={describeEvaluation} onapply={commit}/>
{/key}
<SettingRow name="parameters" title="采样方式" icon="chart" summary={describeEvaluation(activeSettings(compute, values))}>
  <SettingsForm defs={compute} {values} {validate} onapply={commit}/>
  <p class="section-note">{neural ? '直接预测只运行一次，结果不会计为实战样本。'
    : '快速模拟适合观察趋势。共享搜索树会让样本相互影响，实际误差可能更大。'}</p>
  <p class="section-note">逐手对弈会在每一步重新搜索。每组换边下两局，只统计完整的组。</p>
</SettingRow>
{#if !direct}
  <SettingRow name="target" title="停止条件" icon="balance"
    summary={goal ? (target === 'heatmap' ? '每格' : '') + '近似 95% 误差 ' + formatMargin(goal) : '持续评估'}>
    {#snippet quick()}
      <select aria-label={tolerance.label} value={goal}
        onchange={event => prefs.setAppSettings({ [tolerance.key]: Number(event.currentTarget.value) })}>
        {#each tolerance.options! as o}<option value={o.value}>{o.label}</option>{/each}
      </select>
    {/snippet}
    <SettingsForm defs={[tolerance]} {values} {validate} onapply={commit}/>
    <p class="section-note">近似 95% 误差只衡量采样波动。持续评估不会自动停止，可以随时暂停。</p>
  </SettingRow>
  <div class="section-head">
    <span class="tone-note">在规则页查看结果</span>
    <button class="minor" disabled={!raw[profile.enabled]} onclick={() => params.ruleTools.paused[target] = !paused}>
      <Icon name={paused ? 'play' : 'pause'} size={14}/>{paused ? '继续评估' : '暂停评估'}
    </button>
  </div>
{/if}
{#if target === 'heatmap'}
  <p class="panel-note">对称性成立时，对称落点共享结果。模型逐手对弈按格统计。</p>
{/if}

<style>
  select { font-size: var(--fs-sm); padding-inline: 8px; max-width: 42%; }
</style>
