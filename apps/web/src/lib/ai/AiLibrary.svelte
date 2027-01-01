<script module lang="ts">
  import type { Model } from '../../../models/catalog';
  declare const __UTTT_MODEL_DETAILS__: Record<string, Partial<Model>>;
  const details = typeof __UTTT_MODEL_DETAILS__ === 'undefined' ? {} : __UTTT_MODEL_DETAILS__;
</script>

<script lang="ts">
  import { aiRuleId, BUILTIN_PRESETS, ruleName, supportsModelPreset, type AiPurpose, type MatchConfig } from '@uttt/core';
  import { aiPresetFor, type ModelSet } from '../../../models/catalog';
  import { importLocalModels, removeLocalModel } from '../../../models/local';
  import { recommended, type LibraryKind } from './library';
  import { modelEntries, strategyEntries, presetName, type Entry } from './libraryDetails';
  import Library from '../Library.svelte';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';

  let { title, kind, purpose, models, config, role, remote, reading, disabled, active, pending, close, choose }: {
    title: string; kind: LibraryKind; purpose: AiPurpose; models: ModelSet; config?: MatchConfig | null; role: string;
    remote: boolean; reading: boolean; disabled: boolean; active: string; pending: boolean;
    close: () => void; choose: (id: string) => void;
  } = $props();

  const neural = $derived(kind === 'gnn');
  const topic = $derived(neural ? '模型' : '策略');
  const preset = $derived(config && aiPresetFor(config.settings));
  const automatic = $derived(recommended(kind, models, purpose)?.id);
  const used = $derived(active === 'auto' ? automatic : active);
  const archived = $derived(game.catalog.filter(m => m.archived));
  let history = $state<boolean>();
  const historical = $derived(history ?? archived.some(m => m.id === used));
  const entries = $derived(kind === 'gnn'
    ? modelEntries(game.catalog.filter(m => !!m.archived === historical)
      .map(m => m.local ? m : { ...details[m.id], ...m }), models, remote, purpose)
    : strategyEntries(kind, models, purpose));
  const available = $derived(entries.filter(e => e.status === 'verified'));
  const trials = $derived(entries.filter(e => e.status === 'untested'));
  const groups = $derived([
    { label: '可用', rows: available },
    { label: '可试用', rows: trials },
    { label: '不可用', rows: entries.filter(e => e.status === 'incompatible') },
  ]);
  let picked = $state<string>();
  const item = $derived(entries.find(e => e.id === (picked ?? (used || automatic))) ?? available[0] ?? trials[0] ?? entries[0]);
  const support = $derived(config && item && item.status !== 'incompatible');
  const current = $derived(item?.id === active);
  const inUse = $derived(item?.local && game.modelUse(item.id));
  let library: Library | undefined;
  let input = $state<HTMLInputElement>();
  let importing = $state(false);
  let removing = $state<string>();
  const confirming = $derived(!!removing && removing === item?.id);
  let busy = $state(false);
  let info = $state('');
  let error = $state('');
  let target = $state<string>();
  const targets = BUILTIN_PRESETS.filter(p => aiRuleId(p.id) === p.id)
    .map(p => ({ id: p.id, enabled: supportsModelPreset(p) }));
  const importPreset = $derived(target ?? targets.find(p => p.enabled && p.id === preset)?.id ?? 'standard-default');

  function review(id = picked) {
    picked = id;
    importing = false;
    removing = undefined;
    info = error = '';
  }

  async function install(files: File[]) {
    busy = true;
    info = error = '';
    try {
      const added = await importLocalModels(files, importPreset);
      await game.refreshModels();
      history = false;
      review(added[0]!.id);
      info = '已在本机保存 ' + added.length + ' 个模型。';
      if (library) library.inspect();
      else params.notice(info);
    } catch (e) {
      error = e instanceof Error ? e.message : '无法导入，请检查文件。';
      if (!library) params.error(error);
    } finally { busy = false; }
  }

  async function remove() {
    if (!item?.local || inUse || !confirming) return;
    busy = true;
    try {
      await removeLocalModel(item.id);
      await game.refreshModels();
      history = undefined;
      review(used || automatic);
      info = '已移除本地模型。';
      if (!library) params.notice(info);
    } catch {
      error = '无法移除模型，请允许浏览器修改本站数据。';
      if (!library) params.error(error);
    } finally { busy = false; }
  }

  function dismiss() {
    if (busy) return;
    if (confirming || importing) review();
    else close();
  }
</script>

{#snippet usage(row: Entry)}
  {#if config && row.id === used && row.status !== 'incompatible'}
    <small class="ok state"><Icon name="check" size={13}/>{pending ? '待应用' : active === 'auto' ? '自动选用' : '使用中'}</small>
  {:else if config && row.id === automatic}
    <small class="ok state"><Icon name="rating" size={13}/>推荐</small>
  {/if}
{/snippet}

{#snippet scopes()}
  <div class="scopes" role="group" aria-label="模型范围">
    {#each [false, true] as old}
      <button class="minor" aria-pressed={historical === old} disabled={busy || confirming || importing}
        onclick={() => { history = old; review(used || automatic || ''); }}>
        {old ? '已归档' : '常用'} <span>{old ? archived.length : game.catalog.length - archived.length}</span>
      </button>
    {/each}
  </div>
{/snippet}

<Library bind:this={library} title={importing ? '导入本地模型' : title}
  filters={neural && archived.length ? scopes : undefined}
  subtitle={role + ' · ' + (config
    ? ruleName(config.settings, prefs.presets['rules']) + ' · ' + config.settings['cols'] + ' × ' + config.settings['rows']
    : '请先修正规则')}
  selected={importing ? undefined : item?.id} close={dismiss} {busy} {confirming}
  backLabel={importing ? '模型库' : undefined}>
  {#snippet tools()}
    {#if neural && !importing && (item || archived.length)}
      <button class="minor add" aria-label="导入本地模型" disabled={busy || confirming}
        onclick={() => { review(); importing = true; }}>
        <Icon name="upload" size={16}/><span>导入<span class="full">本地模型</span></span>
      </button>
    {/if}
  {/snippet}
  {#snippet list(inspect)}
    {#each groups as { label, rows } (label)}
      {#if rows.length}
        <section aria-label={label}>
          <h3 class={{ ok: rows === available, trial: rows === trials }}>{label}<span>{rows.length}</span></h3>
          {#each rows as row (row.id)}
            {const selected = $derived(!importing && item?.id === row.id)}
            {const unavailable = $derived(row.status === 'incompatible')}
            <button class={{ entry: true, unavailable }} aria-pressed={selected} title={row.name}
              disabled={busy || confirming} onclick={() => { review(row.id); inspect(); }}>
              <strong>{row.name}</strong>
              {#if neural}
                <span>
                  <small class="truncate">{#if row.local}<Icon name="file" size={13}/>{/if}{row.type}</small>
                  {@render usage(row)}
                </span>
              {:else}
                {@render usage(row)}
              {/if}
            </button>
          {/each}
        </section>
      {/if}
    {/each}
    {#if !entries.length}<p class="fine">暂无{topic}</p>{/if}
  {/snippet}

  {#if neural && (game.libraryError || error)}<p class="error" role="alert">{error || game.libraryError}</p>{/if}
  {#if info}<p class="notice" role="status">{info}</p>{/if}
  {#if neural && (importing || !item)}
    {#if !importing}<h3>导入本地模型</h3>{/if}
    <p>选择一个或多个 ONNX 模型（图接口 v1）。如有 manifest.json 请一并选择，以清单中的规则和说明为准。</p>
    <label class="preset">无清单时的适用规则
      <select value={importPreset} disabled={busy} onchange={e => target = e.currentTarget.value}>
        {#each targets as p}
          <option value={p.id} disabled={!p.enabled}>{presetName(p.id)}{p.enabled ? '' : '（图接口不支持）'}</option>
        {/each}
      </select>
    </label>
    <p>仅导入可信文件。试运行通过不代表预测准确。</p>
    <input type="file" accept=".onnx,.json" multiple hidden bind:this={input}
      onchange={e => { const file = e.currentTarget; if (file.files?.length) void install(Array.from(file.files)); file.value = ''; }}/>
    <button class="primary install" disabled={busy} onclick={() => input?.click()}><Icon name="upload" size={16}/>{busy ? '正在验证模型…' : '选择文件'}</button>
    <p class="fine">模型仅保存在此浏览器的本站数据中，不会上传。清除数据即移除模型。联机时仅供本机建议、评估和评级使用。</p>
  {:else if item}
    {#key item.id}
      <div class="detail">
        <h3>{item.name}</h3>
        <div class="summary">
          {@render usage(item)}
          <strong class={{ ok: item.status === 'verified', trial: item.status === 'untested' }}>
            {item.badge}
          </strong>
          <span>{item.type}</span>
        </div>
        {#if item.archiveReason}
          <p class="history">{item.archiveReason}仅支持手动选择。</p>
        {/if}
        {#if item.description}<p>{item.description}</p>{/if}
        {#if config && item.note}<p class={item.status === 'verified' ? 'notice' : 'note'}>{item.note}</p>{/if}
        <dl>
          {#each item.facts as [label, value]}
            {#if value}<dt>{label}</dt><dd class={{ identifier: label === '模型标识' }}>{value}</dd>{/if}
          {/each}
        </dl>
      </div>
    {/key}
  {:else}
    <p>暂无{topic}可供选择。</p>
  {/if}

  {#snippet footer()}
    {#if importing || !item}
      <span class="fine">{neural ? '支持纯价值与双头模型' : ''}</span>
      <button disabled={busy} onclick={dismiss}>{importing ? '取消导入' : '关闭'}</button>
    {:else if confirming}
      <span>移除后仍可回看存档。继续对局前需补齐模型或更换棋手。</span>
      <button disabled={busy} onclick={dismiss}>取消</button>
      <button class="danger" disabled={busy || !!inUse} onclick={remove}>确认移除</button>
    {:else}
      {#if item.local}
        <button class="minor remove" disabled={!!inUse || busy} onclick={() => removing = item!.id}><Icon name="delete" size={15}/>移除</button>
      {/if}
      <span class="fine">{inUse ? inUse + '正在使用' : reading ? '当前设置只读' : !support ? ''
        : current && pending ? '选好两路策略后生效' : current ? '' : item.id === used ? '指定后不再自动匹配'
        : item.status === 'untested' ? '尚未验证，谨慎试用' : ''}</span>
      {#if reading || (current && support)}
        <button disabled={busy} onclick={dismiss}>{reading ? '关闭' : '完成'}</button>
      {:else}
        <button class="primary" disabled={disabled || !support || busy}
          onclick={() => choose(item.id)}>{!support ? '当前不可用' : item.status === 'untested' ? '试用此' + topic : '指定此' + topic}</button>
      {/if}
    {/if}
  {/snippet}
</Library>

<style>
  .scopes { display: flex; gap: 16px; padding: 0 14px; border-bottom: 1px solid var(--line); }
  .scopes button { padding: 6px 5px 9px; border-radius: 0; font-size: var(--fs-sm); color: var(--fg-2); }
  .scopes span { font-variant-numeric: tabular-nums; }
  .scopes button[aria-pressed=true] { color: var(--accent-strong); box-shadow: inset 0 -3px var(--accent); font-weight: 650; }
  .detail .history { padding: 8px 10px; background: var(--surface-2); border-radius: var(--r-sm); }
  small { flex: none; font-size: var(--fs-xs); color: var(--fg-3); }
  small.truncate { flex: 0 1 auto; min-width: 0; }
  .state { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; font-weight: 600; }
  .entry > .state { margin-top: 3px; }
  .entry .truncate :global(svg) { vertical-align: -.15em; margin-right: 3px; }
  .detail dl { padding-top: 12px; border-top: 1px solid var(--line); }
  .summary {
    display: flex; align-items: center; flex-wrap: wrap; gap: 5px 12px;
    margin: 6px 0 12px; font-size: 13px; color: var(--fg-2);
  }
  .summary strong { font-weight: 600; }
  .summary .state { background: var(--accent-soft); padding: 3px 8px; border-radius: var(--r-sm); }
  .trial { color: var(--warn); }
  .ok, .add { color: var(--accent-strong); }
  .add { margin-left: auto; flex: none; }
  .error, .notice, .note { padding: 8px 12px; font-size: 13px; border-radius: var(--r-sm); margin: 12px 0 0; }
  .notice[role=status], .error { margin: 0 0 14px; }
  .notice { background: var(--accent-soft); color: var(--accent-strong); }
  .note { color: var(--warn); background: var(--warn-soft); }
  .error, .remove { color: var(--danger); }
  .error { background: var(--danger-soft); }
  .identifier { font-family: monospace; user-select: all; }
  .preset { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; margin-block: 20px 10px; font-size: 14px; font-weight: 600; }
  .preset select { width: 100%; min-width: 0; font-weight: 400; text-overflow: ellipsis; }
  .install { margin: 18px 0 12px; }
  .fine { font-size: 12px; color: var(--fg-3); }
  @container (max-width: 620px) {
    .add { padding: 6px 8px; font-size: 13px; }
    .add .full { display: none; }
  }
  @container (max-width: 330px) {
    .summary { font-size: 12px; gap: 4px 8px; }
    .preset { font-size: 13px; margin-block: 12px 8px; }
    .install { width: 100%; }
  }
</style>
