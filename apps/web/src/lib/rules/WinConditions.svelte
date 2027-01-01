<script lang="ts">
  import { tick } from 'svelte';
  import { reorder, reveal as enter } from '../motion';
  import { params } from '../params.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
  import {
    FALLBACK, GOALS, METRICS, WEIGHTS, gameRule, readRanking, scoring, type Metric, type Settings, type SettingValue,
  } from '@uttt/core';
  import { comparisonChoices, winChoices } from './edit';
  import Icon from '../Icon.svelte';

  let { settings: s, reading, missingGoal, errors, onchange, showOwnership }: {
    settings: Settings; reading: boolean; missingGoal: boolean; errors: Readonly<Record<string, string>>;
    onchange: (changes: Settings) => void; showOwnership: () => void;
  } = $props();

  const prefix = $props.id();
  const boards = $derived(Number(s['cols']) * Number(s['rows']));
  const majority = $derived(Math.floor(boards / 2) + 1);
  const own = $derived(s['ownership'] !== 'none');
  const fixed = $derived(s['ownership'] === 'first');
  const order = $derived(readRanking(s['ranking']));
  const primary = $derived(order.filter(k => k !== 'earlier'));
  const earlier = $derived(order.includes('earlier'));
  const score = $derived(scoring(s));
  const scored = $derived(score.parts.length > 0);
  const goalRows = $derived(winChoices(s, score));
  const candidates = $derived(comparisonChoices(s, order, score));
  const max = $derived<Record<string, number>>({ limit: boards ** 2, target: boards });
  const targets = $derived<Record<string, number>>({
    goalScore: 10, goalLocal: 5, goalCross: 5, target: -1, limit: Math.min(48, boards ** 2),
  });
  const presets = [
    { name: '不计分', localWeight: 0, crossWeight: 0 },
    { name: '仅宫内线', localWeight: 1, crossWeight: 0 },
    { name: '宫内与宫间', localWeight: 1, crossWeight: 1 },
  ];
  const wins = $derived([
    ...s['winMacro'] ? ['全盘连宫'] : [], ...s['target'] ? [(s['target'] === -1 ? majority : s['target']) + ' 宫'] : [],
    ...s['goalScore'] ? ['总分 ' + s['goalScore'] + ' 分'] : [], ...s['goalLocal'] ? ['宫内 ' + s['goalLocal'] + ' 线'] : [],
    ...s['goalCross'] ? ['宫间 ' + s['goalCross'] + ' 线'] : [],
  ]);
  const finish = $derived([
    s['unavailable'] === 'end' && '目标宫不可用', s['limit'] && '满 ' + s['limit'] + ' 手', s['allOwned'] && '各宫有主',
  ].filter(Boolean).join(' 或 '));
  const comparison = $derived([...order.map(k => METRICS[k]), FALLBACK[s['fallback'] as keyof typeof FALLBACK]].join(' → '));
  const scoreError = $derived(WEIGHTS.some(({ key }) => errors[key]));
  const winError = $derived(Object.keys(GOALS).some(key => errors[key]) || !!errors['winMacro']);
  const endError = $derived(!!(errors['ranking'] || errors['fallback'] || errors['limit'] || errors['allOwned']));
  const sections = $derived([
    { name: 'weights', icon: 'balance', title: '计分方式', warning: scoreError, summary: score.formula || '不计分' },
    { name: 'wins', icon: 'trophy', title: '即时获胜', warning: missingGoal || winError, summary: wins.join(' 或 ') || '未启用' },
    { name: 'settling', icon: 'history', title: '终局判定', warning: missingGoal || endError,
      summary: missingGoal ? '待添加比较项' : [finish, comparison].filter(Boolean).join(' · ') },
  ] as const);
  type Section = typeof sections[number]['name'];

  async function reveal(name: Section, target?: string) {
    params.showDetail(name);
    if (!target) return;
    await tick();
    if (params.detail?.name !== name) return;
    const control = document.getElementById(prefix + name)?.querySelector<HTMLElement>(target);
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ block: 'nearest' });
  }

  function showSettlement() {
    return reveal('settling', '.add button');
  }

  export function showIssue() {
    if (missingGoal) showSettlement();
    else if (scoreError || winError || endError)
      reveal(scoreError ? 'weights' : winError ? 'wins' : 'settling', '[aria-invalid=true]');
    else return false;
    return true;
  }

  function set(key: string, value: SettingValue) {
    if (!reading) onchange({ [key]: value });
  }

  function rank(items: Metric[], byTime = earlier) {
    const next = [...items];
    if (byTime && items.includes('territory')) next.splice(next.indexOf('territory') + 1, 0, 'earlier');
    set('ranking', next.join(','));
  }

  let drag = $state<Metric>();
  function move(key: Metric, to: number) {
    const next: Metric[] = primary.filter(k => k !== key);
    next.splice(to, 0, key);
    rank(next);
    drag = undefined;
  }
</script>

{#snippet dependency(note: string, label: string, action: () => void)}
  <div class="dependency">
    <span>{note}</span>
    {#if !reading}<button class="minor" onclick={action}>{label}<Icon name="chevronRight" size={14}/></button>{/if}
  </div>
{/snippet}

{#snippet number(key: string, title: string, min: number, disabled = false)}
  {const unit = $derived(min === 0 || key === 'goalScore' ? '分' : key === 'limit' ? '手' : key === 'target' ? '宫' : '条')}
  {#if reading}
    <strong class="num">{s[key] === -1 ? '过半（' + majority + '）' : disabled ? '关闭' : s[key] + ' ' + unit}</strong>
  {:else if key === 'target'}
    <select aria-label={title} value={s[key]} {disabled} aria-invalid={!!errors[key]}
      aria-describedby={errors[key] ? prefix + key + '-error' : undefined} onchange={e => set(key, Number(e.currentTarget.value))}>
      {#if disabled}<option value={0}>关闭</option>{/if}
      <option value={-1}>过半（{majority}）</option>
      {#each Array(boards) as _, i}<option value={i + 1}>{i + 1} 宫</option>{/each}
    </select>
  {:else}
    <span class="quantity">
      <input id={prefix + key} type="number" class="num" inputmode="numeric" aria-label={title} {min} required
        aria-invalid={!!errors[key]} aria-describedby={errors[key] ? prefix + key + '-error' : undefined}
        max={max[key] ?? gameRule.settings().find(d => d.key === key)?.max} value={disabled ? '' : s[key]} {disabled} placeholder="—"
        onchange={e => {
          const field = e.currentTarget;
          if (!field.reportValidity()) { field.value = String(s[key]); return; }
          set(key, field.valueAsNumber);
        }} onkeydown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>
      {unit}
    </span>
  {/if}
  {#if errors[key]}<span class="error" id={prefix + key + '-error'} role="alert">{errors[key]}</span>{/if}
{/snippet}

{#snippet toggle(key: string, label: string)}
  {#if reading}
    <span>{label}</span>
    {#if key === 'allOwned' || key === 'winMacro'}<strong>{s[key] ? '开启' : '关闭'}</strong>{/if}
  {:else}
    <label>
      <input type="checkbox" checked={!!s[key]}
        onchange={e => set(key, key in targets ? e.currentTarget.checked ? targets[key]! : 0 : e.currentTarget.checked)}/>
      {label}
    </label>
  {/if}
{/snippet}

<div class="summaries">
  {#each sections as part (part.name)}
    <SettingRow {...part}>
      <div class="editor" id={prefix + part.name}>
        {#if part.name === 'weights'}
          {#if !reading}
            <div class="presets" role="group" aria-label="常用计分方式">
              {#each presets as { name, localWeight, crossWeight }}
                <button aria-pressed={s['localWeight'] === localWeight && s['crossWeight'] === crossWeight && !s['boardWeight'] && !s['macroWeight']}
                  onclick={() => onchange({ localWeight, crossWeight, boardWeight: 0, macroWeight: 0 })}>{name}</button>
              {/each}
            </div>
          {/if}
          {#if !reading}<p>填 0 不计分。</p>{/if}
          {#each WEIGHTS as { key, label, metric }}
            {#if own || metric === 'local' || metric === 'cross'}
              <div class="row">
                {#if reading}<span>{label}</span>{:else}<label for={prefix + key}>{label}</label>{/if}
                {@render number(key, label, 0)}
              </div>
            {/if}
          {/each}
          {#if !own}
            {@render dependency('占宫和连宫计分需判定归属。', '设置归属', showOwnership)}
          {:else if !fixed && (s['boardWeight'] || s['macroWeight'])}
            <p class="note">分数随宫的归属变化。</p>
          {/if}
          {#if s['winMacro'] && s['macroWeight']}
            {@render dependency('全盘连宫即胜时，连宫得分不影响胜负。', '调整获胜条件', () => reveal('wins'))}
          {/if}
          {#if scored && !s['goalScore'] && !order.includes('score') && !missingGoal}
            <div class="usage">
              <span>总分仅作统计。</span>
              {#if !reading}
                <button class="minor" onclick={() => reveal('wins')}>即时获胜<Icon name="chevronRight" size={14}/></button>
                <button class="minor" onclick={() => reveal('settling')}>终局判定<Icon name="chevronRight" size={14}/></button>
              {/if}
            </div>
          {/if}
        {:else if part.name === 'wins'}
          <p>满足任一项即胜，全关则只看终局。</p>
          {#if own}<div class="row">{@render toggle('winMacro', '全盘连宫')}</div>{/if}
          {#each goalRows as [key, metric] (key)}
            <div class="row">
              {@render toggle(key, METRICS[metric] + '达到')}
              {@render number(key, METRICS[metric], 1, !s[key])}
            </div>
          {/each}
          {#if !scored}{@render dependency('设置分值后，可按总分获胜。', '设置分值', () => reveal('weights'))}
          {:else if s['goalScore']}{@render dependency(score.formula, '调整分值', () => reveal('weights'))}{/if}
          {#if !own}{@render dependency('占宫和连宫判胜需判定归属。', '设置归属', showOwnership)}{/if}
        {:else}
          <h4>何时结算</h4>
          <p>下一方无处可下{s['unavailable'] === 'end' ? '或目标宫不可用' : ''}时结算。</p>
          <div class="row">
            {@render toggle('limit', '总手数达到')}
            {@render number('limit', '总手数上限', 1, !s['limit'])}
          </div>
          {#if own}<div class="row">{@render toggle('allOwned', '所有宫均有归属')}</div>{/if}
          <h4>按顺序比较</h4>
          {#if primary.length > 1}
            <p>相同再比下一项。{reading ? '' : '拖动或用箭头排序。'}</p>
          {:else if !primary.length && !missingGoal}
            <p>无人即时获胜时直接采用下方结果。</p>
          {/if}
          <ol>
            {#each primary as key, i (key)}
              <li animate:reorder in:enter draggable={!reading && primary.length > 1} class={{ dragging: drag === key }}
                ondragstart={event => { drag = key; event.dataTransfer?.setData('text/plain', key); }}
                ondragend={() => drag = undefined}
                ondragover={event => { if (drag) event.preventDefault(); }}
                ondrop={event => { if (drag) { event.preventDefault(); move(drag, i); } }}>
                <div class="rank">
                  <span>{i + 1}</span>{METRICS[key]}
                  {#if !reading}
                    {#if primary.length > 1}
                      <button class="minor up" disabled={!i} aria-label={'上移' + METRICS[key]} onclick={() => move(key, i - 1)}><Icon name="down" size={16}/></button>
                      <button class="minor" disabled={i === primary.length - 1} aria-label={'下移' + METRICS[key]} onclick={() => move(key, i + 1)}><Icon name="down" size={16}/></button>
                    {/if}
                    <button class="minor" aria-label={'移除' + METRICS[key]} onclick={() => rank(primary.filter(v => v !== key))}><Icon name="close" size={16}/></button>
                  {/if}
                </div>
                {#if key === 'territory' && ((!reading && fixed) || earlier)}
                  <label class="earlier">
                    {#if !reading}<input type="checkbox" checked={earlier} onchange={e => rank(primary, e.currentTarget.checked)}/>{/if}
                    同数时先达到者胜，均为零则继续比较
                  </label>
                {/if}
              </li>
            {/each}
          </ol>
          {#if !reading}
            <div class="add" role="group" aria-label="添加终局比较项">
              {#each candidates as key}
                <button aria-label={'添加' + METRICS[key]} onclick={() => rank([...primary, key])}><Icon name="plus" size={13}/>{METRICS[key]}</button>
              {/each}
            </div>
            {#if !scored}{@render dependency('设置分值后，可比较总分。', '设置分值', () => reveal('weights'))}
            {:else if order.includes('score')}{@render dependency(score.formula, '调整分值', () => reveal('weights'))}{/if}
            {#if !own}{@render dependency('判定归属后，可比较宫数和全盘连宫条数。', '设置归属', showOwnership)}{/if}
            {#if score.parts.length > 1}
              <p class="note">单项只比数量，例如同分再比宫内线数。</p>
            {/if}
          {/if}
          <div class="row">
            <span>仍未分出胜负时</span>
            {#if reading}
              <strong>{FALLBACK[s['fallback'] as keyof typeof FALLBACK]}</strong>
            {:else}
              <select aria-label="仍未分出胜负时" value={s['fallback']} onchange={e => set('fallback', e.currentTarget.value)}>
                {#each Object.entries(FALLBACK) as [value, label]}<option {value}>{label}</option>{/each}
              </select>
            {/if}
          </div>
        {/if}
        {#if !reading && missingGoal}
          {#if part.name === 'settling'}
            {@render dependency('请添加比较项，或开启即时获胜。', '即时获胜', () => reveal('wins'))}
          {:else}
            {@render dependency('请开启即时获胜，或添加终局比较项。', '添加比较项', showSettlement)}
          {/if}
        {/if}
      </div>
    </SettingRow>
  {/each}
</div>

<style>
  .summaries, .editor { display: grid; min-width: 0; grid-template-columns: minmax(0, 1fr); }
  .summaries { border-top: 1px solid var(--line); }
  .editor { gap: 7px; font-size: var(--fs-sm); }
  h4 { font-weight: 650; font-size: 14px; margin: 0; }
  .row + h4 { margin-top: 6px; padding-top: 10px; border-top: 1px solid var(--line); }
  p { color: var(--fg-2); margin: 0 0 3px; line-height: 1.55; }
  .row, label, .rank, button { display: flex; align-items: center; gap: 7px; }
  .row { min-height: 37px; justify-content: space-between; flex-wrap: wrap; }
  .quantity input, .row select { font-size: inherit; height: var(--control-h); }
  .row select, .quantity { width: 120px; }
  label { min-height: 32px; }
  label input { margin: 0; width: 16px; height: 16px; flex: none; }
  label:has(input:enabled) { cursor: pointer; }
  .quantity { display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) auto; gap: 7px; color: var(--fg-2); }
  .quantity input { min-width: 0; width: 100%; color: var(--fg); }
  .error, .quantity input:invalid, .row [aria-invalid=true] { color: var(--danger); border-color: var(--danger); }
  .error { width: 100%; font-size: var(--fs-xs); }
  .presets { display: flex; flex-wrap: wrap; gap: 6px; }
  .presets button { flex: 1 0 auto; justify-content: center; padding: 5px; min-height: 32px; font-size: var(--fs-sm); }
  .presets [aria-pressed=true] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-strong); }
  .dependency { display: flex; align-items: center; justify-content: space-between; gap: 8px; overflow-wrap: anywhere; }
  .dependency button, .usage button { flex: none; color: var(--accent-strong); gap: 1px; min-height: 28px; padding-inline: 0; font-size: inherit; }
  .note, .earlier, .dependency { font-size: var(--fs-xs); color: var(--fg-2); }
  .note { padding-top: 6px; margin: 0; }
  .usage { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; color: var(--warn); font-size: var(--fs-xs); }
  .usage span { margin-right: auto; }
  .earlier { margin: 2px 0 2px 27px; }
  ol { margin: 0; padding: 0; list-style: none; display: grid; gap: 5px; }
  li {
    border-radius: var(--r-sm); padding: 5px 8px; background: var(--surface-2);
    transition: opacity var(--quick), background-color var(--dur);
  }
  li[draggable=true] { cursor: grab; }
  .dragging { opacity: .52; background: var(--accent-soft); }
  .rank { gap: 3px; min-height: 26px; }
  .rank span { width: 24px; color: var(--accent-strong); font-weight: 650; }
  .rank .minor { padding: 7px; }
  .rank button:disabled { opacity: .32; }
  .rank button:first-of-type { margin-left: auto; }
  .up { transform: rotate(180deg); }
  ol:empty, .add:empty { display: none; }
  .add { display: flex; flex-wrap: wrap; gap: 5px; margin-block: 4px; }
  .add button { font-size: var(--fs-xs); padding: 4px 7px; min-height: 30px; gap: 3px; }
  .add button:enabled { color: var(--accent-strong); }
  .quantity input:disabled, .row select:disabled { opacity: .56; cursor: not-allowed; }
  @container (max-width: 354px) {
    .row select, .quantity { width: 112px; }
    .row select { padding-inline: 5px; }
    .presets button { font-size: var(--fs-xs); }
  }
  @media (pointer: coarse) {
    .quantity input { font-size: 16px; }
    .rank .minor, .add button, .presets button { min-height: 36px; }
    .rank .minor { padding-inline: 10px; }
  }
</style>
