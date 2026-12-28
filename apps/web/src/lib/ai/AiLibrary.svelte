<script lang="ts">
  import { BUILTIN_PRESETS, ruleName, supportsModelPreset, type AiPurpose, type MatchConfig } from '@uttt/core';
  import { aiPresetFor, type ModelSet } from '../../../models/catalog';
  import { importLocalModels, removeLocalModel } from '../../../models/local';
  import { modelEntries, strategyEntries, recommended, presetName, type LibraryKind } from './library';
  import Library from '../Library.svelte';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';

  let { kind, purpose, models, config, role, remote, reading, disabled, active, close, choose }: {
    kind: LibraryKind; purpose: AiPurpose; models: ModelSet; config?: MatchConfig | null; role: string;
    remote: boolean; reading: boolean; disabled: boolean; active: string;
    close: () => void; choose: (id: string) => void;
  } = $props();

  const neural = $derived(kind === 'gnn');
  const topic = $derived(neural ? '模型' : '策略');
  const algorithm = $derived(kind === 'minimax' ? 'Minimax' : 'MCTS');
  const preset = $derived(config && aiPresetFor(config.settings));
  const entries = $derived(kind === 'gnn' ? modelEntries(game.catalog, models, remote, purpose) : strategyEntries(kind, models, purpose));
  const automatic = $derived(recommended(kind, models, purpose)?.id);
  const used = $derived(active === 'auto' ? automatic : active);
  const available = $derived(entries.filter(e => e.status === 'verified'));
  const trials = $derived(entries.filter(e => e.status === 'untested'));
  const groups = $derived([
    { label: '可用', rows: available },
    { label: '可试用', rows: trials },
    { label: '不可用', rows: entries.filter(e => e.status === 'incompatible') },
  ]);
  let picked = $state<string>();
  const item = $derived(entries.find(e => e.id === (picked ?? used ?? automatic)) ?? available[0] ?? trials[0] ?? entries[0]);
  const support = $derived(config && item && item.status !== 'incompatible');
  const current = $derived(item?.id === active);
  const count = $derived(available.length + trials.length);
  const inUse = $derived(item?.local && game.modelUse(item.id));
  let input = $state<HTMLInputElement>();
  let importing = $state(false);
  let confirming = $state(false);
  let busy = $state(false);
  let info = $state('');
  let error = $state('');
  let target = $state<string>();
  const targets = $derived(BUILTIN_PRESETS.map(p => ({ id: p.id, enabled: supportsModelPreset(p) })));
  const importPreset = $derived(target ?? targets.find(p => p.enabled && p.id === preset)?.id ?? 'standard-default');

  function review(id = picked) {
    picked = id;
    confirming = importing = false;
    info = error = '';
  }

  async function install(files: File[]) {
    busy = true;
    info = error = '';
    try {
      const added = await importLocalModels(files, importPreset);
      await game.refreshModels();
      review(added[0]!.id);
      info = '已在本机保存 ' + added.length + ' 个模型。';
    } catch (e) {
      error = e instanceof Error ? e.message : '无法导入，请检查文件。';
    } finally { busy = false; }
  }

  async function remove() {
    if (!item?.local || inUse || !confirming) return;
    busy = true;
    try {
      await removeLocalModel(item.id);
      await game.refreshModels();
      review(used);
      info = '已移除本地模型。';
    } catch { error = '无法移除模型，请允许浏览器修改本站数据。'; }
    finally { busy = false; }
  }

  function dismiss() {
    if (!busy) close();
  }
</script>

<Library title={neural ? '神经网络模型库' : '搜索策略库'}
  subtitle={role + ' · ' + (neural ? '' : algorithm + ' · ') + (config
    ? ruleName(config.settings, prefs.presets['rules']) + ' ' + config.settings['cols'] + ' × ' + config.settings['rows']
      + ' · ' + (count ? count + ' 个可选项' : '暂无可用' + topic) : '请先修正规则')}
  selected={importing ? undefined : item?.id} close={dismiss} {busy}>
  {#snippet tools()}
    {#if neural}
      <button class="minor add" aria-label="导入本地模型" disabled={busy} aria-pressed={importing}
        onclick={() => { review(); importing = true; }}>
        <Icon name="upload" size={16}/><span>导入<span class="full">本地模型</span></span>
      </button>
    {/if}
  {/snippet}
  {#snippet list()}
    {#each groups as { label, rows } (label)}
      {#if rows.length}
        <section aria-label={label}>
          <h3 class={{ ok: rows === available, trial: rows === trials }}>{label}<span>{rows.length}</span></h3>
          {#each rows as row (row.id)}
            {const selected = $derived(!importing && item?.id === row.id)}
            {const unavailable = $derived(row.status === 'incompatible')}
            <button class={{ entry: true, unavailable }} aria-pressed={selected}
              disabled={busy} onclick={() => review(row.id)}>
              <strong>{row.name}</strong>
              <span>{row.type}
                <small class={{ ok: row.status === 'verified', trial: row.status === 'untested' }}>
                  {row.id === used && !unavailable ? active === 'auto' ? '自动选用' : '使用中' : row.id === automatic ? '推荐' : row.badge}
                </small>
              </span>
            </button>
          {/each}
        </section>
      {/if}
    {/each}
  {/snippet}

  {#if neural && (game.libraryError || error)}<p class="error" role="alert">{error || game.libraryError}</p>{/if}
  {#if info}<p class="notice">{info}</p>{/if}
  {#if importing || !item}
    <h3>导入本地模型</h3>
    <p>可同时选择多个使用图接口 v1 的 ONNX 文件。模型只保存在当前浏览器，仅限本站使用，不会上传。</p>
    <label class="preset">没有清单时，模型适用的规则
      <select value={importPreset} disabled={busy} onchange={e => target = e.currentTarget.value}>
        {#each targets as p}
          <option value={p.id} disabled={!p.enabled}>{presetName(p.id)}{p.enabled ? '' : '（图接口不支持）'}</option>
        {/each}
      </select>
    </label>
    <p>若模型附带 manifest.json，请和 ONNX 一起选择。清单中的规则和说明优先。仅导入可信文件，试运行通过不代表预测准确。</p>
    <input type="file" accept=".onnx,.json" multiple hidden bind:this={input}
      onchange={e => { const file = e.currentTarget; if (file.files?.length) void install(Array.from(file.files)); file.value = ''; }}/>
    <button class="primary install" disabled={busy} onclick={() => input?.click()}><Icon name="upload" size={16}/>{busy ? '正在验证模型…' : '选择文件'}</button>
    <p class="fine">清除网站数据会移除本地模型。联机时仅本机的建议、评估和评级可使用它们。</p>
  {:else}
    {#key item.id}
      <div class="detail">
        <h3>{item.name}</h3>
        <p>{item.description}</p>
        {#if !config}<p class="note">请先修正规则设置。</p>
        {:else if item.note}<p class="note">{item.note}</p>{/if}
        <dl>
          {#each item.facts as [label, value]}
            {#if value}<dt>{label}</dt><dd class={{ identifier: label === '模型标识' }}>{value}</dd>{/if}
          {/each}
        </dl>
      </div>
    {/key}
  {/if}

  {#snippet footer()}
    {#if importing || !item}
      <span class="fine">支持纯价值与双头模型</span>
      <button disabled={busy} onclick={() => item ? review() : close()}>{item ? '返回模型库' : '关闭'}</button>
    {:else if confirming}
      <span>移除后仍可回看存档。继续对局前需补齐模型或更换棋手。</span>
      <button disabled={busy} onclick={() => confirming = false}>取消</button>
      <button class="remove" disabled={busy} onclick={remove}>确认移除</button>
    {:else}
      {#if item.local}
        <button class="minor remove" disabled={!!inUse || busy} onclick={() => confirming = true}><Icon name="delete" size={15}/>移除</button>
      {/if}
      <span class="fine">{inUse ? inUse + '正在使用' : reading ? '当前设置只读' : !support ? '仅可查看' + topic + '资料'
        : current ? '已指定此' + topic : item.id === used ? '已自动匹配，指定后保持不变' : item.status === 'untested' ? '尚未验证，谨慎试用' : '确认后生效'}</span>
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
  small { font-size: inherit; color: var(--fg-3); }
  .trial { color: var(--warn); }
  .ok, .add { color: var(--accent-strong); }
  .add { margin-left: auto; flex: none; }
  .add[aria-pressed=true] { background: var(--accent-soft); }
  .error, .notice, .note { padding: 8px 12px; font-size: 13px; border-radius: var(--r-sm); margin: 12px 0 0; }
  .notice, .error { margin: 0 0 14px; }
  .notice { background: var(--accent-soft); color: var(--accent-strong); }
  .note { color: var(--warn); background: var(--warn-soft); }
  .error, .remove { color: var(--danger); }
  .error { background: var(--danger-soft); }
  .identifier { font-family: monospace; }
  .preset { display: grid; gap: 8px; margin-block: 20px 10px; font-size: 14px; font-weight: 600; }
  .preset select { width: 100%; min-width: 0; font-weight: 400; }
  .install { margin: 18px 0 12px; }
  .fine { font-size: 12px; color: var(--fg-3); }
  @media (max-width: 650px) {
    .add { padding: 6px 8px; font-size: 13px; }
  }
  @media (max-width: 360px) {
    .add .full { display: none; }
  }
</style>
