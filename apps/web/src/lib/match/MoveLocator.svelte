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
  import { aiLabel, aiMark, keySource, tempoMark } from './marks';
  import { conflictChoice, consequence, lossText, points, resultText, tempoLabel } from './ratingText';
  import type { ReviewGroup, ReviewHit } from './reviewList';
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
  const results = $derived(locator.hits.map((hit, i) => ({ hit, step: i + 1 })));
  const visible = $derived(visibleRows(results, locator.index, focused, top, height, pitch * results.length));

  function reason(group: ReviewGroup, { step, id }: ReviewHit, compact = true) {
    if (group.key === 'note') return game.rows[step - 1]?.note ?? '';
    const entry = ratings.entries[step - 1];
    const e = id === undefined ? entry : entry?.choices.find(c => c.actual.id === id);
    if (!entry || !e) return '未分析';
    if (group.section === 'proof') return resultText(e.actual, compact, analysis.distances);
    if (group.section === 'ai' && e.ai)
      return e.ai.loss ? '损失 ' + lossText(e.ai.loss) + ' 分' : '估分 ' + points(e.actual.estimate);
    if (group.key === 'conflict') {
      const bad = locator.candidates ? e.actual : conflictChoice(entry);
      if (bad) return 'AI 首选 ' + analysis.shortLabel(bad.id) + ' · ' + resultText(bad, compact, false);
    }
    if (e.loss) return consequence(e, entry.analysis);
    if (tempoMark(e, prefs.rating)) return tempoLabel(e) + ' · ' + resultText(e.actual, compact, analysis.distances);
    if (keySource(e, prefs.rating) === 'ai') return 'AI ' + aiLabel(aiMark(e));
    return consequence(e, entry.analysis) || '唯一救着';
  }

  function browse(group?: ReviewGroup) {
    browsing = !group;
    if (group) locator.choose(group);
    void tick().then(() => panel?.querySelector<HTMLButtonElement>(group ? '.back' : '.category[aria-pressed=true]')?.focus({ preventScroll: true }));
  }

  function confirm(hit: ReviewHit) {
    const pinned = params.detail?.pinned && !panel.closest('dialog[open]');
    locator.select(hit);
    // 从对局切到分析也保留已固定的结果，便于逐着对照。
    if (!pinned) params.forgetDetail('locator');
    else if (!params.detail) params.showDetail('locator');
  }

  function navigate(event: KeyboardEvent, step: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const next = event.key === 'Home' ? 1 : event.key === 'End' ? results.length :
      event.key === 'ArrowUp' ? Math.max(1, step - 1) : event.key === 'ArrowDown' ? Math.min(results.length, step + 1) : 0;
    if (!next) return;
    event.preventDefault();
    focused = next;
    void tick().then(() => list?.querySelector<HTMLButtonElement>('[data-index="' + next + '"]')?.focus());
  }

  $effect(() => {
    const index = locator.index;
    if (!list || !height || !index) return;
    const start = (index - 1) * pitch;
    list.scrollTop = Math.min(start, Math.max(untrack(() => top), start + pitch - height));
  });

  // 结果预览不依赖普通棋谱的悬停开关。换组、退出或后台移除结果时不能留下预览。
  let preview = $state.raw<ReviewHit | null>(null);
  $effect.pre(() => {
    void game.branchName;
    preview = null;
  });
  $effect(() => {
    const item = preview;
    if (!item || browsing || !locator.hits.some(hit => hit.step === item.step && hit.id === item.id)) return;
    // 对局预览未采用的候选时，显示该着落子前的局面，不把实着当成候选。
    game.previewMatch(item.step - Number(item.id !== undefined && !params.analyzing), item.id);
    return () => game.previewMatch(null);
  });
</script>

{#snippet category(group: ReviewGroup)}
  <button class="minor category" disabled={!group.hits.length} aria-pressed={group.key === active?.key}
    aria-label={(group.section === 'ai' ? 'AI ' : '') + group.title + ' ' + group.hits.length + ' 处'}
    onclick={() => browse(group)}>
    <ReviewMark kind={group.key}/><span>{group.title}</span><b>{group.hits.length}</b>
  </button>
{/snippet}

<div class="picker num" bind:this={panel}>
  <div class="filters">
    {#if ratings.limit}
      <div class="segments" role="group" aria-label="着法范围" style:--slot={Number(locator.all)}>
        {#each [false, true] as all}
          <button aria-pressed={locator.all === all} title={all ? '包括未采用的候选，选中后在分析中查看' : '按实战棋谱逐步查找'}
            onclick={() => { preview = null; locator.all = all; }}>
            {all ? '全部着法' : '仅实着'}
          </button>
        {/each}
      </div>
    {/if}
    <div class="sides segments" role="group" aria-label="筛选棋手"
      style:--count={3} style:--slot={locator.side === 'both' ? 0 : locator.side + 1}>
      {#each ['both', 0, 1] as const as player}
        <button aria-label={player === 'both' ? '双方' : playerName(player)}
          aria-pressed={locator.side === player} onclick={() => { preview = null; locator.side = player; }}>
          {#if player === 'both'}双方{:else}<Mark {player} inline/>{playerName(player)}{/if}
        </button>
      {/each}
    </div>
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
      {#key active.key + '/' + locator.side + '/' + locator.all}
        <div class="results scroll-y" bind:this={list} bind:clientHeight={height} onscroll={e => top = e.currentTarget.scrollTop}
          style:--pitch="{pitch}px" role="group" aria-label="定位结果，按上下方向键预览，回车确认">
          <div class="rows" style:height={results.length * pitch + 'px'}>
            {#each visible as { hit, step } (hit.step + '/' + hit.id)}
              {const row = $derived(game.rows[hit.step - 1]!)}
              {const choice = $derived(hit.id !== undefined)}
              {const label = $derived(hit.id === undefined ? row.text : analysis.label(hit.id))}
              {const description = $derived(reason(active, hit, false))}
              {const selected = $derived(step === locator.index)}
              <button class={['minor result', { selected }]} style:top={(step - 1) * pitch + 'px'}
                data-index={step} tabindex={step === (focused || locator.index || 1) ? 0 : -1}
                aria-current={selected ? 'step' : undefined} title={'第 ' + hit.step + ' 步 · ' + label + ' · ' + description + (choice ? ' · 在分析中查看' : '')}
                onpointermove={event => { if (event.pointerType === 'mouse') preview = hit; }}
                onpointerleave={() => preview = null}
                onfocus={event => { focused = step; if (event.currentTarget.matches(':focus-visible')) preview = hit; }}
                onblur={() => { focused = 0; preview = null; }} onkeydown={e => navigate(e, step)}
                onclick={() => { preview = null; confirm(hit); }}>
                <span class="number"><span class="sr-only">第</span>{hit.step}<span class="sr-only">步</span></span>
                <Mark player={row.player} hollow={row.hollow} inline/><span>{label}</span>
                {#if locator.candidates}<span class={['kind', { choice }]}>{choice ? '候选' : '实着'}</span>{/if}
                <span class="detail truncate" aria-hidden="true">{reason(active, hit)}</span>
                <span class="sr-only">{description}</span>
              </button>
            {/each}
          </div>
        </div>
      {/key}
    {:else}
      <p>无匹配着法。</p>
    {/if}
    <button class="minor restore" disabled={locator.origin > game.track.max} onclick={() => locator.clear(true)}>
      <Icon name="undo" size={15}/>返回定位前的第 {locator.origin} 步
    </button>
  {:else}
    {#if ratings.limit}
      <section>
        <h3>{locator.all ? '重点着法' : '重点局面'}</h3>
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
      <p>联机实战仅定位已回看的着法。</p>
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
  .filters { display: flex; flex-wrap: wrap; gap: 8px; }
  .segments { flex: 1; background: var(--surface-2); }
  .sides { flex-grow: 1.3; }
  .segments button { min-height: 31px; font-size: inherit; }
  .segments button[aria-pressed=true] { font-weight: 650; }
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
  .result.selected { animation: focus-move var(--emphasis) var(--settle); background: var(--accent-soft); color: var(--accent-strong); box-shadow: inset 3px 0 var(--accent); font-weight: 650; }
  .kind { color: var(--fg-2); font-size: var(--fs-xs); margin-inline-start: 4px; }
  .kind.choice { color: var(--accent-strong); }
  .number { width: 3ch; flex: none; text-align: right; color: var(--fg-2); margin-right: 4px; }
  .detail { margin-left: auto; color: var(--fg-2); font-size: var(--fs-xs); }
  .restore { justify-content: center; padding: 9px 0; margin-top: 10px; width: 100%; color: var(--accent-strong); }
  p { margin: 10px 0; line-height: 1.65; }
  @container (max-width: 370px) {
    .picker { font-size: var(--fs-xs); }
    .grid { column-gap: 6px; }
    .category, .result { padding-inline: 3px; gap: 4px; }
    .category span { text-align: left; }
    .detail { font-size: var(--fs-dense); }
  }
  @container (max-width: 340px) {
    .filters { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; }
    .results { max-height: clamp(110px, var(--space) - 320px, 465px); }
  }
  @media (pointer: coarse) { .category, .segments button { min-height: 38px; } }
</style>
