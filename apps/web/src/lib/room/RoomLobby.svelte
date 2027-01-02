<script lang="ts">
  import type { Player } from '@uttt/core';
  import { MAX_NAME, PLAYERS, type Member, type Proposal, type RoomView } from '../../../lan/protocol';
  import { game } from '../game.svelte';
  import { modal } from '../dialog';
  import Mark from '../Mark.svelte';
  import Icon from '../Icon.svelte';
  import PanelState from '../PanelState.svelte';
  import SwapSeats from '../match/SwapSeats.svelte';
  import SeatBadge from '../match/SeatBadge.svelte';
  import SeatButton from '../match/SeatButton.svelte';
  import SeatMove from '../match/SeatMove.svelte';
  import RoomRequest from './RoomRequest.svelte';

  let { view }: { view: RoomView } = $props();
  const room = game.room;
  const form = $derived(room.form);
  let removeId = $state<number | null>(null);
  let closeGate = $state(false);
  const target = $derived(removeId && room.member(removeId));
  const self = $derived(room.member(room.id)!);
  const query = $derived(form.filter.trim().toLowerCase());
  const watchers = $derived(room.watchers.filter(m => !query || m.name.toLowerCase().includes(query)));
  const options = $derived(PLAYERS.filter(p => (room.host || p === room.mine) && !(room.trial && view.game.archive.config.seats[p].kind === 'ai')));
  const priority = (r: Proposal) => room.needsReply(r) ? 0 : r.from === room.id || r.approved.includes(room.id) ? 1 : 2;
  const requests = $derived([...view.requests].sort((a, b) => priority(a) - priority(b)));
  let now = $state(Date.now());
  $effect(() => {
    if (!requests.length) return;
    now = Date.now();
    const timer = setInterval(() => now = Date.now(), 1000);
    return () => clearInterval(timer);
  });
  const mark = (p: Player) => p === 0 ? 'X' : 'O';
  const cancelRemove = () => removeId = null;

  async function apply() {
    if (target && await room.act({ action: 'kick', member: target.id, close: closeGate })) removeId = null;
  }

  async function rename(event: SubmitEvent) {
    event.preventDefault();
    const name = form.rename;
    if (name && await room.act({ action: 'rename', name }) && name === form.rename) form.rename = null;
  }
</script>

{#snippet identity(person: Member)}
  <span class="nickname truncate" title={person.name}>{person.name}</span>
  <SeatBadge holder={person}/>
{/snippet}

{#snippet remove(person: Member)}
  <button class="icon remove" disabled={room.locked} title="移出房间" aria-label="移出房间 · {person.name}"
    onclick={() => { removeId = person.id; closeGate = false; }}><Icon name="remove"/></button>
{/snippet}

{#if target}
  <dialog class="confirm" {@attach modal(cancelRemove)} oncancel={cancelRemove} aria-labelledby="kick-title">
    <h3 id="kick-title">移出「{target.name}」？</h3>
    {#if view.places.includes(target.id)}
      <p>座位将腾空，对局暂停，棋谱保留。</p>
    {/if}
    <p>房间开放时，对方仍可重新加入。</p>
    {#if view.open}
      <label><input type="checkbox" bind:checked={closeGate}/>同时暂停新成员加入</label>
    {/if}
    <div class="actions">
      <button onclick={cancelRemove}>取消</button>
      <button class="danger" disabled={room.locked} onclick={apply}>确认移出</button>
    </div>
  </dialog>
{/if}
  <section class="profile">
    {#if form.rename !== null}
      <form onsubmit={rename}>
        <input aria-label="新昵称" type="text" maxlength={MAX_NAME} bind:value={form.rename} placeholder="输入昵称" required/>
        <button type="button" class="link" onclick={() => { form.rename = null; room.notice = ''; }}>取消</button>
        <button class="accent" disabled={!form.rename.trim() || room.locked}>保存昵称</button>
      </form>
    {:else}
      <Icon name="person" size={16}/>
      <strong class="truncate">{self.name}</strong>
      <button class="icon" title="修改昵称" aria-label="修改昵称" onclick={() => form.rename = self.name}><Icon name="edit" size={15}/></button>
      <span class="here">{room.host ? '房主 · ' : ''}{#if room.mine === null}正在观战{:else}执 <Mark inline player={room.mine}/>{/if}</span>
    {/if}
  </section>
  {#if requests.length}
    <section class="requests">
      <h3>房间请求</h3>
      <div class="list scroll-y">
        {#each requests as request (request.id)}
          <RoomRequest {request} remaining={Math.max(0, Math.ceil((request.expires - now) / 1000))}/>
        {/each}
      </div>
    </section>
  {/if}
  <section>
    <div class="heading">
      <h3>对局席</h3>
      <SwapSeats/>
    </div>
    <div class="places">
      {#each PLAYERS as p}
        {const seat = $derived(view.game.archive.config.seats[p])}
        {const holder = $derived(room.occupant(p))}
        <div class={['place', { mine: room.mine === p }]} style:--ink="var(--ink-{p})">
          <SeatButton player={p} {seat} lobby/>
          {#if holder || seat.kind === 'ai'}
            <div class="actions">
              <SeatMove player={p}/>
              {#if holder && holder.id !== room.id && room.host}{@render remove(holder)}{/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
    {#if room.trial}
      <p>退出推演后可换边或调整 AI。</p>
    {:else if game.reviewing}
      <p>打开座位设置将回到实战。</p>
    {:else if room.needsApproval}
      <p>入座需房主同意，接替棋手还需本人同意。</p>
    {/if}
  </section>
  {#if room.watchers.length || form.filter}
    <section>
      <div class="heading">
        <h3><Icon name="eye"/>观战席 <b class="num">{room.watchers.length}</b></h3>
        {#if room.watchers.length > 6 || form.filter}
          <input class="filter" type="text" aria-label="搜索观战成员" placeholder="搜索昵称" bind:value={form.filter}/>
        {/if}
      </div>
      {#if watchers.length}
        <div class="audience scroll-y">
          {#each watchers as person (person.id)}
            <div class="person">
              <div class="identity">{@render identity(person)}</div>
              {#if person.id !== room.id}
                <div class="actions">
                  {#if !person.away}
                    {#each options as p}
                      <button class="link" disabled={room.locked || room.inviting || room.occupant(p)?.away}
                        title={view.game.archive.config.seats[p].kind === 'ai' ? '对方同意后接替 AI' :
                          room.occupant(p) && room.mine !== p ? '受邀者和在座棋手都需同意' :
                          !room.host && room.needsApproval ? '受邀者和房主都需同意' : '对方同意后入座'}
                        aria-label="邀请 {person.name} 执 {mark(p)}" onclick={() => room.sit(p, person.id)}>
                        {room.host ? '邀请' : '让座'}<span class="mini"><Mark player={p}/></span>
                      </button>
                    {/each}
                  {/if}
                  {#if room.host}{@render remove(person)}{/if}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      {:else}
        <PanelState icon="search" title="没有匹配的成员" compact/>
      {/if}
    </section>
  {/if}

<style>
  .profile, form, h3, .heading, .identity, .person, .actions, button, label {
    display: flex; align-items: center; gap: 7px; min-width: 0;
  }
  section + section { margin-top: 12px; }
  .profile { border-bottom: 1px solid var(--line); padding: 10px 0; color: var(--fg-2); }
  .profile strong, .nickname { color: var(--fg); font-weight: 600; }
  form { width: 100%; }
  form input { flex: 1; min-width: 0; }
  .here { margin-left: auto; font-size: var(--fs-sm); white-space: nowrap; color: var(--accent-strong); }
  .heading { justify-content: space-between; min-height: 34px; margin-bottom: 6px; }
  h3 { font-size: var(--fs-md); margin: 0; flex-wrap: wrap; }
  p { color: var(--fg-2); font-size: var(--fs-xs); line-height: 1.6; margin: 7px 0 0; }
  .places {
    display: grid; grid-template-columns: minmax(0, 1fr) auto;
    border: 1px solid var(--line); border-radius: var(--r-md); overflow: clip;
  }
  .place {
    display: grid; align-items: center; gap: 10px; grid-template-columns: subgrid; grid-column: 1 / -1; padding: 9px 10px;
    transition: background-color var(--reveal);
  }
  .profile form, .confirm, .actions { animation: appear var(--dur) var(--ease); }
  .place + .place, .person + .person { border-top: 1px solid var(--line); }
  .mine { background: color-mix(in srgb, var(--ink) 5%, var(--surface)); }
  .identity { gap: 5px; }
  .actions { justify-content: end; gap: 4px; }
  button { font-size: var(--fs-sm); padding: 6px 11px; min-height: 32px; justify-content: center; white-space: nowrap; flex-shrink: 0; }
  .icon, .link { border: 0; background: transparent; padding: 5px 7px; color: var(--accent-strong); gap: 4px; }
  .icon { width: 32px; color: var(--fg-2); }
  .link:hover:not(:disabled), .icon:hover:not(:disabled) { background: var(--accent-soft); }
  .remove:hover:not(:disabled) { color: var(--danger); background: var(--danger-soft); }
  .filter { width: min(45%,160px); font-size: var(--fs-sm); padding: 6px 8px; }
  .person { min-height: 44px; justify-content: space-between; padding: 5px 0; }
  .audience { max-height: 26dvh; }
  .mini { width: 14px; height: 14px; }
  .list { margin-top: 9px; display: grid; gap: 6px; max-height: 24dvh; }
  .list, .audience { scrollbar-gutter: auto; overscroll-behavior: auto; }
  .confirm { width: 445px; }
  .confirm h3 { font-size: 17px; overflow-wrap: anywhere; }
  .confirm p, label { margin-top: 12px; font-size: var(--fs-md); }
  .confirm .actions { margin-top: 18px; gap: 8px; }
  @media (max-height: 480px) {
    .list, .audience { max-height: 64dvh; }
  }
  @media (max-width: 500px) {
    .person { flex-wrap: wrap; gap: 0; }
    .person .actions { margin-left: auto; }
    .place { gap: 6px; padding: 7px; }
    .identity { flex-wrap: wrap; }
    .nickname { max-width: 100%; }
    .actions { gap: 1px; }
    .actions button { padding: 5px 7px; }
  }
  @media (max-width: 390px) {
    .place:has(.remove):has(.actions :global(button + button)) .actions { grid-column: 1 / -1; }
    .profile, form { gap: 3px; }
    .here { font-size: var(--fs-xs); }
  }
</style>
