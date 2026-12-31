<script lang="ts">
  import { untrack } from 'svelte';
  import { BUILTIN_PRESETS, PRESET_NAME_MAX, gameRule, presetNameError, presetSettings, validateConfig, type NamedPreset, type Settings } from '@uttt/core';
  import { prefs } from '../prefs.svelte';
  import { params } from '../params.svelte';
  import { newId } from '../storage';
  import { settingsEqual } from '../settings/format';
  import Icon from '../Icon.svelte';
  import Library from '../Library.svelte';
  import RulePreview from './RulePreview.svelte';

  let { current, saved, canSave, changes, reading, live, creating, onapply, close }: {
    current?: NamedPreset; saved: readonly NamedPreset[]; canSave: boolean; changes: Settings;
    reading: boolean; live: boolean; creating: boolean; onapply: (values: Settings) => void; close: () => void;
  } = $props();

  const library = $derived([...BUILTIN_PRESETS, ...saved]);
  const tags = $derived([...new Set(library.flatMap(p => p.tags ?? []))]);
  let query = $state('');
  let filter = $state<string | null>(''); // 空串为全部，null 只看本机保存的预设。
  let picked = $state<string>();
  const words = $derived(query.trim().toLowerCase().split(/\s+/));
  const groups = $derived([
    { title: '内置预设', items: filter === null ? [] : BUILTIN_PRESETS.filter(matches) },
    { title: '我的预设', items: saved.filter(matches) },
  ]);
  const visible = $derived(groups.flatMap(g => g.items));
  const item = $derived(visible.find(p => p.id === (picked ?? current?.id)) ?? visible[0]);
  const detail = $derived(item && validateConfig(gameRule, presetSettings(item), prefs.seats));
  const custom = $derived(!reading && item && saved.some(p => p.id === item.id));
  const active = $derived(!!item && item.id === current?.id);

  const formId = $props.id();
  let editing = $state(untrack(() => creating));
  let original = $state.raw<NamedPreset>();
  let name = $state('');
  let description = $state('');
  let labels = $state('');
  let error = $state('');
  // 左栏打开后右侧仍能修改草稿。保存和覆盖都只提交用户已经确认的参数。
  let source = $state.raw(untrack(() => changes));
  const changed = $derived(!settingsEqual(source, changes));
  let confirm = $state.raw<{ preset: NamedPreset; action: 'update' | 'remove' }>();
  const canSubmit = $derived(!reading && (original ? saved.includes(original) : canSave && !changed));
  const assigned = $derived([...new Set(labels.trim().split(/[\s,，、;；]+/).filter(Boolean))]);

  function matches(p: NamedPreset) {
    if (filter && !p.tags?.includes(filter)) return false;
    const text = [p.name, p.description, ...p.tags ?? []].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  }

  function dismiss() {
    error = '';
    if (confirm) confirm = undefined;
    else if (editing && !creating) editing = false;
    else close();
  }

  function edit(p: NamedPreset) {
    original = p;
    name = p.name;
    description = p.description ?? '';
    labels = p.tags?.join(' ') ?? '';
    error = '';
    editing = true;
  }

  function store(next: readonly NamedPreset[], notice: string) {
    if (!prefs.setPresets('rules', next)) {
      error = '预设未能保存。请检查浏览器是否允许保存数据，或释放空间后重试。';
      return false;
    }
    params.notice(notice);
    return true;
  }

  function save() {
    if (!canSubmit) return;
    error = presetNameError(name, library, original?.id) ?? '';
    if (!error && assigned.some(t => t === '全部' || t === '我的')) error = '「全部」和「我的」用于筛选来源，请换个标签。';
    if (!error && assigned.length > 6) error = '最多可添加 6 个标签。';
    if (!error && assigned.some(t => t.length > 12)) error = '每个标签最多 12 个字。';
    if (error) return;
    const next = {
      id: original?.id ?? newId(), name: name.trim(), description: description.trim(), tags: assigned,
      settings: original?.settings ?? source,
    };
    if (!store(original ? saved.map(p => p.id === next.id ? next : p) : [...saved, next], '已保存预设「' + next.name + '」。')) return;
    if (!original) return close();
    if (!matches(next)) {
      query = '';
      filter = null;
    }
    picked = next.id;
    editing = false;
  }

  function ask(action: 'update' | 'remove') {
    if (!custom || !item) return;
    picked = item.id;
    source = changes;
    confirm = { preset: item, action };
  }

  function commit() {
    if (!custom || !item || confirm?.preset !== item) return;
    const id = item.id;
    if (confirm.action === 'remove') {
      if (!store(saved.filter(p => p.id !== id), '已删除预设「' + item.name + '」。')) return;
      if (filter && !tags.includes(filter)) filter = '';
    } else {
      if (!canSave || changed) return;
      if (!store(saved.map(p => p.id === id ? { ...p, settings: source } : p), '已更新预设「' + item.name + '」。')) return;
    }
    confirm = undefined;
  }

  function usePreset() {
    if (!reading && !active && detail?.config) onapply(detail.config.settings);
    close();
  }

  function focus(input: HTMLInputElement) {
    queueMicrotask(() => { input.focus({ preventScroll: true }); input.select(); });
  }
</script>

<Library title={editing ? original ? '编辑预设资料' : '保存当前规则' : '规则预设库'} compact={editing}
  subtitle={editing ? original ? '只修改名称、标签和说明，保留原来的规则。' : '保存在当前浏览器。仅包含规则，不包含棋手和对局进度。'
    : '内置 ' + BUILTIN_PRESETS.length + ' 个 · 我的 ' + saved.length + ' 个'}
  selected={item?.id} close={dismiss} confirming={!!confirm} backLabel={editing && !creating ? '规则预设库' : undefined}>
  {#snippet tools()}
    <label class="search">
      <Icon name="search" size={15}/>
      <input type="search" placeholder="名称、标签或说明" aria-label="搜索规则预设" disabled={!!confirm} bind:value={query}/>
    </label>
  {/snippet}
  {#snippet filters()}
    <div class="tags filter" role="group" aria-label="筛选规则预设">
      {#each ['', null, ...tags] as tag (tag)}
        <button aria-pressed={filter === tag} disabled={!!confirm} onclick={() => filter = tag}>
          {tag === null ? '我的' : tag || '全部'}
        </button>
      {/each}
    </div>
  {/snippet}
  {#snippet list(inspect)}
    {#each groups as group (group.title)}
      {#if group.items.length}
        <section aria-label={group.title}>
          <h3>{group.title}<span>{group.items.length}</span></h3>
          {#each group.items as p (p.id)}
            <button class="entry" aria-pressed={item?.id === p.id}
              disabled={!!confirm} onclick={() => { picked = p.id; inspect(); }}>
              <strong>{p.name}</strong>
              <span>
                <small class="truncate">{p.tags?.slice(0, 2).join(' · ') || '未分类'}</small>
                {#if current?.id === p.id}<b>当前</b>{/if}
              </span>
            </button>
          {/each}
        </section>
      {/if}
    {/each}
    {#if !visible.length}
      <div class="empty">
        {filter === null && !saved.length ? '暂无自定义预设' : '没有匹配的预设'}
        <button onclick={() => { query = ''; filter = ''; }}>查看全部</button>
      </div>
    {/if}
  {/snippet}

  {#if editing}
    <form class="detail" id={formId} onsubmit={e => { e.preventDefault(); save(); }} oninput={() => error = ''}>
      <label>预设名称<input type="text" maxlength={PRESET_NAME_MAX} placeholder="给这套规则起个名字" bind:value={name} {@attach focus}/></label>
      <label>分类标签<input type="text" placeholder="用空格或逗号分隔，最多 6 个" bind:value={labels}/></label>
      <div class="tags suggestions">
        {#each [...new Set([...tags, ...assigned])] as tag (tag)}
          <button type="button" aria-pressed={assigned.includes(tag)} onclick={() => {
            error = '';
            labels = (assigned.includes(tag) ? assigned.filter(t => t !== tag) : [...assigned, tag]).join(' ');
          }}>{tag}</button>
        {/each}
      </div>
      <label>玩法说明<textarea maxlength="160" placeholder="可选，写下这套规则的亮点" rows="3" bind:value={description}></textarea></label>
      {#if !original && changed}
        <div class="changed" role="status">
          <span>{canSave ? '右侧规则已修改，请确认要保存的新草稿。' : '当前规则已保存或仍需修正。'}</span>
          {#if canSave}<button type="button" class="minor" onclick={() => source = changes}>使用新草稿</button>{/if}
        </div>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    </form>
  {:else if item}
    {#key item.id}
      <div class="detail">
        <div class="name">
          <h3>{item.name}</h3>
          {#if custom}
            <button class="minor" disabled={!!confirm} aria-label="编辑预设资料" onclick={() => edit(item!)}><Icon name="edit" size={15}/>编辑</button>
            <button class="minor remove" disabled={!!confirm} aria-label="删除预设" onclick={() => ask('remove')}><Icon name="delete" size={15}/>删除</button>
          {/if}
        </div>
        {#if item.tags?.length}
          <div class="tags detail-tags">{#each item.tags as tag}<span>{tag}</span>{/each}</div>
        {/if}
        {#if item.description}<p>{item.description}</p>{/if}
        {#if detail?.config}
          <RulePreview settings={detail.config.settings}/>
        {:else}
          <p class="error" role="alert">{detail?.error}</p>
        {/if}
      </div>
    {/key}
  {:else}
    <div class="empty">
      <h3>{filter === null && !saved.length ? '还没有保存的预设' : '没有符合条件的预设'}</h3>
      <p>{filter === null && !saved.length ? '在规则页调整参数后，点「保存预设」即可添加。' : '换个关键词或标签试试。'}</p>
    </div>
  {/if}

  {#snippet footer()}
    {#if editing}
      <span class="fine">{assigned.length} / 6 个标签</span>
      <button onclick={dismiss}>取消</button>
      <button class="primary" type="submit" form={formId} disabled={!name.trim() || !canSubmit}>保存</button>
    {:else if confirm}
      {const remove = $derived(confirm.action === 'remove')}
      {const stale = $derived(!custom || item !== confirm.preset || !remove && (changed || !canSave))}
      <span class={{ error: !!error || stale }}>{stale ? '规则或预设已变动，请取消后重新确认。' : error ||
        (remove ? '删除「' + confirm.preset.name + '」？当前规则将保留。' : '用当前规则覆盖「' + confirm.preset.name + '」？原参数无法恢复。')}</span>
      <button onclick={dismiss}>取消</button>
      <button disabled={stale} class={remove ? 'danger' : 'primary'} onclick={commit}>{remove ? '确认删除' : '确认更新'}</button>
    {:else}
      {#if custom && canSave}
        <button class="minor" onclick={() => ask('update')}><Icon name="save" size={15}/>用当前规则更新</button>
      {/if}
      <span class="fine">{reading ? '本局规则只读' : active ? '当前规则已选用此预设' : !item || custom && canSave ? '' : live ? '选用后更新新局草稿' : '选用后同步更新未开局的棋盘'}</span>
      {#if reading || active || !item}
        <button onclick={close}>{active && !reading ? '完成' : '关闭'}</button>
      {:else}
        <button class="primary" onclick={usePreset} disabled={!detail?.config}>使用此预设</button>
      {/if}
    {/if}
  {/snippet}
</Library>

<style>
  .search { display: block; position: relative; width: min(250px, 46cqi); }
  .search input { width: 100%; padding-left: 32px; font-size: 13px; min-height: 34px; }
  .search :global(svg) { position: absolute; top: 50%; left: 10px; transform: translateY(-50%); color: var(--fg-3); }
  .tags { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; }
  .tags button, .detail-tags span {
    padding: 4px 10px; background: var(--surface-2); color: var(--fg-2); border-radius: var(--r-sm);
    border: 1px solid transparent; overflow-wrap: anywhere;
  }
  .tags button[aria-pressed=true] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-strong); font-weight: 600; }
  .filter { border-bottom: 1px solid var(--line); padding: 0 16px 10px; max-height: 104px; overflow-y: auto; }
  .filter button { font-size: 13px; }
  .filter button:nth-child(2) { margin-right: 8px; }
  .detail-tags { margin-top: 6px; }
  .detail-tags span { padding: 1px 7px; background: var(--surface-3); }
  .suggestions { margin-top: 8px; max-height: 132px; overflow-y: auto; }
  .name, .changed { display: flex; align-items: center; gap: 5px; }
  .name h3 { margin-right: auto; min-width: 0; }
  .changed { margin-top: 12px; justify-content: space-between; font-size: 13px; color: var(--warn); }
  .minor { flex: none; font-size: 13px; color: var(--accent-strong); }
  .empty { color: var(--fg-2); text-align: center; padding: 26px 8px; font-size: 13px; }
  .empty button { margin: 18px auto; }
  .fine { color: var(--fg-2); font-size: 12px; }
  b { font-weight: 500; color: var(--accent-strong); flex: none; }
  small { font-size: 12px; }
  form label { display: grid; gap: 6px; font-size: 13px; margin-top: 18px; font-weight: 600; }
  form label:first-child { margin-top: 0; }
  label input, textarea { min-width: 0; font-size: 14px; font-weight: 400; }
  textarea { resize: vertical; font-family: inherit; }
  .error, .remove { color: var(--danger); overflow-wrap: anywhere; }
  @container (max-width: 619px) {
    .filter { max-height: 80px; gap: 5px; padding: 0 12px 8px; }
    .filter button { padding: 3px 8px; font-size: 12px; }
    .search input { min-height: 31px; font-size: 12px; }
    .minor { padding: 4px; font-size: 12px; }
  }
  @container (max-width: 315px) {
    .name { flex-wrap: wrap; }
    .name h3 { flex-basis: 100%; }
  }
  @media (max-height: 490px) {
    .filter { padding-block: 4px; max-height: 42px; }
  }
</style>
