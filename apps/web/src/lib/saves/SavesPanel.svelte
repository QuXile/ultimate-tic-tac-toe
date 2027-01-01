<script lang="ts">
  import { BUILTIN_PRESETS, gameRule, goalsOf, openingLabel, presetSettings } from '@uttt/core';
  import { game } from '../game.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import { playerName, saveResultLabel, victorySummary } from '../settings/format';
  import { params } from '../params.svelte';
  import { saves } from './saves.svelte';
  import { reviewExample } from './reviewExample';
  import SidePanel from '../SidePanel.svelte';

  // 只缩写与内置预设完全一致的说明。搜索时显示命中的完整文本。
  const summaries = new Map(BUILTIN_PRESETS.map(preset => {
    const settings = presetSettings(preset);
    const grid = gameRule.grid(settings);
    const summary = [grid.cols + '×' + grid.rows, openingLabel(settings), victorySummary(goalsOf(settings, grid))];
    return [gameRule.describeSettings(settings), summary.join(' · ')] as const;
  }));
  const count = $derived(saves.metas.length);
  const playing = $derived(saves.metas.filter((meta) => meta.outcomeKind === 'playing').length);
  let body = $state<HTMLDivElement>();
  let search = $state('');
  let searchBox = $state<HTMLInputElement>();
  let result = $state('all');
  let exampleId = $state('');
  const example = $derived(saves.metas.find(row => row.id === exampleId));
  let selected = $state.raw(new Set<string>());
  const query = $derived(search.trim().toLowerCase().replace(/x/g, '×'));
  const visible = $derived(saves.metas.filter(meta =>
    (result === 'all' || meta.outcomeKind === result) &&
    (!query || [meta.ruleName, meta.settings, when(meta.startedAt)].join(' ').toLowerCase().includes(query))));
  const checkedIds = $derived(visible.filter(meta => selected.has(meta.id)).map(meta => meta.id));
  const allSelected = $derived(visible.length > 0 && checkedIds.length === visible.length);

  function toggleSelect(id: string) {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    selected = next;
  }
  function toggleAll() {
    selected = new Set(allSelected ? [] : visible.map(meta => meta.id));
  }
  function clearSelection() { selected = new Set(); }

  function clearFilters() {
    search = '';
    result = 'all';
    clearSelection();
    if (body) body.scrollTop = 0;
  }

  async function addExample() {
    try {
      const id = await saves.importGames([reviewExample()]);
      if (!id) return;
      exampleId = id;
      clearFilters();
    } catch (error) {
      params.error('无法导入复盘示例。', String(error));
    }
  }

  function openExample() {
    if (!example || game.shared) return;
    game.loadSave(example.id);
    if (saves.activeId === exampleId) params.openPanel('analysis');
  }

  async function onImport(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file === undefined) return;
    try {
      const text = await file.text();
      const before = count;
      await saves.importJson(text);
      if (count > before) clearFilters();
    } catch (error) {
      params.error('导入失败。', error instanceof Error ? error.message : String(error));
    } finally {
      input.value = '';
    }
  }
  function when(ms: number): string {
    return new Date(ms).toLocaleString('zh-CN', { hour12: false });
  }
  function rowTitle(row: { startedAt: number; updatedAt: number }): string {
    const head = `开局于 ${when(row.startedAt)}`;
    return row.updatedAt === row.startedAt ? head : `${head} · 最近修改 ${when(row.updatedAt)}`;
  }
</script>

<SidePanel panel="saves" title="存档" topic={result + query} bind:body>
  {#snippet toolbar()}
    <div class="library">
      {#if saves.writeError}
        <div class="warning tone-error" role="alert">
          <span title={saves.writeError}>有未保存的进度，请在关闭页面前导出。</span>
          <button onclick={() => saves.retry()}>重试保存</button>
        </div>
      {/if}
      {#if count}
        <div class="filters">
          <div class="search">
            <Icon name="search" size={16}/>
            <input type="text" aria-label="搜索本地存档" placeholder="规则、尺寸或日期" bind:value={search}
              bind:this={searchBox} oninput={clearSelection}/>
            {#if search}
              <button aria-label="清空搜索" onclick={() => { search = ''; clearSelection(); searchBox?.focus(); }}>
                <Icon name="close" size={15}/>
              </button>
            {/if}
          </div>
          <select aria-label="对局结果" bind:value={result} onchange={clearSelection}>
            <option value="all">全部结果</option>
            <option value="playing">进行中</option>
            <option value="win">已分胜负</option>
            <option value="draw">和棋</option>
            <option value="aborted">已中止</option>
          </select>
        </div>
      {:else}
        <h3 class="block-title"><Icon name="save" size={18}/>本地存档</h3>
      {/if}
      <label class="file btn" title="导入存档"><Icon name="upload" size={15}/>导入
        <input type="file" aria-label="导入存档" accept="application/json,.json" onchange={onImport}/>
      </label>
      {#if count}
        <div class={['selection num', { picking: !!checkedIds.length }]}>
          <label>
            <input type="checkbox" indeterminate={checkedIds.length > 0 && !allSelected}
              disabled={!visible.length} checked={allSelected} aria-label="全选" onchange={toggleAll}/>
            {checkedIds.length ? `已选 ${checkedIds.length} 份` : '全选'}
          </label>
          {#if checkedIds.length}
            <button onclick={() => saves.exportSelected(checkedIds)}>
              <Icon name="download" size={15}/>{checkedIds.length === count ? '导出全部' : '导出已选'}
            </button>
            <button class="danger" disabled={game.shared && !!saves.activeId && checkedIds.includes(saves.activeId)}
              aria-label="删除已选 {checkedIds.length} 份" onclick={() => game.deleteSelected(checkedIds)}>
              <Icon name="delete" size={15}/>删除已选
            </button>
          {:else}
            <span class="tone-note" role="status">{query || result !== 'all'
              ? `找到 ${visible.length} / ${count} 份` : `本地 ${count} 份 · 进行中 ${playing} 份`}</span>
          {/if}
        </div>
      {/if}
    </div>
  {/snippet}

  {#if !count}
    <div class="empty">
      <span><Icon name="save" size={30}/></span>
      <strong>还没有存档</strong>
      <p>开局后自动保存在此浏览器。</p>
    </div>
  {:else if !visible.length}
    <div class="empty">
      <span><Icon name="search" size={28}/></span>
      <strong>没有匹配的存档</strong>
      <button onclick={clearFilters}>清空筛选</button>
    </div>
  {:else}
    <ul class="save-list">
      {#each visible as meta (meta.id)}
        {const current = $derived(meta.id === saves.activeId)}
        {const date = $derived(when(meta.startedAt))}
        {const supported = $derived(gameRule.meta.id === meta.ruleId &&
          gameRule.meta.version === meta.archive.config.ruleVersion)}
        <li class={{ current, selected: selected.has(meta.id) }}>
          <label class="meta">
            <input type="checkbox" checked={selected.has(meta.id)}
              aria-label={current ? '选择当前对局' : `选择 ${date} 开始的一局`}
              onchange={() => toggleSelect(meta.id)}/>
            <strong class="truncate" title={meta.ruleName}>{meta.ruleName}</strong>
            {#if current}<span class="active">当前</span>
            {:else if meta.id === exampleId}<span class="active">复盘示例</span>{/if}
            <span class="result num">
              {#if meta.outcomeKind === 'win' && meta.winner !== null}
                <span class="stone"><Mark player={meta.winner}/></span>
                <span class="sr-only">{playerName(meta.winner)}</span>胜
              {:else}
                {saveResultLabel(meta.outcomeKind)}
              {/if}
              <span class="moves">{meta.moves} 步</span>
            </span>
          </label>
          <p class="settings" title={meta.settings}>{supported && !query ? summaries.get(meta.settings) ?? meta.settings : meta.settings}</p>
          <div class="ops">
            <time class="num" title={rowTitle(meta)}>{date}</time>
            {#if current}
              <button class="read" title="复制当前进度，后续落子仍会更新原存档"
                onclick={() => saves.saveCopy(game.liveArchive, game.rule)}>
                <Icon name="copy" size={14}/>创建副本
              </button>
            {:else if !supported}
              <span class="tone-note" title="请导出存档，使用对应版本的游戏打开。">版本不符</span>
            {:else}
              <button class="read" disabled={game.room.locked} onclick={() => game.loadSave(meta.id)}>
                <Icon name="play" size={13}/>{game.shared ? '载入副本' : '读档'}
              </button>
            {/if}
            <button aria-label={`导出 ${date} 的存档`} title="导出存档" onclick={() => current ? game.exportCurrentSave() : saves.exportArchive(meta.archive, meta.startedAt)}>
              <Icon name="download" size={16}/>
            </button>
            <button class="danger" aria-label={`删除 ${date} 的存档`} title={game.shared && current ? '共享期间保留当前存档' : '删除存档'}
              disabled={game.shared && current} onclick={() => game.deleteSelected([meta.id])}>
              <Icon name="delete" size={16}/>
            </button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}

  {#snippet actions()}
    {#if game.shared}
      <footer class="page-actions tone-note">
        <Icon name="seats" size={16}/>
        仅房主保存。载入副本会向全员公开所有分支和备注。
      </footer>
    {:else}
      <footer class="page-actions tone-note example">
        {#if example && example.id !== saves.activeId}
          <span>第 41 步，哪一格能保和？</span>
          <button onclick={openExample} disabled={!!saves.writeError}>读档并分析</button>
        {:else}
          <span>{count ? '读档后继续落子会更新原档。' : '比较两条分支，找出唯一能保和的落点。'}</span>
          <button onclick={addExample} title="新增一份标准规则棋谱，保留当前对局">导入复盘示例</button>
        {/if}
      </footer>
    {/if}
  {/snippet}
</SidePanel>

<style>
  .library, .save-list, .empty { font-size: var(--fs-sm); }
  .library {
    padding: var(--panel-y) var(--panel-x) 0; display: grid; align-items: center;
    grid-template-columns: minmax(0, 1fr) auto; gap: 8px;
  }
  .selection, .warning { grid-column: 1 / -1; }
  .file, .filters, .warning, .selection, label, .result, .ops, time, button {
    display: flex; align-items: center; gap: 8px; min-width: 0;
  }
  .file, button { flex: none; white-space: nowrap; justify-content: center; gap: 5px; }
  .file {
    position: relative; overflow: hidden; color: var(--accent-strong); font-weight: 550; padding: 0 12px;
    height: var(--control-h); border-color: var(--line); background: var(--accent-soft);
  }
  .file:hover { border-color: var(--accent); }
  .file:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
  .file input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
  .warning { justify-content: space-between; }
  .warning button { color: var(--danger); padding: 6px; border-color: currentColor; }
  .filters { gap: 8px; }
  .search { flex: 1; position: relative; min-width: 0; color: var(--fg-3); transition: color var(--dur); }
  .search > :global(svg), .search button { position: absolute; top: 50%; transform: translateY(-50%); }
  .search > :global(svg) { left: 10px; pointer-events: none; }
  .search button { right: 3px; width: 28px; height: 28px; }
  .search input { width: 100%; padding-inline: 33px 6px; color: var(--fg); }
  .search:has(button) input { padding-right: 32px; }
  .filters select, .search input { height: var(--control-h); }
  .filters select { min-width: 102px; }
  .filters :is(input, select):focus-visible { border-color: var(--accent); outline-offset: -2px; }
  .search:focus-within { color: var(--accent); }
  .selection {
    transition: color var(--dur), background-color var(--dur);
    margin-inline: calc(-1 * var(--panel-x)); padding-inline: var(--panel-x); min-height: 40px;
    background: var(--surface-2); border-block: 1px solid var(--line); color: var(--fg-2);
  }
  .selection.picking { background: var(--accent-soft); color: var(--accent-strong); }
  .selection > :is(button, span), .empty { animation: appear var(--dur) var(--ease); }
  .search button, .active { animation: icon-in var(--dur) var(--settle); }
  .selection label { margin-right: auto; min-height: 32px; }
  .selection label, .meta { cursor: pointer; }
  input[type='checkbox'] { margin: 0; flex: none; width: 16px; height: 16px; }
  .save-list { list-style: none; margin: 0; padding: 0; }
  li {
    transition: background-color var(--dur), box-shadow var(--dur);
    padding: 10px max(5px, calc(var(--panel-x) + 100% - 100cqi)) 9px var(--panel-x);
    border-bottom: 1px solid var(--line); content-visibility: auto; contain-intrinsic-block-size: auto 94px;
  }
  li.current { box-shadow: inset 3px 0 var(--accent); }
  @media (hover: hover) {
    li:not(.selected):hover { background: var(--surface-2); }
    .meta:hover strong { color: var(--accent-strong); }
  }
  li.selected { background: color-mix(in srgb, var(--accent-soft) 60%, var(--surface)); }
  .meta strong { font-size: 15px; font-weight: 650; transition: color var(--dur); }
  .active { white-space: nowrap; background: var(--accent-soft); color: var(--accent-strong); padding: 1px 6px; border-radius: 4px; font-size: 12px; }
  .result { margin-left: auto; gap: 3px; white-space: nowrap; color: var(--fg-2); }
  .moves { border-left: 1px solid var(--line-strong); margin-left: 6px; padding-left: 9px; line-height: 1; }
  .stone { display: flex; width: 17px; height: 17px; }
  .settings {
    margin: 4px 0 5px 24px; color: var(--fg-2); font-size: var(--fs-xs);
    overflow-wrap: anywhere;
  }
  .ops { padding-left: 24px; gap: 5px; }
  time { margin-right: auto; gap: 5px; font-size: var(--fs-xs); color: var(--fg-3); }
  button { padding: 0 7px; height: 32px; border: 0; background: transparent; color: var(--fg-2); }
  .ops .read { min-width: 72px; padding-inline: 10px; color: var(--accent-strong); font-weight: 550; border: 1px solid var(--line-strong); }
  .selection button { color: var(--accent-strong); }
  button:hover:not(:disabled) { background: var(--accent-soft); color: var(--accent-strong); border-color: var(--accent); }
  .selection button:hover:not(:disabled) { background: var(--surface); }
  button.danger:hover:not(:disabled), .selection .danger { color: var(--danger); }
  button.danger:hover:not(:disabled) { background: var(--danger-soft); }
  .empty {
    display: grid; place-content: center; justify-items: center; text-align: center;
    color: var(--fg-3); gap: 10px; padding: 18px; min-height: 80%; margin-left: 6px;
  }
  .empty span { display: grid; place-items: center; width: 60px; height: 60px; background: var(--surface-2); border-radius: 50%; }
  .empty strong { color: var(--fg); font-size: 16px; }
  .empty p { margin: 0; line-height: 1.8; }
  .empty button { padding-inline: 12px; background: var(--accent-soft); color: var(--accent-strong); }
  footer { align-items: flex-start; color: var(--fg-2); }
  footer :global(svg) { margin-top: 1px; color: var(--fg-3); }
  .example { align-items: center; justify-content: space-between; }
  .example button { background: var(--accent-soft); color: var(--accent-strong); min-height: var(--control-h); padding-inline: 10px; }
  @container (max-width: 386px) {
    .ops .read :global(svg), .file :global(svg) { display: none; }
    .ops { gap: 2px; }
    .ops .read { min-width: 58px; padding-inline: 7px; }
    .selection { gap: 2px; }
    .filters, .library { gap: 6px; }
    .filters select { min-width: 0; padding-inline: 5px; }
    .file { padding-inline: 8px; }
  }
  @container (max-width: 348px) {
    .ops { padding-left: 0; }
    .filters input, .selection button { font-size: 12px; }
    .filters input { padding-left: 27px; padding-right: 2px; }
    .search > :global(svg) { left: 7px; }
    .selection button { padding-inline: 5px; }
    .file { padding-inline: 7px; }
  }
  @media (max-height: 480px) {
    .library { gap: 6px; padding-top: 6px; }
    footer { padding-block: 6px; }
  }
</style>
