<script lang="ts">
  import { MATCH_SETTINGS, ROOM_SETTINGS, VIEW_SETTINGS, checkSettings, withDefaults, type SettingDef, type Settings } from '@uttt/core';
  import { game } from './game.svelte';
  import { prefs } from './prefs.svelte';
  import SettingsForm from './SettingsForm.svelte';
  import SettingAccess from './SettingAccess.svelte';
  import Icon from './Icon.svelte';

  let { defs, title, note, compact = false }: {
    defs: readonly SettingDef[]; title: string; note?: string; compact?: boolean;
  } = $props();
  const shared = $derived(defs === MATCH_SETTINGS || defs === ROOM_SETTINGS);
  const icon = $derived(defs === MATCH_SETTINGS ? 'board' : defs === ROOM_SETTINGS ? 'seats'
    : defs === VIEW_SETTINGS ? 'history' : 'clock');
  const roomHeadings = { allowChat: '房间交流', allowHints: '对局辅助', approveSeats: '座位与操作' };
  const reading = $derived(shared && game.room.guest);
  const disabled = $derived(shared && game.room.locked);
  const source = $derived<Settings>(shared && game.room.view ? game.room.view.options : prefs.appSettings);
  let draft = $derived(source);
  const checked = $derived(checkSettings(defs, draft));
  const atDefaults = $derived(defs.every(def => draft[def.key] === def.default));

  async function apply(changes: Settings) {
    if (!await game.applyOptions(changes)) draft = source;
  }
</script>

<section class="block">
  <header class="section-head">
    {#if compact}<span class="tone-note">仅在本机生效</span>
    {:else}<h3 class="block-title"><Icon name={icon} size={18}/>{title}</h3>{/if}
    {#if game.shared && !compact}
      <SettingAccess locked={reading} label={reading ? '只读 · 房主设置' : shared ? '全房间生效' : '本机可改'}/>
    {/if}
    {#if !reading}
      <button class="minor" type="button" disabled={atDefaults || disabled} title="恢复「{title}」的默认设置" onclick={() => apply(withDefaults(defs, {}))}>
        <Icon name="reset" size={14}/>恢复默认
      </button>
    {/if}
  </header>
  {#if note}<p class="panel-note">{note}</p>{/if}
  <div class="field-list">
    <SettingsForm {defs} {disabled} {reading} {compact} values={draft} errors={checked.errors}
      headings={defs === ROOM_SETTINGS ? roomHeadings : undefined}
      onchange={(key, value) => draft = { ...draft, [key]: value }}
      oncommit={(key, value) => {
        if (!checked.errors[key] && value !== source[key]) void apply({ [key]: value });
      }}/>
  </div>
</section>
