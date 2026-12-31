<script lang="ts">
  import { seatIssue, type AISeat, type Player } from '@uttt/core';
  import { game } from '../game.svelte';
  import { stamp } from '../motion';
  import { params, type AiTarget, type EvaluationTarget } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { playerName, settingsEqual } from '../settings/format';
  import Mark from '../Mark.svelte';
  import Icon from '../Icon.svelte';
  import { choiceSummary } from './library';
  import { copiedEvaluation, copiedSeat, seatMethod, seatTrials, sections } from './copy';
  import { applyEvaluation, evaluationTarget } from './evaluationTarget';

  let { source }: { source: AiTarget } = $props();
  const prefix = $props.id();
  const seat = $derived(typeof source === 'number' ? game.seats[source]!.seat : undefined);
  const from = $derived(seat?.kind === 'ai' ? seat : undefined);
  const evaluation = $derived(typeof source === 'number' ? undefined : evaluationTarget(source));
  const method = $derived(evaluation ?? (from && seatMethod(from)));
  const problem = $derived.by(() => {
    if (!evaluation) return from ? seatIssue(from, game.seatModels) : '人类棋手没有可复制的算法';
    if (!evaluation.config) return '请先修正来源规则';
    return choiceSummary(evaluation.engine, evaluation.models, evaluation.key, evaluation.id).issue;
  });
  const caption = $derived(from ? '棋手间完整复制，评估复制兼容项' :
    source === 'rating' ? '复制全部兼容设置' : '公平性与首步热力图可整组复制');

  type Action = { note: string; same?: boolean; trial?: string; run?: () => void };
  function label(id: AiTarget) {
    return typeof id === 'number' ? playerName(id) : sections.find(item => item.id === id)!.title;
  }
  const targets = $derived.by(() => {
    const ids: AiTarget[] = [0, 1, ...sections.map(s => s.id)];
    return ids.filter(id => id !== source).map(id => ({
      id, name: label(id), action: problem ? { note: problem } as Action :
        typeof id === 'number' ? toSeat(id) : toEvaluation(id),
    }));
  });
  const detail = $derived(problem || caption);

  function toSeat(id: Player): Action {
    const current = game.seats[id]!.seat;
    const aiId = from?.aiId ?? method?.engine;
    const factory = game.rule.ais.find(item => item.id === aiId);
    const origin = from ?? method;
    if (!factory || !origin) return { note: '当前棋手不支持此算法' };
    const previous: AISeat = current.kind === 'ai' && current.aiId === aiId ? current : prefs.aiSeat(id, factory);
    const { seat: next, scope } = copiedSeat(origin, previous, game.seatModels, current);
    const issue = seatIssue(next, game.seatModels);
    if (issue) return { note: issue };
    if (current.kind === 'ai' && current.aiId === aiId && settingsEqual(current.settings, next.settings))
      return { same: true, note: label(id) + '的兼容设置已相同' + (scope ? ' · ' + scope : '') };
    if (game.seatAccess.disabled) return { note: game.room.guest ? '只有房主能修改棋手' :
      game.room.locked ? '请等待房间操作完成' : '回到实战末尾后可修改棋手' };
    const trial = seatTrials(next, current, game.seatModels).join('、');
    const name = game.seatLabel(id, next);
    const detail = name + (scope ? ' · ' + scope : '');
    const note = label(id) + '将采用 ' + detail;
    return { note, trial, run: () => game.setSeat(id, next, () => {
      params.notice(label(id) + '已采用 ' + detail);
    }) };
  }

  function toEvaluation(id: EvaluationTarget): Action {
    const next = method;
    if (!next) return { note: '评估支持 MCTS 或神经网络' };
    const to = evaluationTarget(id);
    if (!to.config) return { note: '请先修正目标规则' };
    const check = choiceSummary(next.engine, to.models, next.key, id);
    if (check.issue) return { note: check.issue };
    const { patch, scope } = copiedEvaluation(to, next);
    if (Object.entries(patch).every(([key, value]) => to.raw[key] === value))
      return { same: true, note: label(id) + '的兼容设置已相同' + (scope ? ' · ' + scope : '') };
    const name = next.engine === 'mcts' ? 'MCTS' : '神经网络';
    const detail = name + (next.key === 'auto' ? ' · 自动匹配 · ' : ' · ') + check.name + (scope ? ' · ' + scope : '');
    return {
      note: label(id) + '将采用 ' + detail,
      trial: check.warning && (next.engine !== to.engine || next.key !== to.key) ? check.name : undefined,
      run: () => {
        applyEvaluation(id, patch);
        params.notice(label(id) + '已采用 ' + name + (scope ? ' · ' + scope : ''));
      },
    };
  }

  function copy(id: AiTarget, action: Action) {
    if (!action.run) return;
    if (!action.trial) return action.run();
    params.ask({ title: '在' + label(id) + '试用此方法？', message: action.note + '。「' + action.trial + '」尚未在目标规则下验证。',
      confirmLabel: '确认试用', run: action.run });
  }
</script>

<footer class="copies" aria-label="复制 AI 设置">
  <div class="caption">
    <strong><Icon name="copy" size={15}/>复制到</strong>
    <span class="truncate" title={detail}>{detail}</span>
  </div>
  <div class="targets">
    {#each targets as { id, name, action } (id)}
      <button class={{ matched: action.same }} aria-label={'复制到' + name} title={action.note}
        aria-disabled={!action.run} aria-describedby={prefix + '-' + id}
        onclick={() => copy(id, action)}>
        {#if typeof id === 'number'}<span class="stone"><Mark player={id}/></span>方{:else}{name}{/if}
        {#if action.same}<span class="check" in:stamp><Icon name="check" size={12}/></span>{/if}
        <span class="sr-only" id={prefix + '-' + id}>{action.note}</span>
      </button>
    {/each}
  </div>
</footer>

<style>
  .copies { flex: none; padding: 9px var(--panel-x) 12px; border-top: 1px solid var(--line); color: var(--fg-2); }
  .caption, strong, .targets, button { display: flex; align-items: center; gap: 6px; }
  .caption { justify-content: space-between; font-size: var(--fs-xs); line-height: 20px; margin-bottom: 6px; }
  strong { flex: none; font-weight: 600; color: var(--fg); font-size: var(--fs-sm); }
  button { position: relative; flex: 1 1 auto; gap: 3px; justify-content: center; min-height: 32px; padding: 4px; font-size: 13px; white-space: nowrap; }
  .stone { display: flex; width: 16px; height: 16px; }
  button[aria-disabled=true] { color: var(--fg-3); background: var(--surface-2); border-color: var(--line); cursor: default; }
  button.matched { color: var(--accent-strong); }
  .check { position: absolute; top: 1px; right: 1px; display: flex; }
  @container (max-width: 366px) {
    .copies { padding: 7px 10px 9px; }
    .caption { font-size: 11px; }
    .targets { gap: 3px; }
    button { font-size: 12px; padding-inline: 3px; gap: 1px; }
    .stone { width: 14px; height: 14px; }
  }
  @media (max-height: 395px) {
    .copies { display: flex; align-items: center; gap: 8px; padding-block: 5px; }
    .caption { margin: 0; }
    .caption span, .caption :global(svg) { display: none; }
    .targets { flex: 1; min-width: 0; }
  }
  @container (max-width: 375px) {
    @media (max-height: 395px) {
      .copies { padding: 4px 6px; gap: 3px; }
      strong { font-size: 11px; }
      button { padding-inline: 2px; font-size: 11px; }
    }
  }
  @container (max-width: 310px) {
    .caption { font-size: 10px; }
    button { font-size: 11px; }
    .check :global(svg) { width: 10px; height: 10px; }
  }
</style>
