<script lang="ts">
  import { BUILTIN_PRESETS, diffSettings, type Settings } from '@uttt/core';
  import { prefs } from '../prefs.svelte';
  import { params } from '../params.svelte';
  import { game } from '../game.svelte';
  import { currentPreset } from '../settings/presets';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import Icon from '../Icon.svelte';
  import RuleLibrary from './RuleLibrary.svelte';

  let { draft, invalid, reading, live, onapply }: {
    draft: Settings; invalid: boolean; reading: boolean; live: boolean; onapply: (values: Settings) => void;
  } = $props();

  const changes = $derived(diffSettings(draft));
  const saved = $derived(prefs.presets['rules'] ?? []);
  const current = $derived(invalid ? undefined : currentPreset([...BUILTIN_PRESETS, ...saved], changes));
  const canSave = $derived(!reading && !invalid && !current);
  let mode = $state<'browse' | 'save'>();
  function open(save: boolean) {
    params.detail = null;
    mode = save ? 'save' : 'browse';
  }
</script>

<div class="control">
  <button class="browse" aria-haspopup="dialog" aria-expanded={!!mode} onclick={() => open(false)}>
    <Icon name="rules" size={16}/><span>规则预设</span>
    <strong class="truncate">{current?.name ?? '自定义'}</strong>
    <Icon name="chevronRight" size={14}/>
  </button>
  {#if reading}
    <SettingAccess locked label={game.room.guest ? '只读 · 房主设置' : '只读 · 本局规则'}/>
  {:else}
    <button class="add" disabled={!canSave} title={invalid ? '请先修正规则' : current ? '已保存，可在预设库中查看' : '保存为新预设'}
      aria-haspopup="dialog" onclick={() => open(true)}><Icon name="plus" size={15}/>保存预设</button>
  {/if}
</div>

{#if mode}
  <RuleLibrary {current} {saved} {canSave} {changes} {reading} {live} {onapply} creating={mode === 'save'} close={() => mode = undefined}/>
{/if}

<style>
  .control, button { display: flex; align-items: center; gap: 9px; min-width: 0; font-size: 13px; }
  button { height: var(--control-h); padding-inline: 10px; white-space: nowrap; }
  .browse { flex: 1; color: var(--fg-2); }
  .browse :global(svg:first-child) { color: var(--accent-strong); }
  strong { margin-right: auto; font-weight: 600; color: var(--fg); }
  .add { width: var(--value-w); justify-content: center; color: var(--accent-strong); gap: 5px; }
  .add:disabled { color: var(--fg-2); }
  @container (max-width: 364px) {
    button { font-size: 12px; padding-inline: 6px; gap: 5px; }
    .add { width: auto; }
    .browse :global(svg:first-child) { display: none; }
  }
</style>
