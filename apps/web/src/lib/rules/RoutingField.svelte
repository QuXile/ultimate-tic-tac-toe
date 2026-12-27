<script lang="ts">
  import {
    ROUTE_PRESETS, resolveGrid, routingOf, customRouting,
    type Settings,
  } from '@uttt/core';
  import RouteMap from './RouteMap.svelte';
  import PatternField from './PatternField.svelte';
  import { unfold } from '../motion';
  import { params } from '../params.svelte';

  let { settings, error, reading = false, onchange }: {
    settings: Settings;
    reading?: boolean;
    error?: string;
    onchange: (value: string) => void;
  } = $props();

  const grid = $derived.by(() => {
    try { return resolveGrid(settings); } catch { return null; }
  });
  const raw = $derived(settings['routing']);
  const mode = $derived(ROUTE_PRESETS.find(p => p.value === raw)?.value ?? 'custom');
  const options = $derived(ROUTE_PRESETS.map(item => ({
    ...item, disabled: grid?.cols !== grid?.rows && (item.value === 'clockwise' || item.value === 'counterclockwise'),
  })));
  const targets = $derived(grid && !error ? routingOf(grid, raw) : []);

  $effect(() => {
    if ((!grid || error) && params.detail?.name === 'routing') params.detail = null;
  });

  let pick = $state<number>();
  const mapping = $derived(targets.map(n => n + 1).join(' '));
  let editing = $state<{ mapping: string; text: string }>();
  const bulk = $derived(editing?.mapping === mapping ? editing : null);
  const parsed = $derived.by(() => {
    if (!bulk || !grid) return null;
    try { return customRouting(grid, bulk.text); } catch { return null; }
  });

  function change(value: string) {
    editing = undefined;
    pick = undefined;
    if (value !== 'custom') return onchange(value);
    if (!grid) return;
    onchange(customRouting(grid, error ? routingOf(grid) : targets));
    params.showDetail('routing');
  }
  function assign(cell: number, board: number) {
    if (!grid || board === targets[cell]) return;
    const next: number[] = [...targets];
    next[cell] = board;
    if (bulk) bulk.mapping = bulk.text = next.map(n => n + 1).join(' ');
    onchange(customRouting(grid, next));
  }
</script>

<div class="routing">
  <PatternField name="routing" title="落子映射"
    repair={{ apply: () => change('same'), label: '恢复同号指引' }}
    {reading} disabled={!grid} error={error && (mode === 'custom' ? '请重设映射或恢复尺寸。' : '仅正方形可旋转 90°。')}
    summary={targets.length ? `第 1 格 → 第 ${targets[0]! + 1} 宫` : ''}>
    {#snippet controls()}
      {#if reading}
        <strong>{options.find(item => item.value === mode)?.label ?? '自定义映射'}</strong>
      {:else}
        <select aria-label="落子映射" value={mode} disabled={!grid} aria-invalid={!!error} onchange={event => change(event.currentTarget.value)}>
          {#each options as item}
            <option value={item.value} disabled={item.disabled}>{item.label}</option>
          {/each}
          <option value="custom">自定义映射</option>
        </select>
      {/if}
    {/snippet}
    {#key reading}
      {#if !error && grid}
        <div class="pattern-detail">
          <p class="tone-note">{reading ? '点击左图中的格子，查看对方下一手的目标宫。' : '先在左图选格，再在右图选目标宫。多个格子可指向同一宫。'}</p>
          {#if reading}
            <RouteMap {grid} routing={raw} />
          {:else}
            <RouteMap {grid} routing={raw} bind:pick onassign={assign} />
            <div class="summary">
              <span>各格对应的目标宫</span>
              <button class="minor" aria-expanded={!!bulk} onclick={() => {
                editing = bulk ? undefined : { mapping, text: mapping };
              }}>{bulk ? '取消填写' : '批量填写'}</button>
            </div>
          {/if}
          <span class="sequence num">{reading ? '目标宫 · ' : ''}{targets.map(n => n + 1).join(' · ')}</span>
          {#if !reading && bulk}
            <div class="bulk" transition:unfold>
              <textarea rows={grid.cells > 16 ? 3 : 2} aria-label="按格号填写目标宫号" aria-invalid={!parsed} bind:value={bulk.text}></textarea>
              <div class="summary">
                <span class={{ invalid: !parsed }}>按格号顺序输入 {grid.cells} 个宫号（1 至 {grid.cells}），用空格或逗号分隔。</span>
                <button class="minor" disabled={!parsed} onclick={() => { if (parsed) change(parsed); }}>更新映射</button>
              </div>
            </div>
          {/if}
        </div>
      {/if}
    {/key}
  </PatternField>
</div>

<style>
  .routing { min-width: 0; }
  .bulk { display: grid; gap: 6px; }
  .invalid, textarea[aria-invalid=true] { color: var(--danger); border-color: var(--danger); }
  .summary { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; font-size: var(--fs-xs); color: var(--fg-3); }
  .sequence { font-size: 13px; color: var(--fg-2); line-height: 1.65; }
  textarea { color: var(--fg); border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--surface); font: inherit; width: 100%; padding: 8px; line-height: 1.6; resize: vertical; font-variant-numeric: tabular-nums; }
</style>
