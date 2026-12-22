<script lang="ts">
  import { formatCount, type AnyRule, type Settings } from '@uttt/core';
  import { fairnessViewOf } from './decide';
  import { FAIRNESS_BATCH, fairness } from './fairness';
  import { params } from './params.svelte';
  import { prefs } from './prefs.svelte';
  import { game } from './game.svelte';
  import { unfold } from './motion';
  import Icon from './Icon.svelte';
  import Mark from './Mark.svelte';

  let { rule, settings, invalid }: { rule: AnyRule; settings: Settings; invalid: boolean } = $props();

  let snapshot = $state(fairness.snapshot());
  const perMove = $derived(prefs.options.winRateBudget.movePlayouts);
  let visibility = $state<DocumentVisibilityState>();

  $effect(() => {
    const unsubscribe = fairness.subscribe(next => (snapshot = next));
    return () => { unsubscribe(); fairness.stop(); };
  });

  $effect(() => {
    if (invalid) {
      fairness.markInvalid();
      return;
    }
    if (visibility !== 'visible') return;
    fairness.watch(rule, settings, perMove);
    return () => fairness.pause();
  });

  let reported: string | null = null;
  $effect(() => {
    if (snapshot.error === null) {
      reported = null;
      return;
    }
    if (snapshot.error === reported) return;
    reported = snapshot.error;
    params.warn('公平性评估失败。', snapshot.error);
  });

  const view = $derived(fairnessViewOf(snapshot, perMove));
  const placeholders = ([0, 1, null] as const).map(player => ({
    key: player === null ? 'draw' : 'p' + player, player, bar: 0, text: '—', count: '—', pillTip: undefined,
  }));
</script>

<svelte:document bind:visibilityState={visibility}/>
<section class="fairness num">
  <button class="toggle" aria-expanded={!snapshot.collapsed}
    title={snapshot.collapsed ? '展开公平性评估' : '收起公平性评估'}
    onclick={() => fairness.toggleCollapsed()}>
    <span class="meter-title"><Icon name="chart" size={16}/><strong>公平性评估</strong></span>
    {#if snapshot.collapsed && snapshot.playouts < 30}
      <span class="muted values">{snapshot.playouts ? `已对弈 ${snapshot.playouts} 局` : view.statusText}</span>
    {:else if snapshot.collapsed && view.rows.length}
      <span class="values rates">
        {#each view.rows as row (row.key)}
          <span title={row.pillTip} class={row.key}>
            {#if row.player !== null}<i><Mark player={row.player}/></i><span class="sr-only">{row.label}胜</span>{:else}<span>和</span>{/if}{row.text}
          </span>
        {/each}
      </span>
    {/if}
    <Icon name="down" size={15}/>
  </button>
  {#if !snapshot.collapsed}
    <div class="detail" transition:unfold>
      <div class="method">
        <strong>MCTS · {perMove ? '逐手对弈' : '快速模拟'}</strong>
        {#if game.room.ratesAllowed}
          <button class="minor" onclick={() => params.editAi('rates')}><Icon name="adjust" size={14}/>评估设置</button>
        {/if}
      </div>
      <p class="tone-note">{view.comparison ?? view.statusText}</p>
      {#each view.rows.length ? view.rows : placeholders as row (row.key)}
        <div class="result" title={row.pillTip}>
          <span>
            {#if row.player === null}和棋{:else}<i><Mark player={row.player}/></i>胜{/if}
          </span>
          <div class="track"><div class={row.key} style:transform="scaleX({row.bar / 100})"></div></div>
          <strong>{row.text}</strong>
          <span class="muted">{row.count}{#if view.rows.length} {perMove ? '局' : '次'}{/if}</span>
        </div>
      {/each}
      <p class="tone-note">{view.countsText ?? (perMove ? '已对弈 0 局' : '已模拟 0 次')}</p>
      <p class="tone-note">{view.precisionText ?? '暂无抽样误差'}</p>
      <p class="tone-note">{perMove ? `双方每步最多模拟 ${formatCount(perMove)} 次。两局一组，第二局换边。`
        : `每 ${formatCount(FAIRNESS_BATCH)} 次模拟共享一棵搜索树。`}停留在规则页会持续评估开局。</p>
    </div>
  {/if}
</section>

<style>
  .fairness { background: var(--surface-2); border-radius: var(--r-sm); font-size: var(--fs-sm); container-type: inline-size; }
  .toggle, span:not(.sr-only) { display: flex; align-items: center; gap: 4px; }
  .toggle { width: 100%; min-height: var(--control-h); padding: 8px 10px; border: 0; background: none; gap: 9px; }
  .toggle:hover:not(:disabled) { color: var(--accent-strong); background: var(--accent-soft); }
  .meter-title { margin-right: auto; white-space: nowrap; }
  .meter-title :global(svg) { color: var(--accent); }
  .toggle > :global(svg) { color: var(--fg-2); }
  strong { font-weight: 600; }
  span.values { color: var(--fg-2); white-space: nowrap; }
  span.rates { display: grid; grid-template-columns: repeat(3, 1fr); width: min(212px, 62%); }
  .rates > span { justify-content: end; }
  .p0 { color: var(--ink-0); }
  .p1 { color: var(--ink-1); order: 1; }
  i { width: 17px; height: 17px; }
  .detail { display: grid; align-content: start; gap: 7px; padding: 8px 0 12px; margin-inline: 12px; border-top: 1px solid var(--line); }
  .method { display: flex; align-items: center; justify-content: space-between; }
  .result { display: grid; align-items: center; grid-template-columns: 38px 1fr 54px 84px; text-align: right; gap: 6px; }
  .result .muted { display: block; font-size: 12px; }
  .track { height: 5px; background: var(--surface-3); border-radius: 2px; overflow: hidden; }
  .track div { background: var(--fg-3); height: 100%; transform-origin: left; transition: transform var(--reveal) var(--ease); }
  .track .p0 { background: var(--mark-0); }
  .track .p1 { background: var(--mark-1); }
  @container (max-width: 365px) {
    .toggle { gap: 4px; padding-inline: 7px; }
    span.values, .values span { font-size: 12px; gap: 3px; }
    span.rates { width: min(190px, 67%); }
    i { width: 15px; height: 15px; }
    .meter-title :global(svg) { display: none; }
  }
  @container (max-width: 301px) {
    .toggle { font-size: 12px; padding-inline: 5px; }
    .detail { margin-inline: 7px; }
    .result { grid-template-columns: 35px 1fr 50px 76px; }
  }
</style>
