<script module lang="ts">
  import { MCTS_FEATURES, PROOF_FEATURES, searchSetting, type SearchPlan } from '@uttt/core';

  const mode = searchSetting();
  const minimax = {
    standard: '比较大盘连宫威胁、宫内攻防和下一手指引。',
    lead: '比较连线领先、被反超的风险和满宫后的归属。',
    points: '估计宫内分差和下一宫的成线机会。',
    cross: '同时计算宫内与跨宫的连线机会。',
  };
  const mcts = [
    [MCTS_FEATURES.filter, '一步胜负', '优先取胜，有安全着时避开对方下一手必胜。'],
    [MCTS_FEATURES.tactics, '宫内攻防', '模拟时优先成线或阻挡对方。'],
    [MCTS_FEATURES.free, '自由选宫', '优先夺宫，有连宫目标时先找制胜着。'],
    [MCTS_FEATURES.prior, '占宫与指引', '优先考虑能占宫或限制对手去向的走法。'],
    [MCTS_FEATURES.root, '首层偏好', '根据连线机会和指引调整首层候选的初始权重。'],
    [MCTS_FEATURES.lead, '动态归属', '判断宫内连线数能否追平或反超。'],
    [MCTS_FEATURES.margin, '分差回传', '结合终局分差区分走法。'],
    [MCTS_FEATURES.adaptive, '动态探索', '随访问次数调整探索强度。'],
    [MCTS_FEATURES.standard, '连宫模拟', '加速标准规则下的连宫判断。'],
    [MCTS_FEATURES.points, '宫内模拟', '加速宫内连线计分。'],
    [MCTS_FEATURES.cross, '宫间模拟', '加速跨宫连线计分。'],
  ] as const;
  const proof = [
    [PROOF_FEATURES.table, '置换表', '复用已经搜索过的局面。'],
    [PROOF_FEATURES.macro, '全盘连宫剪枝', '提前排除无法再连宫的路线。'],
    [PROOF_FEATURES.points, '宫内分差剪枝', '剩余分数不足以追平时提前确认胜负。'],
    [PROOF_FEATURES.cross, '宫间落点排序', '先查能结算或让对手应手较少的走法。'],
    [PROOF_FEATURES.bits, '宫间位图计数', '按行合并计算宫间连线。'],
  ] as const;
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { sentence } from '../uiText';
  import Icon from '../Icon.svelte';

  let { plan, features = 0, scope, onmode, disabled, reading, children }: {
    plan?: SearchPlan; features?: number; scope?: string;
    onmode?: (value: string) => void; disabled?: boolean; reading?: boolean; children?: Snippet;
  } = $props();

  const enabled = $derived((plan ? mcts : proof).filter(([bit]) => (plan?.features ?? features) & bit));
  const advanced = $derived(!!onmode || !!children);
  const title = $derived(advanced ? '高级设置' : scope ? scope + ' · 搜索优化' : plan ? '搜索优化' : '求解优化');
  const summary = $derived(!plan ? '已启用 ' + (enabled.length + 1) + ' 项'
    : enabled.length ? plan.name + ' · ' + enabled.length + ' 项' : plan.name);
</script>

<details class={['disclosure', { advanced }]}>
  <summary>
    {#if advanced}<Icon name="adjust" size={17}/>{/if}
    <span>{title}</span><small>{summary}</small><Icon name="down" size={15}/>
  </summary>
  {#if onmode && plan && !reading}
    <div class="segments" role="group" aria-label={mode.label} style:--slot={plan.mode === 'classic' ? 1 : 0}>
      {#each mode.options ?? [] as option (option.value)}
        <button {disabled} aria-pressed={option.value === plan.mode}
          onclick={() => { if (option.value !== plan?.mode) onmode?.(String(option.value)); }}>
          {option.label}
        </button>
      {/each}
    </div>
  {/if}
  {#if plan?.issue}
    <p class="tone-warning">{sentence(plan.issue)}</p>
  {:else if plan?.mode === 'classic'}
    <p>从合法空格均匀随机模拟，仅按胜、和、负回传。</p>
  {:else}
    {#if advanced && scope}<span class="scope">{scope}</span>{/if}
    <dl>
      {#if !plan || plan.minimax}
        {#if plan?.minimax}
          <dt>局面估值</dt><dd>{minimax[plan.minimax]}</dd>
          <dt>逐层加深</dt><dd>优先搜索有希望的应手，达到上限时沿用完整层的结果。</dd>
        {/if}
        <dt>α–β 剪枝</dt><dd>跳过无法改善当前结果的分支。</dd>
      {/if}
      {#each enabled as [bit, label, description] (bit)}
        <dt>{label}</dt><dd>{description}</dd>
      {/each}
    </dl>
  {/if}
  {@render children?.()}
</details>

<style>
  details { margin-top: 6px; }
  .advanced { margin-top: 0; }
  .advanced summary { gap: 10px; min-height: var(--control-h); font-size: var(--fs-md); font-weight: 500; color: var(--fg); }
  .segments { margin-block: 4px 8px; }
  dl, p { margin: 4px 0; padding: 9px 10px; border-radius: var(--r-md); line-height: 1.5; }
  dl, p:not(.tone-warning) { background: var(--surface-2); }
  dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 5px 10px; }
  dt { color: var(--fg); font-weight: 550; }
  dd { margin: 0; }
  .scope { color: var(--fg-2); }
  @container (max-width: 330px) {
    .advanced summary { gap: 6px; }
    dl { gap: 5px 7px; padding-inline: 8px; }
  }
</style>
