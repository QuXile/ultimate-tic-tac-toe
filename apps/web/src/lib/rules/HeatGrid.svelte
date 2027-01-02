<script lang="ts">
  import { symmetricPositions, type Grid } from '@uttt/core';
  import { gridPaths } from '../board/geometry';
  import { prefs } from '../prefs.svelte';
  import { type heatSquares, included, paintStroke, selectionPaths } from './heatGrid';

  let { grid, squares, masks, selected, bands, reading, symmetry, preview, select, inspect, apply }: {
    grid: Grid; squares: ReturnType<typeof heatSquares>; masks: readonly number[] | null; selected?: number;
    bands: readonly { shade: number; path: string }[]; reading: boolean; symmetry: boolean; preview?: readonly number[];
    select: (index: number) => void; inspect: (index?: number, draft?: number[]) => void; apply: (next: number[]) => void;
  } = $props();

  const pattern = $props.id();
  const { width, height } = $derived(squares);
  const lines = $derived(gridPaths(width, height, grid.cols, grid.rows));
  const position = $derived(selected ?? 0);
  const fixed = $derived(squares.cells[position]!);
  const editable = $derived(!reading && !!masks && !preview);
  let map: HTMLButtonElement;
  let hover = $state<number>();
  let keyboard = $state(false);
  const target = $derived(hover ?? (keyboard ? position : undefined));
  const focus = $derived(target === undefined ? undefined : squares.cells[target]);

  let drag = $state.raw<{
    id: number; grid: Grid; source: typeof masks; reading: boolean; symmetry: boolean;
    touch: boolean; index: number; add: boolean; draft?: number[];
  }>();
  // 拖动时只画草稿，权限、规则或选区在松手前变化就放弃本次输入。
  const stroke = $derived(drag?.grid === grid && drag.source === masks && drag.reading === reading &&
    drag.symmetry === symmetry ? drag : undefined);
  const visible = $derived(preview ?? stroke?.draft ?? masks);
  // 强调线只沿选区内侧绘制，留空的一格与单独选中一格的轮廓朝向不同。
  const outline = $derived(visible && selectionPaths(squares, visible));
  const add = $derived(stroke?.add ?? (target !== undefined && masks && !included(squares, masks, target)));
  const linked = $derived.by(() => {
    if (!editable || !symmetry || !focus || !masks) return '';
    return symmetricPositions(grid, focus.board, focus.cell).filter(i =>
      i !== target && included(squares, masks!, i) !== add
    ).map(i => {
      const { x, y } = squares.cells[i]!;
      return `M${x + .16} ${y + .16}h.68v.68h-.68Z`;
    }).join('');
  });

  function point(index?: number) {
    if (hover === index && !keyboard && !drag) return;
    keyboard = false;
    hover = index;
    inspect(index, stroke?.draft);
  }

  function locate(event: PointerEvent) {
    const box = map.getBoundingClientRect();
    const x = Math.floor((event.clientX - box.left) * width / box.width);
    const y = Math.floor((event.clientY - box.top) * height / box.height);
    if (x >= 0 && x < width && y >= 0 && y < height) return squares.byLocation[y * width + x];
  }

  function begin(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    const index = locate(event);
    if (index === undefined) return;
    map.setPointerCapture(event.pointerId);
    const { board, cell } = squares.cells[index]!;
    const add = !masks || !(masks[board]! & 1 << cell);
    const touch = event.pointerType === 'touch';
    const draft = editable && !touch ? paintStroke(grid, squares, masks!, index, index, add, symmetry) : undefined;
    drag = { id: event.pointerId, grid, source: masks, reading, symmetry, touch, index, add, draft };
    point(index);
  }

  function move(event: PointerEvent) {
    if (!event.isPrimary || (drag && drag.id !== event.pointerId)) return;
    const index = locate(event);
    if (!stroke) {
      if (event.pointerType === 'mouse') point(index);
      return;
    }
    if (index === stroke.index) return;
    // 触屏滚动或缩放时不画线，触点离开原格后也不提交。
    if (stroke.touch || index === undefined) return cancel();
    const { draft, add } = stroke;
    drag = { ...stroke, index, draft: draft && paintStroke(grid, squares, draft, stroke.index, index, add, symmetry) };
    point(index);
  }

  function cancel() {
    drag = undefined;
    point();
  }

  function finish(event: PointerEvent) {
    if (event.pointerId !== drag?.id) return;
    move(event);
    const completed = stroke;
    cancel();
    if (!completed) return;
    commit(completed.index, completed.draft);
  }

  function commit(index: number, draft?: number[]) {
    if (drag) return;
    if (!editable || !masks) return select(index);
    const { board, cell } = squares.cells[index]!;
    const add = !(masks[board]! & 1 << cell);
    const next = draft ?? paintStroke(grid, squares, masks, index, index, add, symmetry);
    apply(next);
    select(index);
  }

  function navigate(event: KeyboardEvent) {
    if (event.key === 'Escape' && drag) {
      event.preventDefault();
      event.stopPropagation();
      return cancel();
    }
    if (event.key === ' ' || event.key === 'Enter') {
      keyboard = true;
      hover = undefined;
      inspect(position);
      if (event.repeat) event.preventDefault();
      return; // 按钮原生点击同时支持键盘和读屏器。
    }
    let { x, y } = fixed;
    switch (event.key) {
      case 'ArrowLeft': x--; break;
      case 'ArrowRight': x++; break;
      case 'ArrowUp': y--; break;
      case 'ArrowDown': y++; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (drag || x < 0 || y < 0 || x >= width || y >= height) return;
    keyboard = true;
    hover = undefined;
    const index = squares.byLocation[y * width + x]!;
    select(index);
    inspect(index);
  }
</script>

<svelte:window onblur={cancel}/>

<button bind:this={map} type="button" class={{ editable, previewing: !!preview }}
  aria-label="首步热力图，第 {fixed.board + 1} 宫第 {fixed.cell + 1} 格，{!visible ? '待选格' : included(squares, visible, position) ? '可选' : '受限'}，方向键移动{editable ? '，空格切换' : ''}"
  onfocus={() => { if (map.matches(':focus-visible')) { keyboard = true; inspect(position); } }}
  onblur={cancel}
  onpointerdown={begin} onpointermove={move} onpointerup={finish}
  onpointercancel={event => { if (drag?.id === event.pointerId) cancel(); }}
  onlostpointercapture={event => { if (drag?.id === event.pointerId) cancel(); }}
  onpointerleave={() => { if (!drag && !keyboard) point(); }}
  onclick={event => { if (!event.detail) commit(position); }} onkeydown={navigate}>
  <svg viewBox="0 0 {width} {height}" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <pattern id={pattern} width="1" height="1" patternUnits="userSpaceOnUse">
        <circle cx=".5" cy=".5" r=".07" fill="var(--line-strong)"/>
      </pattern>
      {#if prefs.colorBlind}
        {#each [0, 1] as player}
          <pattern id="{pattern}-{player}" width="1" height="1" patternUnits="userSpaceOnUse"
            fill="none" stroke="var(--ink-{player})" stroke-width=".048" stroke-linecap="round">
            {#if player === 0}<path d="M.37 .37l.26 .26m0-.26L.37 .63"/>
            {:else}<circle cx=".5" cy=".5" r=".15"/>{/if}
          </pattern>
        {/each}
      {/if}
    </defs>
    <rect width={width} height={height} fill="url(#{pattern})"/>
    <g class="bands" opacity={bands.length ? 1 : 0}>
      {#each bands as {shade, path} (shade)}
        {const player = $derived(shade >= 0 ? 0 : 1)}
        <path d={path} fill="color-mix(in srgb, var(--mark-{player}) {Math.abs(shade) * (prefs.colorBlind ? 1.3 : 2)}%, var(--surface))"/>
        {#if prefs.colorBlind && shade !== 0}
          <path d={path} fill="url(#{pattern}-{player})"/>
        {/if}
      {/each}
    </g>
    <path d={lines.fine} stroke="var(--board-line)"/>
    <path d={lines.bold} stroke="var(--board-rail)" stroke-width="2.5"/>
    {#if outline?.edge}
      <g fill="none" stroke="var(--selection)">
        <path d={outline.inner} stroke-width=".11" stroke-linecap="round" opacity=".23"/>
        <path class="edge" d={outline.edge} stroke="var(--surface)" opacity=".86" stroke-width="3.5"/>
        <path class="edge" d={outline.edge} stroke-width="1.75" stroke-dasharray={preview ? undefined : '4 3'}/>
      </g>
    {/if}
    {#if linked}
      <path d={linked} fill="var(--accent-soft)" fill-opacity=".52" stroke="var(--accent-strong)" stroke-width="1.5"/>
    {/if}
    {#if focus}
      <g transform="translate({focus.x} {focus.y})" class="target">
        <rect x=".06" y=".06" width=".88" height=".88" rx=".09" stroke="var(--surface)" stroke-width="4" fill="none"/>
        <rect x=".06" y=".06" width=".88" height=".88" rx=".09" stroke="var(--selection)" stroke-width="2" fill="none"/>
        {#if editable && !stroke?.draft}
          <circle cx=".5" cy=".5" r=".24" fill="var(--primary)"/>
          <path d={add ? 'M.38 .5H.62M.5 .38V.62' : 'M.38 .5H.62'} stroke="white" stroke-width=".054" stroke-linecap="round"/>
        {/if}
      </g>
    {:else if reading && selected !== undefined}
      <circle cx={fixed.x + .78} cy={fixed.y + .22} r=".085" fill="var(--selection)" stroke="var(--surface)" stroke-width=".035"/>
    {/if}
  </svg>
</button>

<style>
  button {
    --selection: var(--accent-strong);
    display: block; width: 100%; aspect-ratio: var(--heat-aspect); padding: 0; border: 0;
    border-radius: var(--r-sm); box-shadow: 0 0 0 1.5px var(--board-rail); overflow: hidden; user-select: none;
  }
  button:hover:enabled { background: var(--surface); }
  .editable { cursor: crosshair; }
  svg { display: block; width: 100%; height: 100%; pointer-events: none; }
  .previewing { --selection: var(--status-spec); }
  svg > path, .edge, .target rect { vector-effect: non-scaling-stroke; }
  svg > path { stroke-linejoin: round; }
  .target { animation: appear var(--quick) var(--ease); }
  .bands { transition: opacity var(--reveal) var(--ease); }
</style>
