<script lang="ts">
  import {
    HINT_SETTINGS, LOSS_LIMITS, CALIBRATION_MIN, CALIBRATION_MAX, calibrationFor, formatCount, proofFeatures, withDefaults,
    type Settings,
  } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import Icon from '../Icon.svelte';
  import { prefs } from '../prefs.svelte';
  import {
    checkedRating, engineFields, gradingFields, idleAI, idleGoal, idleGoals, idleFields, idlePreference,
    initialFields, markFields, preferences, proofGoal, proofGoals, proofFields, propagate, rateFields, ratingTime, solverInfo, timeLabel,
  } from './ratingSettings';
  import IdleStatus from './IdleStatus.svelte';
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
  const goal = $derived(proofGoals[proofGoal(raw)]);
  const features = $derived(solverInfo(proofFeatures(game.position, Number(raw['proofNodes']))));
  const canRun = $derived(raw['idleProof'] || idleAI(raw));
  const idleSummary = $derived(!canRun ? '未选任务' : raw['idleProof'] && idleAI(raw)
    ? '估算与求解 · ' + preferences[idlePreference(raw)] : raw['idleProof'] ? '仅精确求解' : '仅 AI 深入搜索');
  const solving = $derived.by(() => {
    if (!raw['prove'] && !raw['idleProof']) return '未启用';
    const extra = idleGoals[idleGoal(raw)];
    if (!raw['prove']) return '仅续算 · ' + extra;
    if (!raw['idleProof']) return '仅初评 · ' + goal;
    return goal === extra ? goal + ' · 初评 ' + formatCount(Number(raw['proofNodes'])) + ' 节点' : '初评 ' + goal + ' · 续算 ' + extra;
  });
  const algorithm = $derived(neural ? direct ? '直接预测' : '引导搜索 · 每个落点 ' + raw['visits'] + ' 次访问'
    : '每个落点 ' + formatCount(Number(raw['iterations'])) + ' 次' + (raw['calibrate'] && calibration ? ' · 开启校准' : ' · 原始比例'));
</script>

<div class="group">
  <h3 class="block-title">计算设置</h3>
  <PresetPicker group="rating-time" label="用时预设" {builtin} draft={withDefaults(ratingTime, raw)}
    describe={timeLabel} onapply={settings => commit(withDefaults(ratingTime, settings))}/>
  <SettingRow name="budget" title="初评设置" icon="clock" summary={timeLabel(raw)}>
    {#snippet quick()}
      <select aria-label="自动初评" value={raw['auto']} onchange={event => commit({ auto: event.currentTarget.value })}>
        {#each initialFields[0]!.options! as option}<option value={option.value}>{option.label}</option>{/each}
      </select>
    {/snippet}
    <SettingsForm defs={initialFields} values={raw} validate={checkedRating} onapply={commit}/>
    <p class="section-note">初评结束后统一显示结果。用时预设只调整初评用时和求解节点数。选用固定计算量时，耗时因设备和局面而异。</p>
  </SettingRow>
  <SettingRow name="parameters" title="AI 估算" icon="chart" summary={algorithm}>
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
  <SettingRow name="solver" title="精确求解" icon="balance" summary={solving}>
    <SettingsForm defs={proofFields} values={raw} validate={checkedRating} onapply={commit}
      headings={{ prove: '初评', idleProof: '空闲与手动深入' }}>
      {#snippet help()}
        <SettingHelp title="证明目标" items={[
          ['评级优先', '续算到实着评级与最优结果均已确定。没有实着时，只求最优结果。'],
          ['仅胜负和', '确定所有候选的胜、和、负。'],
          ['胜负和与步数', '再求最快胜、最长抵抗，并判断保和长度是否唯一。'],
          ['完整求解', '进一步列全保和长度，可能明显更慢。'],
        ]}/>
      {/snippet}
    </SettingsForm>
    {#if raw['idleProof']}
      <p class="section-note">续算目标为「{idleGoals[idleGoal(raw)]}」。{raw['idle'] === 'off' ? '已关闭自动续算，可手动深入。' : '达到目标即停止求解。'}</p>
    {/if}
    {#if raw['prove']}
      <details class="proof">
        <summary>求解器优化<span>初评启用 {features.filter(f => f.active).length} 项</span></summary>
        <p>所有规则都使用终局搜索和 α–β 剪枝。开局自动合并对称落点。额外优化按规则和节点上限匹配，独立于估算策略。空闲续算单独计时，实际启用项见「本步计算」。</p>
        {#each features as feature}
          <div><b>{feature.name}</b><span class={{ active: feature.active }}>{feature.active ? '启用' : '条件不符'}</span></div>
          <p>{feature.description}</p>
        {/each}
      </details>
    {/if}
    <p class="section-note">所有规则都使用终局搜索。达到上限后保留已有证明。自动续算范围和时机可在「空闲续算」中调整。</p>
  </SettingRow>
  <SettingRow name="automation" title="空闲续算" icon="history" summary={idleSummary} warning={!canRun}>
    {#snippet quick()}
      <select aria-label="自动续算范围" value={raw['idle']} onchange={event => commit({ idle: event.currentTarget.value })}>
        {#each idleFields[0]!.options! as option}<option value={option.value}>{option.label}</option>{/each}
      </select>
    {/snippet}
    <SettingsForm defs={idleFields} values={raw} validate={checkedRating} onapply={commit}
      headings={{ idle: '调度', idleAI: '估算' }}/>
    {#if direct}<p class="section-note">直接预测每次得出相同估分。使用引导搜索或 MCTS 可开启 AI 深入搜索。</p>{/if}
    <div class="link">
      <button class="minor" onclick={() => params.editAi('rating', 'solver')}>
        <Icon name="chevronLeft" size={15}/>
        <span>精确求解<small>{raw['idleProof'] ? idleGoals[idleGoal(raw)] + ' · ' + (raw['idleSec'] ? raw['idleSec'] + ' 秒' : '不限时') : '续算时关闭'}</small></span>
      </button>
      <input class="toggle" type="checkbox" aria-label="续算时求解" checked={!!raw['idleProof']}
        onchange={event => commit({ idleProof: event.currentTarget.checked })}/>
    </div>
    {#if !canRun}<p class="tone-warning">请选择至少一项续算任务。</p>{/if}
    <IdleStatus/>
    <p class="section-note">选中一步可优先算，悬停预览不改变顺序。整条分支会从未解出的残局往前求证，AI 优先检查分歧和评级临界点。棋手思考、初评、评估开局或离开页面时暂停。进度只存在本机内存中。</p>
  </SettingRow>
</div>

<div class="group">
  <h3 class="block-title">结果处理</h3>
  <SettingRow name="propagate" title="反向更新" icon="undo" summary={raw['propagate'] ? '沿本分支反推实着' : '只用直接证明'}>
    {#snippet quick()}
      <input class="toggle" type="checkbox" aria-label="反向更新证明结果" checked={!!raw['propagate']}
        onchange={event => commit({ propagate: event.currentTarget.checked })}/>
    {/snippet}
    <SettingsForm defs={[propagate]} values={raw} onapply={commit}/>
    <p class="section-note">若下一方存在已证必胜着，便可证明上一手实着必负。反推只影响当前分支，不修改原始搜索结果，也不使用实战胜负代替证明。</p>
  </SettingRow>
  <SettingRow name="marks" title="着法评级" icon="rating" summary={(raw['live'] ? '对局中可见' : '终局后可见') +
    (raw['history'] ? ' · 棋谱标记' : '') + (raw['brilliant'] && !direct ? ' · 识别妙手' : '')}>
    {#snippet quick()}
      <input class="toggle" type="checkbox" aria-label="对局中显示评级" title="对局中显示评级" checked={!!raw['live']}
        onchange={event => prefs.setRating({ live: event.currentTarget.checked })}/>
    {/snippet}
    <SettingsForm defs={marks} values={raw} validate={checkedRating} onapply={commit} headings={{ brilliant: '判定标准' }}/>
    {#if direct}<p class="section-note">直接预测只提供一次估分，不识别妙手，也无需复核容差。</p>{/if}
    <p class="tone-note">胜 100 分，和 50 分，负 0 分。损失达到 {LOSS_LIMITS.join('、')} 分时依次为良好、不精确、失误和严重失误。</p>
    <p class="section-note">实底表示评级已证。例如已有保和着，必负着至少损失 50 分，可以确定是严重失误。虚线表示估计或未定，估计只比较同一轮的 AI 得分。</p>
  </SettingRow>
</div>

<div class="group">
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
  .link, .link button { display: flex; align-items: center; gap: 8px; }
  .link { border-block: 1px solid var(--line); padding-block: 8px; }
  .link button { flex: 1; text-align: left; justify-content: flex-start; }
  .link small { display: block; color: var(--fg-2); font-weight: 400; }
  .group { display: grid; min-width: 0; gap: 5px; border-top: 1px solid var(--line); padding-top: 14px; }
  select { font-size: var(--fs-sm); padding-inline: 8px; max-width: 44%; }
</style>
