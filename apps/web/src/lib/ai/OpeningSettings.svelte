<script lang="ts">
  import { checkSettings, describeSetting, EVALUATIONS, withDefaults, type Settings } from '@uttt/core';
  import { openingEvaluation } from './evaluationTarget.svelte';
  import SearchDetails from './SearchDetails.svelte';
  import { prefs } from '../prefs.svelte';
  import InlineSetting from '../settings/InlineSetting.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import { activeSettings, describeEvaluation, evaluationPresets } from '../settings/presets';
  import { settingsEqual } from '../settings/format';

  let { target, neural }: { target: 'fairness' | 'heatmap'; neural: boolean } = $props();
  const opening = $derived(openingEvaluation(target));
  const profile = $derived(EVALUATIONS[target]);
  const linked = $derived(target === 'heatmap' && !prefs.appSettings['separateHeatmap']);
  const values = $derived(profile.effective(prefs.appSettings));
  const source = $derived(neural ? profile.fields.gnn : profile.fields.mcts);
  const inherited = $derived(source.filter(field => field !== profile.batch));
  const compute = $derived(!linked ? source : !neural && values[profile.method] === 'quick' ? [profile.batch] : []);
  const icons = $derived({ [profile.method]: 'chart', [profile.search]: 'chart', [profile.batch.key]: 'branch',
    [target + 'MovePlayouts']: 'search', [target + 'Visits']: 'search' } as const);
  const tolerance = $derived(neural
    ? { ...profile.tolerance, visibleWhen: (s: Settings) => s[profile.search] === 'verify' }
    : profile.tolerance);
  const defs = $derived([...source, tolerance]);
  const validate = (input: Settings) => checkSettings(profile.all, input);
  const current = $derived(activeSettings(defs, values));
  const direct = $derived(neural && values[profile.search] === 'value');
  const builtin = $derived(evaluationPresets(defs, target, neural));
  const group = $derived(direct ? '预测方式' : '采样方式');
  const samplingHelp = $derived.by(() => {
    const items = source.filter(def => def.visibleWhen?.(values) !== false)
      .map(def => [def.label, describeSetting(def, values)] as [string, string]);
    if (direct) items.push(['预测结果', '直接预测不计对弈样本和抽样误差。']);
    else if (!neural && values[profile.method] === 'quick')
      items.push(['如何看待误差', '同批模拟共用搜索树，实际误差可能更大。']);
    else items.push(['换边对弈', '每步重新搜索，只统计已完成的双局。']);
    if (target === 'heatmap' && !neural && values[profile.method] === 'quick')
      items.push(['对称落点', '等价落点共享模拟结果。']);
    return items;
  });

  function commit(changes: Settings) {
    const next = validate({ ...values, ...changes });
    if (!next.ok) return;
    // 跟随期间只写逐格的独立参数，保留上次单独设置的方式和每步强度。
    const writable = linked ? [profile.batch, tolerance] : defs;
    const updated = withDefaults(writable, next.values);
    if (!settingsEqual(withDefaults(writable, values), updated)) prefs.setAppSettings(updated);
  }
</script>

{#if target === 'heatmap'}
  <InlineSetting field={{ key: 'follow', label: '跟随当前评估', type: 'bool', default: true }}
    values={{ follow: linked }} icon="adjust" onchange={value => prefs.setAppSettings({ separateHeatmap: !value })}/>
{/if}
{#if linked}
  <SettingsForm bare reading defs={inherited} {values} {icons} onapply={commit}/>
{:else}
  <PresetPicker group={'ai:' + target + (neural ? ':gnn' : '')} label="评估预设"
    {builtin} draft={current} describe={describeEvaluation} onapply={commit}/>
{/if}
{#if compute.length}
  <SettingsForm {group} defs={compute} {values} {validate} {icons} onapply={commit}>
    {#snippet help()}<SettingHelp title={group} items={samplingHelp}/>{/snippet}
  </SettingsForm>
{/if}
{#if opening.plan}<SearchDetails plan={opening.plan}/>{/if}
{#if !direct}
  <SettingsForm group="停止条件" defs={[tolerance]} {values} {validate} onapply={commit} icons={{ [tolerance.key]: 'balance' }}>
    {#snippet help()}
      <SettingHelp title="停止条件" items={[
        [tolerance.label, describeSetting(tolerance, values)],
        ['近似 95% 误差', '仅反映抽样波动，不含算法偏差。持续评估可手动暂停。'],
      ]}/>
    {/snippet}
  </SettingsForm>
{/if}
