<script lang="ts">
  import {
    HINT_SETTINGS, LOSS_LIMITS, CALIBRATION_MIN, CALIBRATION_MAX, calibrationFor, formatCount, proofFeatures, withDefaults,
    type Settings,
  } from '@uttt/core';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import { autoFields, checkedRating, engineFields, gradingFields, markFields, rateFields, ratingTime, solverInfo, timeLabel } from './ratingSettings';
  import AppFields from '../settings/AppFields.svelte';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';

  let { engine }: { engine: 'mcts' | 'gnn' } = $props();
  const raw = $derived(prefs.rating);
  const neural = $derived(engine === 'gnn');
  const direct = $derived(neural && raw['mode'] === 'value');
  const calibration = $derived(calibrationFor(game.config, String(raw['mcts'])));
  const hintBlock = $derived(game.room.hintBlock(game.aiTurn));
  const options = $derived(prefs.options);
  const parameters = $derived(engineFields[engine]);
  const marks = $derived(direct ? markFields : [...markFields, ...gradingFields]);
  const builtin = [
    { id: 'quick', name: '快速', stepMs: 120, proofNodes: 250_000 },
    { id: 'normal', name: '常规', stepMs: 500, proofNodes: 2_000_000 },
    { id: 'deep', name: '深入', stepMs: 2000, proofNodes: 12_000_000 },
  ].map(({ id, name, ...values }) => ({ id, name, settings: withDefaults(ratingTime, values) }));

  function commit(changes: Settings) { prefs.setRating(changes); }

  const delay = (ms: number | null) => ms === null ? '手动' : !ms ? '立即' : ms / 1000 + ' 秒';
  const goal = $derived(raw['goal'] === 'outcome' ? '仅胜负' : '胜负与步数');
  const features = $derived(solverInfo(proofFeatures(game.position, Number(raw['proofNodes']))));
  const timing = $derived(timeLabel(raw) + ' · ' + goal + ' · ' + (raw['prove'] ? formatCount(Number(raw['proofNodes'])) + ' 节点' : '不另行求解'));
  const algorithm = $derived(neural ? direct ? '直接预测' : '引导搜索 · 每个落点 ' + raw['visits'] + ' 次访问'
    : '每个落点 ' + formatCount(Number(raw['iterations'])) + ' 次' + (raw['calibrate'] && calibration ? ' · 开启校准' : ' · 原始比例'));
</script>

<SettingRow name="parameters" title={neural ? '模型推理' : '模拟与校准'} icon="chart" summary={algorithm}>
  <SettingsForm defs={parameters} values={raw} validate={checkedRating} onapply={commit}>
    {#snippet help()}
      {#if !neural}<SettingHelp title="概率校准" items={[
        ['为什么需要校准', '快速模拟常低估和棋。校准用强 AI 实战结果修正胜、和、负的比例，使同类局面的预测更接近实际结果。'],
        ['如何生效', '分别校准两轮完整复查，再取平均。只对支持的规则、策略和模拟次数生效。超出范围使用原始比例。'],
        ['影响哪些结果', '落点排序、建议、评级、胜率与导出同步更新。切换时不重新搜索，不改变棋手选点、终局证明或开局统计。'],
      ]}/>{/if}
    {/snippet}
  </SettingsForm>
  {#if !neural}
    <p class="section-note">{!calibration ? '当前规则或策略不适用，使用原始模拟比例。'
      : (calibration === 'scoring' ? '宫内连线从第 7 手开始，' : '') + '每轮实际模拟 ' +
      formatCount(CALIBRATION_MIN) + ' 至 ' + formatCount(CALIBRATION_MAX) + ' 次时可校准。'}</p>
  {:else}
    <p class="section-note">模型自带的校准随模型加载，独立于 MCTS 校准。模型预测不计作完整对局。</p>
  {/if}
</SettingRow>
<PresetPicker group="rating-time" label="用时预设" {builtin} draft={withDefaults(ratingTime, raw)}
  describe={timeLabel} onapply={commit}/>
<SettingRow name="budget" title="用时与求解" icon="clock" summary={timing}>
  <SettingsForm defs={ratingTime} values={raw} validate={checkedRating} onapply={commit}/>
  {#if raw['prove']}
    <details class="proof">
      <summary>求解器优化<span>自动启用 {features.filter(f => f.active).length} 项</span></summary>
      <p>所有规则都使用终局搜索和 α–β 剪枝。开局自动合并对称落点。额外优化按规则和节点上限匹配，独立于估算策略。</p>
      {#each features as feature}
        <div><b>{feature.name}</b><span class={{ active: feature.active }}>{feature.active ? '启用' : '条件不符'}</span></div>
        <p>{feature.description}</p>
      {/each}
    </details>
  {/if}
  <p class="section-note">估算与求解结束后一起显示。调整计算量会保留已有证明。固定计算量下的用时随设备和局面变化。</p>
</SettingRow>
<SettingRow name="automation" title="自动分析" icon="history" summary={raw['propagate'] ? '反向更新证明结果' : '保留各步原始证明'}>
  {#snippet quick()}
    <select aria-label="自动分析时机" value={raw['auto']} onchange={event => prefs.setRating({ auto: event.currentTarget.value })}>
      {#each autoFields[0]!.options! as option}<option value={option.value}>{option.label}</option>{/each}
    </select>
  {/snippet}
  <SettingsForm defs={autoFields} values={raw} validate={checkedRating} onapply={commit}/>
</SettingRow>

<div class="display">
  <h3 class="block-title">显示与提示</h3>
  <SettingRow name="odds" title="胜率显示" icon="balance"
    summary={(raw['preferProof'] ? '证明优先' : '估计优先') + (raw['trialRates'] ? ' · 含推演' : ' · 隐藏推演')}>
    {#snippet quick()}
      <input class="toggle" type="checkbox" aria-label="显示胜率" checked={!!raw['rates']}
        onchange={event => prefs.setRating({ rates: event.currentTarget.checked })}/>
    {/snippet}
    <SettingsForm defs={rateFields} values={raw} validate={checkedRating} onapply={commit}/>
    <p class="section-note">胜率取自实着。实线下划线表示已证或终局，点线表示有证明但显示估计值。落点是否最佳还取决于其他走法。</p>
  </SettingRow>
  <SettingRow name="suggestions" title="落子建议" icon="hint"
    summary={'人类 ' + delay(options.hintDelayMs) + ' · AI ' + delay(options.aiHintDelayMs)}>
    <AppFields title="落子建议" defs={HINT_SETTINGS}/>
    {#if hintBlock}<p class="tone-warning">{hintBlock}</p>{/if}
  </SettingRow>
  <SettingRow name="marks" title="着法评级" icon="rating" summary={(raw['live'] ? '对局中可见' : '终局后可见') +
    (raw['history'] ? ' · 棋谱标记' : '') + (raw['brilliant'] && !direct ? ' · 识别妙手' : '')}>
    {#snippet quick()}
      <input class="toggle" type="checkbox" aria-label="对局中显示评级" title="对局中显示评级" checked={!!raw['live']}
        onchange={event => prefs.setRating({ live: event.currentTarget.checked })}/>
    {/snippet}
    <SettingsForm defs={marks} values={raw} validate={checkedRating} onapply={commit} headings={{ brilliant: '判定标准' }}/>
    {#if direct}<p class="section-note">直接预测只提供一次估分，不识别妙手，也无需复核容差。</p>{/if}
    <p class="tone-note">胜 100 分，和 50 分，负 0 分。与最佳落点相比，损失达到 {LOSS_LIMITS.join('、')} 分时依次为良好、不精确、失误和严重失误。</p>
  </SettingRow>
  {#if game.room.view && !game.room.view.options.allowHints && game.room.ratesAllowed}
    <p class="tone-note">房间已关闭建议，实战结束后可查看评级。</p>
  {/if}
</div>

<style>
  .proof { padding-top: 12px; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
  .proof summary { cursor: pointer; font-weight: 600; }
  .proof summary span { float: right; }
  .proof div { display: flex; justify-content: space-between; gap: 8px; margin-top: 12px; }
  .proof span, .proof p { color: var(--fg-2); font-weight: 400; font-size: var(--fs-xs); }
  .proof p { margin: 4px 0 0; }
  .proof .active, .proof summary span { color: var(--accent-strong); }
  .display { display: grid; min-width: 0; gap: 5px; border-top: 1px solid var(--line); padding-top: 14px; }
  select { font-size: var(--fs-sm); padding-inline: 8px; max-width: 44%; }
</style>
