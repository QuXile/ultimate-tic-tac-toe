<script lang="ts">
  import {
    FALLBACK, METRICS, WEIGHTS, gameRule, readRanking, scoring, type Metric, type Settings, type SettingValue,
  } from '@uttt/core';
  import { comparisonChoices, winChoices } from './edit';
  import { params } from '../params.svelte';
  import SideDetail from '../SideDetail.svelte';
  import Icon from '../Icon.svelte';
  import { unfold } from '../motion';

  let { settings: s, reading, onchange, showOwnership }: {
    settings: Settings; reading: boolean; onchange: (changes: Settings) => void; showOwnership: () => void;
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
    { name: '宫内与跨宫', localWeight: 1, crossWeight: 1 },
  ];
  const wins = $derived([
    ...s['winMacro'] ? ['大盘连线'] : [], ...s['target'] ? [(s['target'] === -1 ? majority : s['target']) + ' 宫'] : [],
    ...s['goalScore'] ? ['总分 ' + s['goalScore'] + ' 分'] : [], ...s['goalLocal'] ? ['宫内 ' + s['goalLocal'] + ' 线'] : [],
    ...s['goalCross'] ? ['跨宫 ' + s['goalCross'] + ' 线'] : [],
  ]);
  const finish = $derived([
    ...s['limit'] ? [s['limit'] + ' 手'] : [], ...s['allOwned'] ? ['各宫有主'] : [],
    ...order.map(k => METRICS[k]), FALLBACK[s['fallback'] as keyof typeof FALLBACK],
  ]);
  const sections = $derived([
    { name: 'weights', icon: 'balance', title: '计分方式', summary: score.formula || '不计分' },
    { name: 'wins', icon: 'trophy', title: '即时获胜', summary: wins.join(' 或 ') || (order.length ? '只在终局比较' : '未启用') },
    { name: 'settling', icon: 'history', title: '终局判定', summary: wins.length || order.length ? finish.join(' → ') : '待设置' },
  ] as const);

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
    <select aria-label={title} value={s[key]} {disabled} onchange={e => set(key, Number(e.currentTarget.value))}>
      {#if disabled}<option value={0}>关闭</option>{/if}
      <option value={-1}>过半（{majority}）</option>
      {#each Array(boards) as _, i}<option value={i + 1}>{i + 1} 宫</option>{/each}
    </select>
  {:else}
    <span class="quantity">
      <input id={prefix + key} type="number" class="num" inputmode="numeric" aria-label={title} {min}
        max={max[key] ?? gameRule.settings().find(d => d.key === key)?.max} value={disabled ? '' : s[key]} {disabled} placeholder="—"
      onchange={e => {
        const field = e.currentTarget;
        if (!field.value || !field.checkValidity()) { field.reportValidity(); field.value = String(s[key]); return; }
        set(key, field.valueAsNumber);
      }} onkeydown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>
      {unit}
    </span>
  {/if}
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
    <SideDetail name={part.name} title={part.title} icon={part.icon} width={428}>
      {#snippet trigger(props, pinned)}
        <button class="summary" {...props} aria-label={(pinned ? '收起' : reading ? '查看' : '编辑') + part.title}>
          <span>{part.title}</span><span class="value" title={part.summary}>{part.summary}</span>
          <Icon name={pinned ? 'chevronRight' : reading ? 'eye' : 'edit'} size={15}/>
        </button>
      {/snippet}
      <div class="editor">
        {#if scored || part.name === 'weights'}
          <div class="formula">{score.formula || '未启用总分'}</div>
        {/if}
        {#if part.name === 'weights'}
          {#if !reading}
            <div class="presets" role="group" aria-label="常用计分方式">
              {#each presets as { name, localWeight, crossWeight }}
                <button aria-pressed={s['localWeight'] === localWeight && s['crossWeight'] === crossWeight && !s['boardWeight'] && !s['macroWeight']}
                  onclick={() => onchange({ localWeight, crossWeight, boardWeight: 0, macroWeight: 0 })}>{name}</button>
              {/each}
            </div>
          {/if}
          <p>按当前棋盘逐条计分。{reading ? '' : '填 0 不计分。'}</p>
          {#each WEIGHTS as { key, label, metric }}
            {#if own || metric === 'local' || metric === 'cross'}
              <div class="row">
                {#if reading}<span>{label}</span>{:else}<label for={prefix + key}>{label}</label>{/if}
                {@render number(key, label, 0)}
              </div>
            {/if}
          {/each}
          {#if !own}
            {@render dependency('判定归属后，还可给归属宫和大盘线计分。', '设置归属', showOwnership)}
          {:else}
            <p class="note">宫易主或失去归属时，归属宫和大盘线的分数随之更新。</p>
          {/if}
          <p class="note">宫内线完全在同一宫内，跨宫线必须穿过宫界。{own ? '大盘线由归属同一方的宫连成。' : ''}</p>
          {#if s['winMacro'] && s['macroWeight']}
            {@render dependency('大盘连线即胜时，大盘线得分不影响胜负。', '调整获胜条件', () => params.showDetail('wins'))}
          {/if}
          {#if scored && !s['goalScore'] && !order.includes('score')}
            <p class="warn">总分仅作统计。要用它决胜，请在「即时获胜」或「终局判定」里选择总分。</p>
          {/if}
        {:else if part.name === 'wins'}
          <p>每次落子后，满足任一项即胜。全部关闭时只在终局分胜负。</p>
          {#if own}<div class="row">{@render toggle('winMacro', '大盘连成一线')}</div>{/if}
          {#each goalRows as [key, metric] (key)}
            <div class="row">
              {@render toggle(key, METRICS[metric] + '达到')}
              {@render number(key, METRICS[metric], 1, !s[key])}
            </div>
          {/each}
          {#if !scored}{@render dependency('设置分值后，可按总分获胜。', '设置分值', () => params.showDetail('weights'))}{/if}
          {#if !own}{@render dependency('占宫或大盘连线获胜需要先判定归属。', '设置归属', showOwnership)}{/if}
        {:else}
          <h3>何时结算</h3>
          <p>下一方无处可下时结算。{s['unavailable'] === 'end' ? '目标宫不可用时也直接结算。' : '目标宫不可用时可自由选宫。'}</p>
          <div class="row">
            {@render toggle('limit', '总手数达到')}
            {@render number('limit', '总手数上限', 1, !s['limit'])}
          </div>
          {#if own}<div class="row">{@render toggle('allOwned', '所有宫均有归属')}</div>{/if}
          <h3>按顺序比较</h3>
          <p>前一项相同才比较下一项。{reading ? '' : '拖动或用箭头调整顺序。'}</p>
          <ol>
            {#each primary as key, i (key)}
              <li draggable={!reading} class={{ dragging: drag === key }}
                ondragstart={event => { drag = key; event.dataTransfer?.setData('text/plain', key); }}
                ondragend={() => drag = undefined}
                ondragover={event => { if (drag) event.preventDefault(); }}
                ondrop={event => { if (drag) { event.preventDefault(); move(drag, i); } }}>
                <div class="rank">
                  <span>{i + 1}</span>{METRICS[key]}
                  {#if !reading}
                    <button class="minor up" disabled={!i} aria-label={'上移' + METRICS[key]} onclick={() => move(key, i - 1)}><Icon name="down" size={16}/></button>
                    <button class="minor" disabled={i === primary.length - 1} aria-label={'下移' + METRICS[key]} onclick={() => move(key, i + 1)}><Icon name="down" size={16}/></button>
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
            <div class="add">
              {#each candidates as key}
                <button onclick={() => rank([...primary, key])}><Icon name="plus" size={13}/>{METRICS[key]}</button>
              {/each}
            </div>
            {#if !scored}{@render dependency('设置分值后，可比较总分。', '设置分值', () => params.showDetail('weights'))}{/if}
            {#if !own}{@render dependency('判定归属后，可比较宫数和大盘线数。', '设置归属', showOwnership)}{/if}
            {#if score.parts.length > 1}
              <p class="note">总分按上方算式计算。单项只比数量，例如同分再比宫内线数。</p>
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
        {#if !reading && !primary.length && !wins.length}
          <p class="warn" transition:unfold>请加入一项比较，或开启即时获胜条件。</p>
        {/if}
      </div>
    </SideDetail>
  {/each}
</div>

<style>
  .summaries, .editor { display: grid; min-width: 0; gap: 5px; }
  .summary {
    grid-template-columns: auto minmax(0, 1fr) auto; display: grid; text-align: left; align-items: center;
    min-height: 42px; padding: 6px 0; gap: 10px; background: none;
    color: var(--fg); border: none; font-weight: 500;
  }
  .summary:hover, .summary[aria-expanded=true] { background: var(--accent-soft); box-shadow: 5px 0 var(--accent-soft), -5px 0 var(--accent-soft); }
  .summary :global(svg) { color: var(--accent-strong); }
  .value { color: var(--fg-2); font-weight: 400; text-align: right; font-size: var(--fs-sm); overflow-wrap: anywhere; }
  h3 { font-weight: 650; font-size: 15px; margin: 0; }
  .row + h3 { margin-top: 8px; padding-top: 14px; border-top: 1px solid var(--line); }
  p { color: var(--fg-2); margin: 0 0 4px; line-height: 1.65; }
  .row, label, .rank, button { display: flex; align-items: center; gap: 8px; }
  .row { min-height: 40px; justify-content: space-between; }
  .quantity input, .row select { width: 124px; font-size: inherit; height: 34px; }
  label:has(input:enabled) { cursor: pointer; }
  .quantity { display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) auto; gap: 7px; width: 124px; color: var(--fg-2); }
  .quantity input { min-width: 0; width: 100%; }
  .formula, .value { word-break: keep-all; overflow-wrap: anywhere; }
  .formula {
    padding: 11px 12px; color: var(--accent-strong); background: var(--accent-soft); border-radius: var(--r-sm);
    line-height: 1.5; margin-bottom: 6px; font-weight: 600; text-wrap: balance;
  }
  .presets { display: flex; gap: 6px; margin-bottom: 6px; }
  .presets button { flex: 1; justify-content: center; padding-inline: 5px; font-size: var(--fs-sm); }
  .presets [aria-pressed=true] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-strong); }
  .dependency { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 6px; }
  .dependency button { flex: none; color: var(--accent-strong); gap: 1px; min-height: 28px; padding-inline: 0; font-size: inherit; }
  .note, .warn, .earlier, .dependency { font-size: var(--fs-xs); color: var(--fg-2); }
  .note, .warn { padding-top: 6px; margin: 0; }
  .warn { color: var(--warn); }
  .earlier { margin: 4px 4px 4px 30px; }
  ol { margin: 0; padding: 0; list-style: none; display: grid; gap: 5px; }
  li { border-radius: var(--r-sm); padding: 5px 8px; background: var(--surface-2); }
  li[draggable=true] { cursor: grab; }
  .dragging { opacity: .52; }
  .rank { gap: 3px; min-height: 26px; }
  .rank span { width: 24px; color: var(--accent-strong); font-weight: 650; }
  .rank .minor { padding: 5px; }
  .rank button:disabled { opacity: .32; }
  .up { margin-left: auto; transform: rotate(180deg); }
  .add { display: flex; flex-wrap: wrap; gap: 5px; margin-block: 4px; }
  .add button { font-size: var(--fs-xs); padding: 4px 7px; min-height: 30px; gap: 3px; }
  .add button:enabled { color: var(--accent-strong); }
  .quantity input:disabled, .row select:disabled { opacity: .56; cursor: not-allowed; }
</style>
