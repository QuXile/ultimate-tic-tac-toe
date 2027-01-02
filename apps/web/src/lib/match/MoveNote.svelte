<script lang="ts">
  import { tick } from 'svelte';
  import { MAX_NOTE_LENGTH } from '@uttt/core';
  import { ctxOf } from '../decide/snap';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { saves } from '../saves/saves.svelte';
  import Mark from '../Mark.svelte';
  import SideDetail from '../SideDetail.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';

  const active = $derived(params.detail?.name === 'moveNote');
  const readOnly = $derived(game.room.guest);
  let input = $state<HTMLTextAreaElement>();
  let target = $state.raw<{ step: number; key: string; opener: HTMLElement }>();
  let draft = $state('');
  let conflict = $state(false);
  const step = $derived(target?.step ?? 0);
  const row = $derived(game.rows[step - 1]);

  // 对局继续时锁定写备注的那一步。撤销、读档或切换分支后不能写给同号的另一手。
  function key(at: number) {
    const room = game.room.view;
    const path = ctxOf(game.projection).prefixes[at];
    return JSON.stringify([room ? [room.code, room.round] : saves.activeId, game.branchName, path]);
  }

  export function open(at: number, opener: HTMLElement) {
    if (target && target.step !== at && !readOnly && draft !== row?.note) {
      conflict = true;
      input?.focus({ preventScroll: true });
      return;
    }
    conflict = false;
    if (target?.step !== at) {
      target = { step: at, key: key(at), opener };
      draft = game.rows[at - 1]!.note;
    }
    params.showDetail('moveNote');
  }

  $effect.pre(() => {
    if (!active) {
      target = undefined;
      return;
    }
    if (!target || !row || (readOnly && !row.note) || key(step) !== target.key) {
      params.forgetDetail('moveNote');
    }
  });

  $effect(() => {
    if (!active || !target || !input) return;
    const field = input;
    void tick().then(() => {
      if (field.isConnected) field.focus({ preventScroll: true });
    });
  });

  function close() {
    const opener = target?.opener;
    params.forgetDetail('moveNote');
    void tick().then(() => opener?.focus({ preventScroll: true }));
  }

  async function save() {
    const original = target;
    if (readOnly || game.room.locked || !original || !row || key(step) !== original.key) return;
    if (await game.setNote(step, draft) && target === original) close();
  }

  function shortcut(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  }
</script>

{#if target && row}
  <SideDetail name="moveNote" title={'第 ' + step + ' 步 · 备注'} icon="note" width={370} clickOnly anchor={target.opener}>
    <div class="summary">
      <Mark player={row.player} hollow={row.hollow} inline/><strong>{row.text}</strong>
      {#if readOnly}<SettingAccess locked label="只读 · 房主可改"/>
      {:else if game.shared}<span>房间成员均可见</span>{/if}
    </div>
    {#if !readOnly}
      <form onsubmit={event => { event.preventDefault(); void save(); }}>
        <textarea bind:this={input} bind:value={draft} maxlength={MAX_NOTE_LENGTH} rows={5}
          aria-label={'第 ' + step + ' 步的备注'} onkeydown={shortcut} oninput={() => conflict = false}></textarea>
        {#if conflict}<p class="tone-warning" role="alert">请先保存或取消第 {step} 步的备注。</p>{/if}
        <div class="actions">
          <span class="num">{draft.length} / {MAX_NOTE_LENGTH}</span>
          <button type="button" onclick={close}>取消</button>
          <button type="submit" class="accent" title="Ctrl + Enter 保存" disabled={game.room.locked}>保存</button>
        </div>
      </form>
    {:else}
      <p>{row.note}</p>
    {/if}
  </SideDetail>
{/if}

<style>
  .summary, .actions { display: flex; align-items: center; gap: 7px; }
  form, p { animation: appear var(--dur) var(--ease); }
  .summary { margin-bottom: 12px; }
  .summary strong { margin-right: auto; }
  .summary span, .actions span { font-size: var(--fs-xs); color: var(--fg-2); }
  p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  textarea {
    width: 100%; display: block; resize: vertical; font: inherit; padding: 8px; color: var(--fg);
    border: 1px solid var(--line-strong); background: var(--surface); border-radius: var(--r-sm);
  }
  .actions, form p { margin-top: 10px; }
  .actions span { margin-right: auto; }
  .actions button { padding: 6px 12px; }
</style>
