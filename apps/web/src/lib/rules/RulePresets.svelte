<script lang="ts">
  import { BUILTIN_PRESETS, diffSettings, type Settings } from '@uttt/core';
  import { prefs } from '../prefs.svelte';
  import { reveal } from '../motion';
  import { game } from '../game.svelte';
  import { currentPreset } from '../settings/presets';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import Icon from '../Icon.svelte';
  import SidePage from '../SidePage.svelte';
  import PanelError from '../PanelError.svelte';

  let { draft, invalid, reading, live, onapply }: {
    draft: Settings; invalid: boolean; reading: boolean; live: boolean; onapply: (values: Settings) => void;
  } = $props();

  const changes = $derived(diffSettings(draft));
  const saved = $derived(prefs.presets['rules'] ?? []);
  const current = $derived(invalid ? undefined : currentPreset([...BUILTIN_PRESETS, ...saved], changes));
  const canSave = $derived(!reading && !invalid && !current);
</script>

{#snippet library(creating: boolean, close: () => void)}
  {#await import('./RuleLibrary.svelte') then { default: RuleLibrary }}
    <RuleLibrary {current} {saved} {canSave} {changes} {reading} {live} {onapply} {creating} {close}/>
  {:catch error}
    <PanelError name="规则预设库" {error}/>
  {/await}
{/snippet}

<div class="control">
  <SidePage title="规则预设库" icon="rules" width={760} library>
    {#snippet trigger(props)}
      <button {...props} class="browse">
        <Icon name="rules" size={16}/><span>规则预设</span>
        {#key current?.id}<strong class="truncate" in:reveal>{current?.name ?? '自定义'}</strong>{/key}
        <Icon name="chevronLeft" size={14}/>
      </button>
    {/snippet}
    {#snippet children(close)}{@render library(false, close)}{/snippet}
  </SidePage>
  {#if reading}
    <SettingAccess locked label={game.room.guest ? '只读 · 房主设置' : '只读 · 本局规则'}/>
  {:else}
    <SidePage title="保存当前规则" icon="save" width={440} library clickOnly>
      {#snippet trigger(props)}
        <button {...props} class="add" disabled={!canSave} title={invalid ? '请先修正规则' : current ? '已保存，可在预设库中查看' : '保存为新预设'}>
          <Icon name="plus" size={15}/>保存预设
        </button>
      {/snippet}
      {#snippet children(close)}{@render library(true, close)}{/snippet}
    </SidePage>
  {/if}
</div>

<style>
  .control, button { display: flex; align-items: center; gap: 9px; min-width: 0; font-size: 13px; }
  button { height: var(--control-h); padding-inline: 10px; white-space: nowrap; }
  .browse { flex: 1; color: var(--fg-2); }
  .browse :global(svg:first-child) { color: var(--accent-strong); }
  .browse:focus-visible :global(svg:last-child) { transform: translateX(-3px); color: var(--accent-strong); }
  strong { margin-right: auto; font-weight: 600; color: var(--fg); }
  .add { width: var(--value-w); justify-content: center; color: var(--accent-strong); gap: 5px; }
  .add:disabled { color: var(--fg-2); }
  @container (max-width: 364px) {
    button { font-size: 12px; padding-inline: 6px; gap: 5px; }
    .add { width: auto; }
    .browse :global(svg:first-child) { display: none; }
  }
</style>
