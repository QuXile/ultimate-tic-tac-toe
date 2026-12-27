<script lang="ts">
  import { tick } from 'svelte';
  import { PRESET_NAME_MAX, presetNameError, type NamedPreset, type Settings } from '@uttt/core';
  import Icon from '../Icon.svelte';
  import { Menu } from '../menu.svelte';
  import { currentPreset } from './presets';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { newId } from '../storage';

  let { group, label, builtin, draft, invalid, disabled = false, describe, onapply, accepts }: {
    group: string; label: string; builtin: readonly NamedPreset[]; draft: Settings;
    invalid: boolean; disabled?: boolean;
    describe: (settings: Settings) => string;
    onapply: (settings: Settings) => void;
    accepts?: (settings: Settings) => boolean;
  } = $props();
  const custom = $derived(prefs.presets[group] ?? []);
  const visible = (p: NamedPreset) => accepts?.(p.settings) ?? true;
  const builtins = $derived(builtin.filter(visible));
  const presets = $derived([...builtins, ...custom.filter(visible)]);
  const current = $derived(invalid ? undefined : currentPreset(presets, draft));
  const canSave = $derived(!disabled && !invalid && !current);
  const menu = new Menu({
    count: () => presets.length,
    index: () => presets.findIndex(preset => preset.id === current?.id),
    pick: index => {
      const preset = presets[index]!;
      if (!disabled && current?.id !== preset.id) onapply(preset.settings);
    },
  });

  let input = $state<HTMLInputElement>();
  let editing = $state<{ preset?: NamedPreset; name: string; error: string | null }>();
  async function edit(preset?: NamedPreset) {
    await menu.close(false);
    editing = { preset, name: preset?.name ?? '', error: null };
    await tick();
    input?.focus({ preventScroll: true });
    input?.select();
  }

  async function finishEdit() {
    editing = undefined;
    await tick();
    menu.trigger?.focus({ preventScroll: true });
  }

  function save() {
    if (!editing) return;
    const preset = editing.preset;
    const name = editing.name.trim();
    editing.error = presetNameError(name, [...builtin, ...custom], preset?.id);
    if (editing.error) return;
    const saved = prefs.setPresets(group, preset
      ? custom.map(p => p.id === preset.id ? { ...p, name } : p)
      : [...custom, { id: newId(), name, settings: draft }]);
    if (!saved) {
      editing.error = '预设未能保存，请检查浏览器的可用空间。';
      return;
    }
    params.notice(preset ? `已改名为「${name}」。` : `已保存预设「${name}」。`);
    void finishEdit();
  }

  function change(preset: NamedPreset, update: boolean) {
    void menu.close(false);
    const next = update ? custom.map(p => p.id === preset.id ? { ...p, settings: draft } : p)
      : custom.filter(p => p.id !== preset.id);
    params.ask({
      title: `${update ? '更新' : '删除'}预设「${preset.name}」？`,
      message: update ? '用当前设置替换预设中的参数。已开始的对局不受影响。' : '删除后无法恢复，当前设置会保留。',
      confirmLabel: update ? '更新预设' : '删除预设',
      severity: update ? 'notice' : 'error',
      run: () => prefs.setPresets(group, next),
    });
  }
</script>

<svelte:window onclick={menu.outside} onfocusin={menu.outside} onresize={menu.place} />
<div class="presets" bind:this={menu.root}>
  <div class={['tools', { writing: !!editing }]}>
    <button class="trigger" aria-haspopup="menu" aria-expanded={menu.open} title="切换{label} · {current?.name ?? '自定义'}" {disabled}
      bind:this={menu.trigger} onclick={() => menu.toggle()} onkeydown={menu.onKeydown}>
      <span class="muted">{label}</span><strong class="truncate">{current?.name ?? '自定义'}</strong>
      <Icon name="down" size={14}/>
    </button>
    <button disabled={!canSave} title={invalid ? '请先修正设置' : current ? '当前设置已保存' : '保存为新预设'} onclick={() => void edit()}>
      <Icon name="plus" size={15}/>保存预设
    </button>
  </div>

  {#if menu.open}
    <div class="menu scroll-y" role="menu" tabindex="-1" aria-label={label} bind:this={menu.panel} onkeydown={menu.onKeydown}>
      {#each presets as preset, index (preset.id)}
        {const summary = $derived(preset.description ?? describe(preset.settings))}
        {#if index === 0 || index === builtins.length}
          <p class="tone-note">{index < builtins.length ? '内置预设' : '我的预设'}</p>
        {/if}
        <div class={['item', { on: current?.id === preset.id }]} {...menu.row(index)}>
          <div class="about">
            <strong>{preset.name}</strong>
            <span>{summary}</span>
          </div>
          {#if index >= builtins.length}
            {#if canSave}
              <button title="用当前设置更新" aria-label="更新预设「{preset.name}」" onclick={event => {
                event.stopPropagation();
                change(preset, true);
              }}><Icon name="save" size={15}/></button>
            {/if}
            <button title="改名" aria-label="改名「{preset.name}」" onclick={event => {
              event.stopPropagation();
              void edit(preset);
            }}><Icon name="edit" size={15}/></button>
            <button class="del" title="删除预设" aria-label="删除预设「{preset.name}」" onclick={event => {
              event.stopPropagation();
              change(preset, false);
            }}><Icon name="delete" size={15}/></button>
          {/if}
        </div>
      {/each}
    </div>
  {:else if editing}
    <form onsubmit={event => { event.preventDefault(); save(); }}>
      <input type="text" maxlength={PRESET_NAME_MAX} placeholder="预设名称" aria-label={editing.preset ? '新的预设名称' : '预设名称'}
        bind:this={input} bind:value={editing.name} aria-invalid={!!editing.error} oninput={() => editing!.error = null}
        onkeydown={event => {
          if (event.key === 'Escape' && !event.isComposing) {
            event.stopPropagation();
            void finishEdit();
          }
        }}/>
      <button class="primary" disabled={disabled || !editing.name.trim() || (!editing.preset && !canSave)}>保存</button>
      <button type="button" onclick={finishEdit}>取消</button>
    </form>
    {#if editing.error}<p class="tone-error" role="alert">{editing.error}</p>{/if}
  {/if}
</div>

<style>
  .presets { position: relative; min-width: 0; font-size: 13px; container-type: inline-size; }
  .presets:has(.menu, form) { z-index: 4; }
  .tools, form, .item, button { display: flex; align-items: center; gap: 8px; min-width: 0; }
  button { flex: none; height: var(--control-h); padding: 0 10px; gap: 5px; }
  .tools button:last-child { width: var(--value-w); justify-content: center; color: var(--accent-strong); }
  .tools button:last-child:disabled { color: var(--fg-2); }
  .tools { gap: 10px; }
  .tools.writing { display: none; }
  form input { height: var(--control-h); }
  .tone-error { position: absolute; inset: calc(100% + 5px) 0 auto; box-shadow: var(--shadow-1); }
  .tools .trigger { gap: 9px; white-space: nowrap; }
  .tools .trigger :global(svg) { margin-left: auto; }
  .trigger, input, .about { flex: 1; min-width: 0; }
  .trigger[aria-expanded=true] { border-color: var(--accent); }
  strong { font-weight: 600; }
  .menu {
    position: absolute; inset: calc(100% + 5px) 0 auto; padding: 4px;
    border: 1px solid var(--line-strong); border-radius: var(--r-md);
    max-height: min(360px, var(--room, 36vh)); background: var(--surface); box-shadow: var(--shadow-2);
  }
  .item { padding: 6px 8px; border-radius: calc(var(--r-md) - 5px); cursor: pointer; gap: 2px; }
  .item:hover { background: var(--surface-2); }
  .item:focus-visible { outline-offset: -2px; }
  .menu p { margin: 4px 8px; }
  .about { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; }
  .about strong, .about span { white-space: normal; overflow-wrap: anywhere; }
  .about span { color: var(--fg-2); font-size: 12px; }
  @container (max-width: 334px) {
    .tools { gap: 6px; }
    .tools button { padding-inline: 5px; font-size: 12px; }
    .tools .trigger { gap: 5px; }
    .tools button:last-child { width: auto; padding-inline: 8px; }
    .item { padding-inline: 5px; }
  }
  .on { background: var(--accent-soft); color: var(--accent-strong); }
  .item button { border: 0; color: var(--fg-3); background: transparent; padding: 6px; }
  .item button:hover:not(:disabled) { color: var(--accent); background: var(--surface); }
  .item .del:hover:not(:disabled) { color: var(--danger); background: var(--danger-soft); }
</style>
