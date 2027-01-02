<script lang="ts">
  import {
    ROUTE_PRESETS, resolveGrid, routingOf, customRouting,
    type Settings,
  } from '@uttt/core';
  import RouteMap from './RouteMap.svelte';
  import SideDetail from '../SideDetail.svelte';
  import Icon from '../Icon.svelte';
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

  const id = $props.id();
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
    editing = undefined;
    onchange(customRouting(grid, next));
  }
</script>

<div class="routing">
  {#if error && grid && !reading}
    <div>
      落子映射 <button class="minor" onclick={() => change('same')}>恢复同号指引</button>
      <span class="invalid tone-note">{mode === 'custom' ? '请重设映射或恢复尺寸。' : '仅正方形可旋转 90°。'}</span>
    </div>
  {:else}
    <SideDetail name="routing" title="落子映射" icon="route">
      {#snippet trigger(props, pinned)}
        {const action = $derived(pinned ? '取消固定' : reading ? '查看' : '编辑')}
        <button class="entry" {...props} aria-label={action + '落子映射'} disabled={!grid}>
          落子映射 <span><Icon name={pinned ? 'pin' : reading ? 'eye' : 'edit'} size={14}/>{action}</span>
          {#if mode === 'custom' && targets.length}<small class="tone-note">第 1 格 → 第 {targets[0]! + 1} 宫</small>{/if}
        </button>
      {/snippet}
      {#key reading}
        {#if !error && grid}
          <div class="pattern-detail">
            {#if !reading}<p class="tone-note">多格可指向同一宫。</p>{/if}
            {#if reading}
              <RouteMap {grid} routing={raw} />
              <span class="sequence num">目标宫 · {targets.map(n => n + 1).join(' · ')}</span>
            {:else}
              <RouteMap {grid} routing={raw} bind:pick onassign={assign} />
              <div class="bulk">
                <div class="summary">
                  <label for={id}>批量填写目标宫</label>
                  {#if bulk}
                    <button class="minor" onclick={() => editing = undefined}>取消</button>
                    <button class="minor" disabled={!parsed} onclick={() => { if (parsed) change(parsed); }}>更新映射</button>
                  {/if}
                </div>
                <textarea {id} rows={grid.cells > 16 ? 3 : grid.cells > 9 ? 2 : 1}
                  aria-label="按格号填写目标宫号" aria-invalid={!!bulk && !parsed} aria-describedby="{id}-hint"
                  value={bulk?.text ?? mapping} oninput={event => {
                    const text = event.currentTarget.value;
                    editing = text === mapping ? undefined : { mapping, text };
                  }}></textarea>
                <span id="{id}-hint" class={['tone-note', { invalid: !!bulk && !parsed }]}>按格序填 {grid.cells} 个宫号（1 至 {grid.cells}），用空格或逗号分隔。</span>
              </div>
            {/if}
          </div>
        {/if}
      {/key}
    </SideDetail>
  {/if}
  <div class="controls">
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
  </div>
</div>

<style>
  .routing { display: grid; grid-template-columns: minmax(0, 1fr) var(--value-w); gap: 8px; align-items: center; }
  .controls { text-align: right; }
  select { width: 100%; min-width: 0; height: var(--control-h); font-size: var(--fs-sm); }
  .entry {
    display: flex; flex-wrap: wrap; align-items: center; text-align: left; gap: 2px 6px; min-height: var(--control-h);
    background: none; padding: 3px 6px; margin-left: -6px; color: var(--fg); border: none; font-weight: 500;
  }
  .entry span { display: flex; align-items: center; gap: 3px; color: var(--accent-strong); font-size: var(--fs-sm); }
  .entry small { flex-basis: 100%; font-weight: 400; }
  .bulk { display: grid; gap: 6px; min-width: 0; }
  .invalid, textarea[aria-invalid=true] { color: var(--danger); border-color: var(--danger); }
  .summary { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: var(--fs-sm); min-height: 32px; }
  .summary label { margin-right: auto; font-weight: 550; }
  .summary button { min-height: 32px; }
  .sequence { font-size: var(--fs-sm); color: var(--fg-2); line-height: 1.65; }
  textarea { color: var(--fg); border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--surface); font: inherit; width: 100%; padding: 8px; line-height: 1.6; resize: vertical; font-variant-numeric: tabular-nums; }
</style>
