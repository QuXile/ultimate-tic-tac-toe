<script module lang="ts">
  import type { Model } from '../../../models/catalog';
  declare const __UTTT_MODEL_DETAILS__: Record<string, Partial<Model>>;
  const details = typeof __UTTT_MODEL_DETAILS__ === 'undefined' ? {} : __UTTT_MODEL_DETAILS__;
</script>

<script lang="ts">
  import { aiRuleId, BUILTIN_PRESETS, resolveModel, ruleName, supportsModelPreset, type AiPurpose, type MatchConfig } from '@uttt/core';
  import { aiPresetFor, type ModelSet } from '../../../models/catalog';
  import { importLocalModels, removeLocalModel } from '../../../models/local';
  import { modelEntries, presetName, type Entry } from './libraryDetails';
  import Library from '../Library.svelte';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import { errorHint, sentence } from '../uiText';
  import PanelState from '../PanelState.svelte';

  let { title, purpose, models, config, role, remote, reading, disabled, active, close, choose }: {
    title: string; purpose: AiPurpose; models: ModelSet; config: MatchConfig; role: string;
    remote: boolean; reading: boolean; disabled: boolean; active: string;
    close: () => void; choose: (id: string) => void;
  } = $props();

  const preset = $derived(aiPresetFor(config.settings));
  const automatic = $derived(resolveModel(models, 'auto', purpose)?.id);
  const used = $derived(active === 'auto' ? automatic : active);
  const entries = $derived(modelEntries(
    game.catalog.map(m => m.local ? m : { ...details[m.id], ...m }), models, remote, purpose));
  const available = $derived(entries.filter(e => e.status === 'verified'));
  const trials = $derived(entries.filter(e => e.status === 'untested'));
  const groups = $derived([
    { label: '可用', rows: available },
    { label: '可试用', rows: trials },
    { label: '不可用', rows: entries.filter(e => e.status === 'incompatible') },
  ]);
  let picked = $state<string>();
  const item = $derived(entries.find(e => e.id === (picked ?? (used || automatic))) ?? available[0] ?? trials[0] ?? entries[0]);
  const manage = $derived(!reading && !remote && !disabled && models.supportsGraph);
  const support = $derived(item && item.status !== 'incompatible');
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
    if (!manage || busy) return;
    busy = true;
    info = error = '';
    try {
      const added = await importLocalModels(files, importPreset);
      await game.refreshModels();
      review(added[0]!.id);
      info = '已在本机保存 ' + added.length + ' 个模型';
      if (library) library.inspect();
      else params.notice(info);
    } catch (e) {
      error = errorHint(e, '无法导入，请检查文件。');
      if (!library) params.warn(error);
    } finally { busy = false; }
  }

  async function remove() {
    if (!manage || busy || !item?.local || inUse || !confirming) return;
    busy = true;
    try {
      await removeLocalModel(item.id);
      await game.refreshModels();
      review(used || automatic);
      info = '已移除本地模型';
      if (!library) params.notice(info);
    } catch {
      error = '无法移除模型，请允许浏览器修改本站数据。';
      if (!library) params.warn(error);
    } finally { busy = false; }
  }

  function dismiss() {
    if (busy) return;
    if (confirming || importing) review();
    else close();
  }
</script>

{#snippet usage(row: Entry)}
  {#if row.id === used && row.status !== 'incompatible'}
    <small class="ok state"><Icon name="check" size={13}/>{active === 'auto' ? '自动选用' : '使用中'}</small>
  {:else if row.id === automatic}
    <small class="ok state"><Icon name="rating" size={13}/>推荐</small>
  {/if}
{/snippet}

<Library bind:this={library} title={importing ? '导入本地模型' : title}
  subtitle={role + ' · ' + ruleName(config.settings, prefs.presets['rules']) + ' · ' + config.settings['cols'] + ' × ' + config.settings['rows']}
  selected={importing ? undefined : item?.id} close={dismiss} {busy} {confirming}
  backLabel={importing ? '模型库' : undefined}>
  {#snippet tools()}
    {#if manage && !importing && item}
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
              <span>
                <small class="truncate">{#if row.local}<Icon name="file" size={13}/>{/if}{row.type}</small>
                {@render usage(row)}
              </span>
            </button>
          {/each}
        </section>
      {/if}
    {/each}
    {#if !entries.length}<PanelState icon="file" title="暂无模型" compact/>{/if}
  {/snippet}

  {#if (!remote && game.libraryError) || error}<p class="tone-error" role="alert">{sentence(error || game.libraryError)}</p>{/if}
  {#if info}<p class="tone-success" role="status">{sentence(info)}</p>{/if}
  {#if manage && (importing || !item)}
    {#if !importing}<h3>导入本地模型</h3>{/if}
    <p>请选择 ONNX 模型（图接口 v1）。有 manifest.json 时请一并选择，以清单为准。</p>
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
    <button class="accent install" disabled={busy} onclick={() => input?.click()}><Icon name="upload" size={16}/>{busy ? '正在验证模型…' : '选择文件'}</button>
    <p class="fine">模型仅存于本机，清除站点数据会移除模型。联机时仅供本机评估和建议使用。</p>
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
        {#if item.description}<p>{item.description}</p>{/if}
        {#if item.note}<p class={item.status === 'verified' ? 'tone-success' : 'tone-warning'}>{sentence(item.note)}</p>{/if}
        <dl>
          {#each item.facts as [label, value]}
            {#if value}<dt>{label}</dt><dd class={{ identifier: label === '模型标识' }}>{value}</dd>{/if}
          {/each}
        </dl>
      </div>
    {/key}
  {/if}

  {#snippet footer()}
    {#if !item || (manage && importing)}
      <button disabled={busy} onclick={dismiss}>{importing ? '取消导入' : '关闭'}</button>
    {:else if manage && confirming}
      <span>移除后仍可回看存档。继续对局前需补齐模型或更换棋手。</span>
      <button disabled={busy} onclick={dismiss}>取消</button>
      <button class="danger" disabled={busy || !!inUse} onclick={remove}>确认移除</button>
    {:else}
      {#if manage && item.local}
        <button class="minor remove" disabled={!!inUse || busy} onclick={() => removing = item!.id}><Icon name="delete" size={15}/>移除</button>
      {/if}
      <span class="fine">{manage && inUse ? inUse + '正在使用'
        : !reading && support && !current && item.id === used ? '指定后不再自动匹配' : ''}</span>
      {#if reading || (current && support)}
        <button disabled={busy} onclick={dismiss}>{reading ? '关闭' : '完成'}</button>
      {:else}
        <button class="accent" disabled={disabled || !support || busy}
          onclick={() => choose(item.id)}>{!support ? '当前不可用' : item.status === 'untested' ? '试用此模型' : '指定此模型'}</button>
      {/if}
    {/if}
  {/snippet}
</Library>

<style>
  small { flex: none; font-size: var(--fs-xs); color: var(--fg-3); }
  small.truncate { flex: 0 1 auto; min-width: 0; }
  .state { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; font-weight: 600; }
  .entry .truncate :global(svg) { vertical-align: -.15em; margin-right: 3px; }
  .detail dl { padding-top: 12px; border-top: 1px solid var(--line); }
  .summary {
    display: flex; align-items: center; flex-wrap: wrap; gap: 5px 12px;
    margin: 6px 0 12px; font-size: var(--fs-sm); color: var(--fg-2);
  }
  .summary strong { font-weight: 600; }
  .summary .state { background: var(--accent-soft); padding: 3px 8px; border-radius: var(--r-sm); }
  .trial { color: var(--warn); }
  .ok, .add { color: var(--accent-strong); }
  .add { margin-left: auto; flex: none; }
  p[role] { margin: 0 0 14px; }
  .detail :is(.tone-success, .tone-warning) { margin-top: 12px; }
  .remove { color: var(--danger); }
  .identifier { font-family: monospace; user-select: all; }
  .preset { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; margin-block: 20px 10px; font-size: var(--fs-md); font-weight: 600; }
  .preset select { width: 100%; min-width: 0; font-weight: 400; text-overflow: ellipsis; }
  .install { margin: 18px 0 12px; }
  .fine { font-size: var(--fs-xs); color: var(--fg-3); }
  @container (max-width: 620px) {
    .add { padding: 6px 8px; font-size: var(--fs-sm); }
    .add .full { display: none; }
  }
  @container (max-width: 330px) {
    .summary { font-size: var(--fs-xs); gap: 4px 8px; }
    .preset { font-size: var(--fs-sm); margin-block: 12px 8px; }
    .install { width: 100%; }
  }
</style>
