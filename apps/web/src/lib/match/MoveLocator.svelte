<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { ratings } from '../ai/ratings.svelte';
  import { game } from '../game.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { playerName } from '../settings/format';
  import { analysis } from './analysisView.svelte';
  import { locator } from './locator.svelte';
  import { aiLabel, aiMark, tempoMark } from './marks';
  import { conflictChoice, consequence, lossText, points, resultText, tempoLabel } from './ratingText';
  import type { ReviewGroup } from './reviewList';
  import ReviewMark from './ReviewMark.svelte';
  import { visibleRows } from './visibleRows';

  const active = $derived(locator.active);
  let browsing = $state(false);
  let panel: HTMLDivElement;
  let list = $state<HTMLDivElement>();
  let height = $state(0);
  let top = $state(0);
  let focused = $state(0);
  const pitch = 42;
  // 列表中的顺序号用于虚拟滚动，跳转和预览始终使用原始棋谱步号。
  const results = $derived(locator.matches.map((n, i) => ({ n, step: i + 1 })));
  const visible = $derived(visibleRows(results, locator.index, focused, top, height, pitch * results.length));

  function reason(group: ReviewGroup, n: number) {
    if (group.key === 'note') return game.rows[n - 1]?.note ?? '';
    const e = ratings.entries[n - 1];
    if (!e) return '未分析';
    if (group.section === 'proof') return resultText(e.actual, true, analysis.distances);
    if (group.section === 'ai' && e.ai)
      return e.ai.loss ? '损失 ' + lossText(e.ai.loss) + ' 分' : '估分 ' + points(e.actual.estimate);
    if (group.key === 'conflict') {
      const bad = conflictChoice(e);
      if (bad) return 'AI 首选 ' + analysis.shortLabel(bad.id) + ' · ' + resultText(bad, false, false);
    }
    if (e.loss) return consequence(e, e.analysis);
    if (tempoMark(e, prefs.rating)) return tempoLabel(e) + ' · ' + resultText(e.actual, true, analysis.distances);
    const mark = aiMark(e);
    if (mark && (e.critical || e.brilliant || mark === 'mistake' || mark === 'blunder')) return 'AI ' + aiLabel(mark);
    return consequence(e, e.analysis) || '唯一救着';
  }

  function browse(group?: ReviewGroup) {
    browsing = !group;
    if (group) locator.choose(group);
    void tick().then(() => panel?.querySelector<HTMLButtonElement>(group ? '.back' : '.category[aria-pressed=true]')?.focus({ preventScroll: true }));
  }

  function confirm(step: number) {
    game.setPosition(step);
    if (!params.detail?.pinned || panel.closest('dialog[open]')) params.forgetDetail('locator');
  }

  $effect(() => {
    const index = locator.index;
    if (!list || !height || !index) return;
    const start = (index - 1) * pitch;
    list.scrollTop = Math.min(start, Math.max(untrack(() => top), start + pitch - height));
  });

  // 结果预览不依赖普通棋谱的悬停开关。换组、退出或后台移除结果时不能留下预览。
  let preview = $state<number | null>(null);
  $effect.pre(() => {
    void game.branchName;
    preview = null;
  });
  $effect(() => {
    const n = preview;
    if (n === null) return;
    if (!browsing && locator.matches.includes(n)) game.previewMatch(n);
    return () => game.previewMatch(null);
  });
</script>

{#snippet category(group: ReviewGroup)}
  <button class="minor category" disabled={!group.steps.length} aria-pressed={group.key === active?.key}
    aria-label={(group.section === 'ai' ? 'AI ' : '') + group.title + ' ' + group.steps.length + ' 处'}
    onclick={() => browse(group)}>
    <ReviewMark kind={group.key}/><span>{group.title}</span><b>{group.steps.length}</b>
  </button>
{/snippet}

<div class="picker num" bind:this={panel}>
  <div class="sides segments" role="group" aria-label="筛选棋手"
    style:--count={3} style:--slot={locator.side === 'both' ? 0 : locator.side + 1}>
    {#each ['both', 0, 1] as const as player}
      <button aria-label={player === 'both' ? '双方' : playerName(player)}
        aria-pressed={locator.side === player} onclick={() => { preview = null; locator.side = player; }}>
        {#if player === 'both'}双方{:else}<Mark {player} inline/>{playerName(player)}{/if}
      </button>
    {/each}
  </div>
  <div class="scope">
    <span class="truncate">分支 {game.branchName} · {locator.through === null ? '共 ' + locator.end + ' 步' : '截至第 ' + locator.end + ' 步'}</span>
    {#if locator.through !== null}
      <button class="minor" onclick={() => locator.through = null}>查看整条分支</button>
    {:else if ratings.limit && ratings.limit < locator.end}
      <span>评级至第 {ratings.limit} 步</span>
    {/if}
  </div>

  {#if active && !browsing}
    <div class="summary">
      <button class="minor back" onclick={() => { preview = null; browse(); }} aria-label="返回分类"><Icon name="chevronLeft" size={15}/>分类</button>
      <h3><ReviewMark kind={active.key}/>{active.section === 'ai' ? 'AI ' : ''}{active.title}</h3>
      <span role="status">共 {results.length} 处</span>
    </div>
    {#if results.length}
      {#key active.key + '/' + locator.side}
        <div class="results scroll-y" bind:this={list} bind:clientHeight={height} onscroll={e => top = e.currentTarget.scrollTop}
          style:--pitch="{pitch}px" role="group" aria-label="定位结果">
          <div class="rows" style:height={results.length * pitch + 'px'}>
            {#each visible as { n, step } (n)}
              {const row = $derived(game.rows[n - 1]!)}
              {const text = $derived(reason(active, n))}
              <button class={['minor result', { selected: row.onCursor }]} style:top={(step - 1) * pitch + 'px'}
                aria-current={row.onCursor ? 'step' : undefined} title={'第 ' + n + ' 步 · ' + row.text + ' · ' + text}
                onpointermove={event => { if (event.pointerType === 'mouse') preview = n; }}
                onpointerleave={() => { if (preview === n) preview = null; }}
                onfocus={event => { focused = step; if (event.currentTarget.matches(':focus-visible')) preview = n; }}
                onblur={() => { focused = 0; if (preview === n) preview = null; }}
                onclick={() => { preview = null; confirm(n); }}>
                <span class="number"><span class="sr-only">第</span>{n}<span class="sr-only">步</span></span>
                <Mark player={row.player} hollow={row.hollow} inline/>{row.text}
                <span class="detail truncate">{text}</span>
              </button>
            {/each}
          </div>
        </div>
      {/key}
    {:else}
      <p>当前范围内没有匹配的着法。可以切换棋手或更换分类。</p>
    {/if}
    <button class="minor restore" disabled={locator.origin > game.track.max} onclick={() => locator.clear(true)}>
      <Icon name="undo" size={15}/>返回定位前的第 {locator.origin} 步
    </button>
  {:else}
    {#if ratings.limit}
      <section>
        <h3>重点局面</h3>
        <div class="grid">
          {#each locator.filters.filter(g => g.section === 'focus') as group (group.key)}{@render category(group)}{/each}
        </div>
      </section>
      <div class="grid pair">
        {#each ['ai', 'proof'] as section}
          <section>
            <h3>{section === 'ai' ? 'AI 评级' : '精确求解'}</h3>
            {#each locator.filters.filter(g => g.section === section) as group (group.key)}{@render category(group)}{/each}
          </section>
        {/each}
      </div>
    {:else if ratings.permission}
      <p>{ratings.permission}</p>
    {:else if ratings.hidden}
      <div class="visibility">
        <span>{prefs.rating['visibility'] === 'off' ? '已关闭评级' : '终局后显示评级'}</span>
        <button class="minor" onclick={() => ratings.revealForGame()}>仅本局显示评级</button>
      </div>
    {:else}
      <p>联机实战只可定位已回看到的着法。</p>
    {/if}
    <section>
      <h3>其他</h3>
      <div class="grid">
        {#each locator.filters.filter(g => g.section === 'other') as group (group.key)}{@render category(group)}{/each}
      </div>
    </section>
    {#if active}<button class="minor restore" onclick={() => browse(active)}>返回「{active.title}」结果</button>{/if}
  {/if}
</div>

<style>
  .picker { font-size: var(--fs-sm); color: var(--fg-2); }
  .scope, h3, .summary { display: flex; align-items: center; gap: 6px; }
  .sides { background: var(--surface-2); }
  .sides button { min-height: 31px; font-size: inherit; }
  .sides button[aria-pressed=true] { font-weight: 650; }
  .summary, .results, .picker > section, .pair, p { animation: appear var(--dur) var(--ease); }
  .scope { justify-content: space-between; font-size: var(--fs-xs); min-height: 34px; padding: 3px; }
  .scope button, .back { color: var(--accent-strong); font-size: var(--fs-xs); padding: 4px; white-space: nowrap; }
  .visibility { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
    background: var(--surface-2); padding: 6px 9px; border-radius: var(--r-sm); margin-bottom: 12px; }
  .visibility button { color: var(--accent-strong); font-size: inherit; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 16px; }
  .pair, .pair + section, .summary { border-top: 1px solid var(--line); margin-top: 9px; padding-top: 9px; }
  h3 { margin: 0; font-size: var(--fs-sm); color: var(--fg); padding: 3px 6px; }
  .category { width: 100%; gap: 8px; min-height: 34px; padding-inline: 6px; font-size: inherit; color: var(--fg); }
  .category b { margin-left: auto; font-weight: 600; color: var(--accent-strong); }
  .category:disabled { opacity: .53; }
  .category:disabled b { color: var(--fg-2); font-weight: 400; }
  .category[aria-pressed=true] { background: var(--accent-soft); }
  .summary { justify-content: space-between; margin: 0 0 6px; padding-top: 6px; font-size: var(--fs-xs); }
  .results { min-height: 0; max-height: clamp(110px, var(--space) - 275px, 465px); scrollbar-gutter: auto; }
  .rows { position: relative; }
  .result { position: absolute; width: 100%; height: var(--pitch); gap: 6px; padding: 0 9px; border-radius: 0;
    border-bottom: 1px solid var(--line); font-size: inherit; color: var(--fg); white-space: nowrap; outline-offset: -2px; }
  .result.selected { background: var(--accent-soft); color: var(--accent-strong); box-shadow: inset 3px 0 var(--accent); font-weight: 650; }
  .number { width: 3ch; flex: none; text-align: right; color: var(--fg-2); margin-right: 4px; }
  .detail { margin-left: auto; color: var(--fg-2); font-size: var(--fs-xs); }
  .restore { justify-content: center; padding: 9px 0; margin-top: 10px; width: 100%; color: var(--accent-strong); }
  p { margin: 10px 0; line-height: 1.65; }
  @container (max-width: 370px) {
    .picker { font-size: var(--fs-xs); }
    .grid { column-gap: 6px; }
    .category, .result { padding-inline: 3px; gap: 4px; }
    .category span { text-align: left; }
    .detail { font-size: 11px; }
  }
  @media (pointer: coarse) { .category { min-height: 39px; } }
</style>
