<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import { CANDIDATE_MARKS, describeSetting, formatCount, HINT_SETTINGS, withDefaults, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { stamp } from '../motion';
  import { params, type Detail } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import InlineSetting from '../settings/InlineSetting.svelte';
  import RatingMark from '../match/RatingMark.svelte';
  import ResultMark from '../match/ResultMark.svelte';
  import SettingBar from '../settings/SettingBar.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import { currentPreset } from '../settings/presets';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
  import { reviewImpact } from './initialAnalysis';
  import { ratings } from './ratings.svelte';
  import {
    analysisFields, automatic, automation, board, boardCurrent, boardHover, bothMarks, budgetFields, budgetPreview, checkedRating, displayFields, engineFields,
    exact, odds, oddsMode, oddsPatch, ratingOptions, ratingTime, solver, timeLabel, visibility,
  } from './ratingSettings';

  let { engine, method }: { engine: 'mcts' | 'gnn'; method: Snippet } = $props();
  type Glyph = ComponentProps<typeof SettingRow>['icon'];
  const raw = $derived({ ...prefs.rating });
  const displays = $derived<Settings>({ ...raw, odds: oddsMode(raw), hintMarks: prefs.appSettings['hintMarks']! });
  const budget = $derived([...budgetFields, ...engineFields[engine]]);
  const budgetHelp = $derived(budget.filter(field => field.visibleWhen?.(raw) !== false)
    .map(field => [field.label, describeSetting(field, raw)] as const).filter(([, note]) => note));
  const describe = (field: SettingDef) => [field.label, describeSetting(field, {})] as const;
  const analysisHelp = [
    describe(automatic),
    ['分析强度', '预设只调整初评用时和求解节点数。选自定义可调整追加用时和搜索参数。'],
    ['分析方法', 'MCTS 模拟后续对局，神经网络可直接预测或引导搜索。切换方法后重新估算，已有证明保留。'],
    describe(solver),
    ['求解目标', '默认查最快胜、最长抵抗和保和步数是否唯一。完整求解还会列全保和步数，耗时更长。'],
    describe(automation),
  ] as const;
  const displayGroup = [...displayFields, CANDIDATE_MARKS];
  const displayHelp = [odds, exact, visibility, bothMarks, board, boardCurrent, boardHover, CANDIDATE_MARKS].map(describe);
  const hintHelp = [
    ...HINT_SETTINGS.map(describe),
    ['与棋谱共用分析', '蓝色光晕标出推荐位置，格子中央的标记与分析页一致。无论实际选哪一着，棋谱都沿用这次分析。'],
    ['何时提示', '两种回合分别保存延迟，切换自动建议范围会保留已填的时间。若到时还没算完，算好后才显示。'],
  ] as const;
  const hintBlock = $derived(game.room.hintBlock(game.aiTurn));
  const temporary = $derived(ratings.liveVisible && raw['visibility'] !== 'always');
  const builtin = [
    { id: 'quick', name: '快速', stepMs: 120, proofNodes: 250_000 },
    { id: 'normal', name: '常规', stepMs: 500, proofNodes: 2_000_000 },
    { id: 'deep', name: '深入', stepMs: 2000, proofNodes: 12_000_000 },
  ].map(({ id, name, ...values }) => ({ id, name, settings: withDefaults(ratingTime, values) }));
  const presets = $derived([...builtin, ...(prefs.presets['rating-time'] ?? [])]);
  const time = $derived(withDefaults(ratingTime, raw));
  const active = $derived(currentPreset(presets, time));

  function commit({ hintMarks, ...changes }: Settings) {
    if (hintMarks !== undefined) prefs.setAppSettings({ hintMarks });
    if (!Object.keys(changes).length) return;
    if ('visibility' in changes) ratings.hideForGame();
    prefs.setRating('odds' in changes ? oddsPatch(String(changes['odds'])) : changes);
  }

  function strength(select: HTMLSelectElement) {
    const chosen = presets.find(preset => preset.id === select.value);
    if (chosen) commit(withDefaults(ratingTime, chosen.settings));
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
    if (values[key] === raw[key] || !['stepMs', 'totalSec', 'proofNodes', 'iterations', 'visits', 'exploration'].includes(key))
      return time;
    const checked = checkedRating(values);
    const result = checked.ok && impact(checked.values);
    return result ? time + '本分支已有分析中，' + result + '。' : time;
  }

  // 从棋盘或分析页跳来时，直接定位到对应控件。离开后只清理自己的定位请求。
  function locate(name?: Detail) {
    return (control: HTMLElement) => {
      const target = params.detail;
      if (!target?.pinned || target.name !== name) return;
      const frame = requestAnimationFrame(() => {
        if (params.detail !== target) return;
        control.focus({ preventScroll: true });
        control.scrollIntoView({ block: 'center', inline: 'nearest' });
      });
      const release = () => { if (params.detail === target) params.detail = null; };
      control.addEventListener('blur', release);
      return () => {
        cancelAnimationFrame(frame);
        control.removeEventListener('blur', release);
      };
    };
  }
</script>

{#snippet header(title: string, fields: readonly SettingDef[], items: readonly (readonly [string, string])[])}
  <SettingBar group={title} disabled={fields.every(field => field.default === displays[field.key])}
    onreset={() => commit(withDefaults(fields, {}))}>
    {#snippet help()}
      <SettingHelp {title} {items}/>
      {#if fields === analysisFields && game.shared}<SettingAccess label="仅本机"/>{/if}
    {/snippet}
  </SettingBar>
{/snippet}

{#snippet item(field: SettingDef, icon: Glyph, name?: Detail)}
  <InlineSetting {field} values={displays} {icon} locate={locate(name)}
    onchange={value => commit({ [field.key]: value })}>
    {#if field === bothMarks}
      {#key displays[field.key]}
        <span class="sample" in:stamp aria-hidden="true">
          {#if displays[field.key]}<RatingMark grade="best" size={18}/>{/if}
          <ResultMark result="draw" size={18}/>
        </span>
      {/key}
    {/if}
  </InlineSetting>
{/snippet}

<div class="group">
  {@render header('分析', analysisFields, analysisHelp)}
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
      describe={presetSummary} onapply={settings => commit(withDefaults(ratingTime, settings))}/>
    <p class="section-note">预设只调整初评用时和求解节点数。保留已有证明，逐步更新估分。</p>
    <SettingsForm defs={budget} values={raw} validate={checkedRating} onapply={commit} extraFor={preview}
      icons={{ limit: 'adjust', stepMs: 'clock', totalSec: 'clock', hintMs: 'hint', proofNodes: 'balance',
        idleSec: 'balance', idleAISeconds: 'search', iterations: 'branch', visits: 'search', exploration: 'trial' }}
      headings={{ limit: '初评', [raw['goal'] === 'off' ? 'idleAISeconds' : 'idleSec']: '追加用时',
        mode: '神经网络', iterations: 'MCTS' }}>
      {#snippet help()}<SettingHelp title="分析强度" items={budgetHelp}/>{/snippet}
    </SettingsForm>
  </SettingRow>
  {@render method()}
  {@render item(solver, 'balance', 'solver')}
  {@render item(automation, 'search', 'automation')}
  {#if !ratings.canDeepen}
    <p class="tone-note">直接预测无需复查。开启精确求解后可深入。</p>
  {:else if raw['autoDeepen'] !== 'off' && raw['visibility'] === 'off' && !temporary}
    <p class="tone-note">评级已关闭，自动深入会等到显示评级后开始。</p>
  {/if}
</div>

<div class="group">
  {@render header('显示', displayGroup, displayHelp)}
  {@render item(odds, 'chart', 'odds')}
  {@render item(exact, 'check', 'exact')}
  {@render item(visibility, 'eye', 'visibility')}
  {#if !game.notStarted}
    {#if ratings.permission}
      <p class="tone-warning">{ratings.permission}</p>
    {:else if temporary || ratings.hidden}
      <button class="minor temporary" onclick={() => temporary ? ratings.hideForGame() : ratings.revealForGame()}>
        {temporary ? '结束本局临时查看' : '仅本局显示'}
      </button>
    {/if}
  {/if}
  {@render item(bothMarks, 'rating')}
  <h4>棋盘标记<small>对局与分析共用</small></h4>
  {@render item(board, 'history', 'marks')}
  {@render item(boardCurrent, 'hint')}
  {@render item(boardHover, 'eye')}
  {@render item(CANDIDATE_MARKS, 'board', 'hintContent')}
</div>

<div class="group">
  <SettingsForm group="落子建议" defs={HINT_SETTINGS} values={prefs.appSettings} onapply={changes => prefs.setAppSettings(changes)}
    icons={{ hintTurns: 'hint', hintDelaySeconds: 'clock', aiHintDelaySeconds: 'clock' }}
    controls={{ hintTurns: locate('suggestions') }}>
    {#snippet help()}<SettingHelp title="落子建议" items={hintHelp}/>{/snippet}
  </SettingsForm>
  {#if hintBlock}<p class="tone-warning">{hintBlock}</p>{/if}
</div>

<style>
  .group { display: grid; min-width: 0; gap: 3px; }
  .group + .group { border-top: 1px solid var(--line); padding-top: 10px; }
  h4 { display: flex; align-items: baseline; gap: 8px; margin: 4px 0 0; font-size: var(--fs-sm); }
  h4 small { font-size: var(--fs-xs); font-weight: 400; color: var(--fg-2); }
  .sample { display: flex; align-items: center; gap: 2px; transform-origin: left center; }
  select {
    flex: none; width: min(46%, var(--value-w)); min-width: 0; min-height: 32px;
    font-size: var(--fs-sm); font-weight: 400; padding-inline: 8px;
  }
  .temporary { justify-self: end; padding: 3px 0 5px; font-size: var(--fs-sm); }
  @container (max-width: 350px) {
    select { padding-inline: 5px; }
  }
  @media (pointer: coarse) {
    select { min-height: var(--control-h); }
  }
</style>
