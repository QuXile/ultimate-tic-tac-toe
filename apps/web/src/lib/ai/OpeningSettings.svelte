<script lang="ts">
  import { checkSettings, describeSetting, EVALUATIONS, withDefaults, type Settings } from '@uttt/core';
  import { prefs } from '../prefs.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import { activeSettings, describeEvaluation, evaluationPresets } from '../settings/presets';
  import { settingsEqual } from '../settings/format';

  let { target, neural }: { target: 'fairness' | 'heatmap'; neural: boolean } = $props();
  const profile = $derived(EVALUATIONS[target]);
  const raw = $derived(prefs.appSettings);
  const compute = $derived(neural ? profile.fields.gnn : profile.fields.mcts);
  const tolerance = $derived(profile.tolerance);
  const defs = $derived([...compute, tolerance]);
  const values = $derived(withDefaults(profile.all, raw));
  const validate = (input: Settings) => checkSettings(profile.all, input);
  const current = $derived(activeSettings(defs, values));
  const direct = $derived(neural && values[profile.search] === 'value');
  const builtin = $derived(evaluationPresets(defs, target, neural));
  const group = $derived(direct ? '预测方式' : '采样方式');
  const samplingHelp = $derived.by(() => {
    const items = compute.filter(def => def.visibleWhen?.(values) !== false)
      .map(def => [def.label, describeSetting(def, values)] as [string, string]);
    if (direct) items.push(['预测结果', '直接预测只运行一次，不计作对弈样本，也不计算抽样误差。']);
    else if (!neural && values[profile.method] === 'quick')
      items.push(['如何看待误差', '同一批模拟共用搜索树，样本会相互影响。结果适合观察趋势，实际误差可能更大。']);
    else items.push(['换边对弈', '每一步重新搜索。只统计下完两局的组，暂停时未完成的组不计入样本。']);
    if (target === 'heatmap') items.push(['对称落点', '对称性成立时，对称落点共享结果。模型逐手对弈按格统计。']);
    return items;
  });

  function commit(changes: Settings) {
    const next = validate({ ...values, ...changes });
    if (next.ok && !settingsEqual(values, next.values)) prefs.setAppSettings(next.values);
  }
</script>

<PresetPicker group={'ai:' + target + (neural ? ':gnn' : '')} label="评估预设"
  {builtin} draft={current} describe={describeEvaluation} onapply={commit}/>
<SettingsForm {group} defs={compute} {values} {validate} onapply={commit}
  icons={{ [profile.method]: 'chart', [profile.search]: 'chart', [target + 'Playouts']: 'branch',
    [target + 'MovePlayouts']: 'search', [target + 'Visits']: 'search', [target + 'Exploration']: 'trial' }}>
  {#snippet help()}<SettingHelp title={group} items={samplingHelp}/>{/snippet}
</SettingsForm>
{#if !direct}
  <SettingsForm group="停止条件" defs={[tolerance]} {values} {validate} onapply={commit} icons={{ [tolerance.key]: 'balance' }}>
    {#snippet help()}
      <SettingHelp title="停止条件" items={[
        [tolerance.label, describeSetting(tolerance, values)],
        ['近似 95% 误差', '只衡量抽样波动，无法反映棋力差异或算法偏差。选择持续评估后，可在规则页手动暂停。'],
      ]}/>
    {/snippet}
  </SettingsForm>
{/if}
