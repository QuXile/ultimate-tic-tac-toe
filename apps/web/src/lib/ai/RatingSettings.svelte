<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import { describeSetting, formatCount, withDefaults, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params, type Detail } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import InlineSetting from '../settings/InlineSetting.svelte';
  import { locate } from '../settings/locate';
  import SettingBar from '../settings/SettingBar.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import { currentPreset } from '../settings/presets';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
  import { reviewImpact } from './initialAnalysis';
  import { ratings } from './ratings.svelte';
  import {
    analysisFields, automatic, automation, budgetFields, budgetPreview, checkedRating,
    engineFields, ratingOptions, ratingTime, solver, timeLabel,
  } from './ratingSettings';

  let { engine }: { engine: 'mcts' | 'gnn' } = $props();
  type Glyph = ComponentProps<typeof SettingRow>['icon'];
  const raw = $derived({ ...prefs.rating });
  const budget = $derived([...budgetFields, ...engineFields[engine]]);
  const budgetHelp = $derived(budget.filter(field => field.visibleWhen?.(raw) !== false)
    .map(field => [field.label, describeSetting(field, raw)] as const).filter(([, note]) => note));
  const describe = (field: SettingDef) => [field.label, describeSetting(field, {})] as const;
  const analysisHelp = [
    describe(automatic),
    ['分析强度', '预设调整初评用时和求解节点。自定义可调整追加用时与搜索参数。'],
    describe(solver),
    ['求解目标', '默认查最快胜、最长抵抗和保和步数是否唯一。完整求解列全保和步数。'],
    describe(automation),
  ] as const;
  const temporary = $derived(ratings.liveVisible && raw['visibility'] !== 'always');
  const builtin = [
    { id: 'quick', name: '快速', stepMs: 120, proofNodes: 250_000 },
    { id: 'normal', name: '常规', stepMs: 500, proofNodes: 2_000_000 },
    { id: 'deep', name: '深入', stepMs: 2000, proofNodes: 12_000_000 },
  ].map(({ id, name, ...values }) => ({ id, name, settings: withDefaults(ratingTime, values) }));
  const presets = $derived([...builtin, ...(prefs.presets['rating-time'] ?? [])]);
  const time = $derived(withDefaults(ratingTime, raw));
  const active = $derived(currentPreset(presets, time));

  function strength(select: HTMLSelectElement) {
    const chosen = presets.find(preset => preset.id === select.value);
    if (chosen) prefs.setRating(withDefaults(ratingTime, chosen.settings));
    else {
      select.value = active?.id ?? '';
      params.editAi('rating', 'budget');
    }
  }

  const records = $derived(Array.from({ length: ratings.limit }, (_, i) => ratings.record(i + 1)));
  function impact(values: Settings) {
    if (!records.length || ratings.issue) return '';
    const { kept, estimate, proof, both } = reviewImpact(records, ratingOptions(values, game.analysisModels));
    return [
      kept && kept + ' 步沿用', estimate && estimate + ' 步只重估', proof && proof + ' 步只补求解',
      both && both + ' 步重估并求解',
    ].filter(Boolean).join('，');
  }

  function presetSummary(preset: Settings) {
    const values = { ...raw, ...withDefaults(ratingTime, preset) };
    const n = Number(values['proofNodes']);
    const nodes = n % 10_000 ? formatCount(n) + ' 节点' : n / 10_000 + ' 万节点';
    return [timeLabel(values), values['goal'] !== 'off' ? nodes : '初评不求解', impact(values)].filter(Boolean).join(' · ');
  }

  function preview(field: SettingDef, values: Settings) {
    const key = field.key, time = budgetPreview(key, values, game.track.max);
    if (values[key] === raw[key] || !['stepMs', 'totalSec', 'proofNodes', 'iterations', 'visits'].includes(key))
      return time;
    const checked = checkedRating(values);
    const result = checked.ok && impact(checked.values);
    return result ? time + result + '。' : time;
  }
</script>

{#snippet item(field: SettingDef, icon: Glyph, name: Detail)}
  <InlineSetting {field} values={raw} {icon} locate={locate(name)}
    onchange={value => prefs.setRating({ [field.key]: value })}/>
{/snippet}

<div class="group">
  <SettingBar group="局面分析" scope={game.shared ? '仅本机' : undefined}
    disabled={analysisFields.every(field => field.default === raw[field.key])}
    onreset={() => prefs.setRating(withDefaults(analysisFields, {}))}>
    {#snippet help()}
      <SettingHelp title="局面分析" items={analysisHelp}/>
    {/snippet}
  </SettingBar>
  {@render item(automatic, 'clock', 'automatic')}
  <SettingRow name="budget" title="分析强度" icon="chart" summary={timeLabel(raw)}>
    {#snippet quick()}
      <select aria-label="分析强度" value={active?.id ?? ''} onchange={event => strength(event.currentTarget)}>
        {#if !active}<option value="" disabled>自定义</option>{/if}
        {#each presets as preset}<option value={preset.id} title={timeLabel(preset.settings)}>{preset.name}</option>{/each}
        <option value="custom">{active ? '自定义…' : '编辑自定义…'}</option>
      </select>
    {/snippet}
    <PresetPicker group="rating-time" label="用时预设" {builtin} draft={time}
      describe={presetSummary} onapply={settings => prefs.setRating(withDefaults(ratingTime, settings))}/>
    <SettingsForm defs={budget} values={raw} validate={checkedRating} onapply={changes => prefs.setRating(changes)} extraFor={preview}
      icons={{ limit: 'adjust', stepMs: 'clock', totalSec: 'clock', proofNodes: 'balance',
        idleSec: 'balance', idleAISeconds: 'search', iterations: 'branch', visits: 'search' }}
      headings={{ limit: '初评', [raw['goal'] === 'off' ? 'idleAISeconds' : 'idleSec']: '追加用时',
        mode: '神经网络', iterations: 'MCTS' }}>
      {#snippet help()}<SettingHelp title="分析强度" items={budgetHelp}/>{/snippet}
    </SettingsForm>
  </SettingRow>
  {@render item(solver, 'balance', 'solver')}
  {@render item(automation, 'search', 'automation')}
  {#if !ratings.canDeepen}
    <p class="tone-note">直接预测需开启精确求解才能深入。</p>
  {:else if raw['autoDeepen'] !== 'off' && raw['visibility'] === 'off' && !temporary}
    <p class="tone-note">显示评级后才会自动深入。</p>
  {/if}
</div>

<style>
  .group { display: grid; min-width: 0; gap: 3px; }
  select {
    flex: none; width: min(46%, var(--value-w)); min-width: 0; min-height: 32px;
    font-size: var(--fs-sm); font-weight: 400; padding-inline: 8px;
  }
  @container (max-width: 350px) {
    select { padding-inline: 5px; }
  }
  @media (pointer: coarse) {
    select { min-height: var(--control-h); }
  }
</style>
