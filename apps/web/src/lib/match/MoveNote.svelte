<script lang="ts">
  import { tick } from 'svelte';
  import { MAX_NOTE_LENGTH, noteKeyAfter } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { saves } from '../saves/saves.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import SideDetail from '../SideDetail.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';

  const active = $derived(params.detail?.name === 'moveNote');
  const pinned = $derived(active && params.detail?.pinned);
  const readOnly = $derived(game.room.guest);
  let noteButton: HTMLButtonElement;
  let input = $state<HTMLTextAreaElement>();
  let target = $state.raw<{ step: number; key: string; opener: HTMLElement }>();
  let draft = $state('');
  const step = $derived(target?.step ?? game.track.cursor);
  const row = $derived(game.rows[step - 1]);
  const label = $derived(!row ? '请先选择一步棋' : readOnly ? '查看第 ' + step + ' 步的备注' :
    (row.note ? '修改' : '添加') + '第 ' + step + ' 步的备注');

  // 对局继续时锁定写备注的那一步。撤销、读档或切换分支后不能写给同号的另一手。
  function key(at: number) {
    const room = game.room.view;
    let path = '';
    for (let i = 0; i < at; i++) path = noteKeyAfter(path, game.rows[i]!.move);
    return JSON.stringify([room ? [room.code, room.round] : saves.activeId, game.branchName, path]);
  }

  function select(at: number, opener: HTMLElement) {
    target = { step: at, key: key(at), opener };
    draft = game.rows[at - 1]!.note;
  }

  export function open(at: number, opener: HTMLElement) {
    if (target && target.step !== at && !readOnly && draft !== row?.note) {
      params.warn('请先保存或取消第 ' + target.step + ' 步的备注。');
      return;
    }
    if (target?.step !== at) select(at, opener);
    params.showDetail('moveNote');
  }

  $effect.pre(() => {
    if (!active) {
      target = undefined;
      return;
    }
    if (!row || (readOnly && !row.note) || (target && key(step) !== target.key)) {
      params.forgetDetail('moveNote');
      return;
    }
    if (pinned && !target) select(step, noteButton);
  });

  $effect(() => {
    if (!pinned || !target || !input) return;
    const field = input;
    void tick().then(() => {
      if (field.isConnected) field.focus({ preventScroll: true });
    });
  });

  function close() {
    const opener = target?.opener;
    params.forgetDetail('moveNote');
    void tick().then(() => (opener?.isConnected ? opener : noteButton)?.focus({ preventScroll: true }));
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

<SideDetail name="moveNote" title={'第 ' + step + ' 步 · 备注'} icon="note" width={370}>
  {#snippet trigger(props)}
    <button class={['note', { noted: !!row?.note }]} bind:this={noteButton} title={label} aria-label={label}
      disabled={!row || (readOnly && !row.note)} {...props}
      onpointerenter={row?.note ? props.onpointerenter : undefined}>
      <Icon name="note" size={16}/>
    </button>
  {/snippet}
  {#if row}
    <div class="summary">
      <Mark player={row.player} hollow={row.hollow} inline/><strong>{row.text}</strong>
      {#if readOnly}<SettingAccess locked label="只读 · 房主可改"/>
      {:else if game.shared}<span>房间成员均可见</span>{/if}
    </div>
    {#if pinned && !readOnly}
      <form onsubmit={event => { event.preventDefault(); void save(); }}>
        <textarea bind:this={input} bind:value={draft} maxlength={MAX_NOTE_LENGTH} rows={5}
          aria-label={'第 ' + step + ' 步的备注'} placeholder="写备注" onkeydown={shortcut}></textarea>
        <div class="actions">
          <span class="num">{draft.length} / {MAX_NOTE_LENGTH}</span>
          <button type="button" onclick={close}>取消</button>
          <button type="submit" class="primary" title="Ctrl + Enter 保存" disabled={game.room.locked}>保存</button>
        </div>
      </form>
    {:else}
      <p>{row.note}</p>
      {#if !readOnly}<span class="hint">固定后可编辑</span>{/if}
    {/if}
  {/if}
</SideDetail>

<style>
  .note {
    display: flex; align-items: center; justify-content: center; flex: none;
    width: 30px; height: 32px; padding: 0; border: 0; background: transparent; color: var(--fg-2);
  }
  .note.noted, .note[aria-expanded=true] { color: var(--accent-strong); }
  .note:hover:not(:disabled), .note[aria-pressed=true] { color: var(--accent-strong); background: var(--accent-soft); }
  .summary, .actions { display: flex; align-items: center; gap: 7px; }
  form, p { animation: appear var(--dur) var(--ease); }
  .summary { margin-bottom: 12px; }
  .summary strong { margin-right: auto; }
  .summary span, .hint, .actions span { font-size: var(--fs-xs); color: var(--fg-2); }
  p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .hint { display: block; margin-top: 12px; }
  textarea {
    width: 100%; display: block; resize: vertical; font: inherit; padding: 8px; color: var(--fg);
    border: 1px solid var(--line-strong); background: var(--surface); border-radius: var(--r-sm);
  }
  .actions { margin-top: 10px; }
  .actions span { margin-right: auto; }
  .actions button { padding: 6px 12px; }
  @container (max-width: 375px) { .note { width: 27px; } }
</style>
