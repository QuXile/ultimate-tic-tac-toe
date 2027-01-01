<script lang="ts">
  import type { Player } from '@uttt/core';
  import { ratings } from '../ai/ratings.svelte';
  import type { StatMark } from '../ai/ratingSummary';
  import { game } from '../game.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import { playerName } from '../settings/format';
  import { analysis as view } from './analysisView.svelte';
  import { aiGrades, aiLabel, resultKinds, resultNames, specialMarks } from './marks';
  import { locator } from './locator.svelte';
  import ReviewMark from './ReviewMark.svelte';
  import { params } from '../params.svelte';

  const step = $derived(view.step);
  const sides = $derived([ratings.summary(0, step), ratings.summary(1, step)] as const);
  const covered = $derived(sides[0].analyzed + sides[1].analyzed);
  const proved = $derived(ratings.entries.slice(0, step).filter(e => e?.actual.exact).length);
  const moments = $derived(locator.groups.filter(g => g.section === 'focus' || g.key === 'missing').map(({ key, title, steps }) => ({
    key, title, list: steps.filter(n => n <= step),
  })).filter(item => item.list.length));
  const hasAi = $derived(sides.some(s => s.ai.count));
  const hasProof = $derived(sides.some(s => s.solvedCount || s.proof.count));

  function sample(player: Player, proof: boolean) {
    return proof ? sides[player].solvedCount : sides[player].ai.count;
  }
</script>

{#snippet tally(player: Player, key: StatMark, label: string, total: number, extra: boolean)}
  {const item = $derived(sides[player].marks.get(key))}
  {const pct = $derived(item && total ? item.count * 100 / total : 0)}
  <td>
    <button class="minor tally" disabled={!item}
      aria-label={playerName(player) + ' ' + label + (item ? ' ' + item.count + ' 次，定位第 ' + item.first + ' 步' : total ? ' 0 次' : ' 暂无数据')}
      title={item ? label + ' ' + item.count + ' / ' + total + ' 步 · ' + pct.toFixed(1) + '%，定位第 ' + item.first + ' 步' : undefined}
      onclick={() => item && locator.fromStats(key, player, item.first)}>
      <b>{item?.count ?? (total ? 0 : '—')}</b>
      {#if !extra && total}<span class="track"><i style:width={pct + '%'}></i></span>{/if}
    </button>
  </td>
{/snippet}

{#snippet distribution(key: StatMark, label: string, proof: boolean, extra = false)}
  <tr class={{ extra }}>
    {@render tally(0, key, label, sample(0, proof), extra)}
    <th scope="row">
      <span class="metric">
        <ReviewMark kind={key}/>
        {label}
      </span>
    </th>
    {@render tally(1, key, label, sample(1, proof), extra)}
  </tr>
{/snippet}

{#snippet loss(player: Player, source: 'ai' | 'proof', maximum: boolean)}
  {const values = $derived(sides[player][source])}
  <td>
    {#if !values.count}—
    {:else if maximum && values.turn}
      <button class="minor jump" title={'定位第 ' + values.turn + ' 步'} onclick={() => { params.forgetDetail('analysisStats'); game.setPosition(values.turn); }}>
        <b>{values.highest} 分</b><span>第 {values.turn} 步<Icon name="arrow" size={12}/></span>
      </button>
    {:else}
      <div class="value">
        <b>{maximum ? values.highest : values.average} 分</b>
        {#if !maximum}<small>{values.count} 步</small>{/if}
      </div>
    {/if}
  </td>
{/snippet}

{#snippet losses(source: 'ai' | 'proof')}
  {#if sides.some(s => s[source].count)}
    {#each [false, true] as maximum}
      <tr class="loss">
        {@render loss(0, source, maximum)}
        <th scope="row">{maximum ? '最大损失' : '平均损失'}</th>
        {@render loss(1, source, maximum)}
      </tr>
    {/each}
  {/if}
{/snippet}

<div class="branch num">
  <div class="scope">
    <strong>分支 {game.branchName} · 截至第 {step} 步</strong>
    <span>已分析 {covered} / {step} 步</span>
    <span>实着结果已证 {proved} 步</span>
  </div>
  <progress max={step} value={covered} aria-label="分析覆盖率"></progress>
  {#if moments.length}
    <div class="moments" role="group" aria-label="按类别定位着法">
      {#each moments as { key, title, list } (key)}
        <button class="minor" title={'从第 ' + list[0] + ' 步开始回看'}
          onclick={() => locator.fromStats(key, 'both', list[0]!)}>
          {title}<b>{list.length}</b><Icon name="arrow" size={13}/>
        </button>
      {/each}
    </div>
  {/if}

  {#if covered}
    <table aria-label="先后手着法对比">
      <colgroup><col/><col class="center"/><col/></colgroup>
      <thead>
        <tr>
          {#each [0, 1] as const as player}
            {#if player === 1}<th scope="col">指标</th>{/if}
            <th scope="col">
              <div class="side">
                <strong><Mark {player} inline/>{playerName(player)}</strong>
                <small>已分析 {sides[player].analyzed} 步</small>
              </div>
            </th>
          {/each}
        </tr>
      </thead>
      {#if hasAi}
        <tbody>
          <tr class="section"><td>{sides[0].ai.count} 步</td><th scope="row">AI 评级</th><td>{sides[1].ai.count} 步</td></tr>
          {#each aiGrades as grade}
            {#if sides.some(s => s.marks.has(grade))}{@render distribution(grade, aiLabel(grade), false)}{/if}
          {/each}
          {#each specialMarks as grade}
            {#if sides.some(s => s.marks.has(grade))}{@render distribution(grade, aiLabel(grade), false, true)}{/if}
          {/each}
          {@render losses('ai')}
        </tbody>
      {/if}
      {#if hasProof}
        <tbody>
          <tr class="section"><td>含界限 {sides[0].solvedCount} 步</td><th scope="row">求解结果</th><td>含界限 {sides[1].solvedCount} 步</td></tr>
          {#if sides.some(s => s.solvedCount)}
            {#each resultKinds as result}
              {#if sides.some(s => s.marks.has(result))}{@render distribution(result, resultNames[result], true)}{/if}
            {/each}
            {#if sides.some(s => s.fastest)}{@render distribution('fastest', '最快胜', true, true)}{/if}
            {#if sides.some(s => s.longest)}{@render distribution('longest', '最长抵抗', true, true)}{/if}
          {/if}
          {@render losses('proof')}
        </tbody>
      {/if}
    </table>
    {#if hasAi || hasProof}
      <p>点击次数可回看对应着法。</p>
    {:else}
      <p>暂无可比较的估分或求解结果。</p>
    {/if}
  {:else}
    <p>完成初评后可比较双方的评级与求解结果。</p>
  {/if}
</div>

<style>
  .branch { container: branch / inline-size; font-size: var(--fs-xs); color: var(--fg-2); }
  .scope, .moments, .side, .side strong, .metric, .jump span, .value {
    display: flex; align-items: center; gap: 6px;
  }
  .scope { gap: 4px 16px; flex-wrap: wrap; }
  .scope strong { color: var(--fg); font-size: var(--fs-sm); margin-right: auto; overflow-wrap: anywhere; }
  progress { display: block; width: 100%; height: 6px; margin: 8px 0 10px; accent-color: var(--accent); }
  .moments { flex-wrap: wrap; margin-bottom: 6px; }
  .moments button {
    gap: 5px; padding: 4px 7px; min-height: 27px; max-width: 100%; white-space: normal;
    background: var(--accent-soft); font-size: inherit;
  }
  .moments button:hover { box-shadow: inset 0 0 0 1px var(--accent); }
  table { width: 100%; table-layout: fixed; border-spacing: 0; }
  .center { width: 110px; }
  th, td { padding: 0; text-align: center; font-weight: 400; vertical-align: middle; }
  tr > :first-child { --bar: var(--mark-0); --ink: var(--ink-0); text-align: left; }
  tr > :last-child { --bar: var(--mark-1); --ink: var(--ink-1); text-align: right; }
  .side, .value, .jump { flex-wrap: wrap; gap: 2px 8px; padding: 0 7px; }
  .side { padding-block: 6px 8px; }
  .side strong { font-size: var(--fs-md); color: var(--ink); gap: 4px; white-space: nowrap; }
  small { font-size: inherit; color: var(--fg-2); }
  .section > * { background: var(--surface-2); padding: 5px 8px; }
  .section th { font-size: var(--fs-sm); font-weight: 650; color: var(--fg); }
  .section td:first-child { border-radius: var(--r-sm) 0 0 var(--r-sm); }
  .section td:last-child { border-radius: 0 var(--r-sm) var(--r-sm) 0; }
  .metric { width: 76px; margin: auto; color: var(--fg); white-space: nowrap; }
  .tally { width: 100%; min-height: 25px; padding: 0 7px; gap: 8px; color: var(--ink); }
  .tally b { flex: 0 0 3ch; text-align: left; font-size: var(--fs-sm); }
  .tally:disabled { opacity: 1; cursor: default; }
  .tally:disabled b { color: var(--fg-3); font-weight: 400; }
  .track { display: flex; height: 6px; flex: 1; background: var(--surface-3); border-radius: 4px; }
  i {
    height: 100%; min-width: 2px; background: var(--bar); border-radius: inherit;
    transform-origin: left; animation: fill-in var(--emphasis) var(--settle);
  }
  td:first-child i { transform-origin: right; }
  @keyframes fill-in { from { scale: 0 1; } }
  .tally:disabled i { visibility: hidden; }
  td:first-child .track, :last-child > :is(.side, .value, .jump, .tally) { flex-direction: row-reverse; }
  td:last-child .tally b { text-align: right; }
  .extra td, :not(.loss) + .loss > * { border-top: 1px solid var(--line); }
  .extra + .extra td { border-top: 0; }
  .loss > * { height: 26px; }
  .value b, .jump b { color: var(--fg); font-weight: 600; }
  .jump { width: 100%; min-height: 26px; white-space: normal; }
  .jump span { gap: 2px; white-space: nowrap; }
  p { border-top: 1px solid var(--line); padding-top: 9px; margin: 8px 0 0; }
  @container branch (max-width: 435px) {
    .center { width: 86px; }
    .scope strong { width: 100%; }
    .scope { justify-content: space-between; gap: 3px; }
    .side, .value, .jump { gap: 1px 5px; padding-inline: 1px; }
    .section td { padding-inline: 2px; }
    .tally { padding-inline: 2px; gap: 4px; }
    .loss > * { padding-block: 3px; }
    .loss b { overflow-wrap: anywhere; }
  }
  @container branch (max-width: 345px) {
    .track { display: none; }
    .side, .value, .jump { flex-direction: column; align-items: flex-start; }
    :last-child > :is(.side, .value, .jump) { flex-direction: column; align-items: flex-end; }
    .side small, .section td { font-size: 11px; }
  }
  @media (pointer: coarse) {
    .moments button, .tally, .jump { min-height: 34px; }
  }
</style>
