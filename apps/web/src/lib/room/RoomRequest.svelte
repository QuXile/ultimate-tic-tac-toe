<script lang="ts">
  import { branchLength, descendantsOf, isTrialName } from '@uttt/core';
  import type { Proposal } from '../../../lan/protocol';
  import { game } from '../game.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import { playerName } from '../settings/format';
  let { request, remaining }: { request: Proposal; remaining?: number } = $props();
  const compact = $derived(remaining === undefined);
  const room = game.room;
  const mine = $derived(request.from === room.id);
  const canAnswer = $derived(room.needsReply(request));
  const signed = $derived(request.approved.includes(room.id));
  const who = (id: number) => id === room.id ? '你' : room.member(id)?.name ?? '已离开';
  const action = $derived.by(() => {
    const archive = room.view!.game.archive;
    if (request.action === 'undo') {
      const n = branchLength(archive, request.branch) - request.to;
      return `分支 ${request.branch} 撤至${request.to ? `第 ${request.to} 步` : '开局'}，删除 ${n} 步`;
    }
    if (request.action === 'forkMove' || request.action === 'trialMove') {
      const action = request.action === 'trialMove' ? '共同推演' : '新建分支';
      return `申请从分支 ${request.branch} ${request.at ? `第 ${request.at} 步后` : '开局时'}${action}，落在第 ${request.board + 1} 宫第 ${request.cell + 1} 格`;
    }
    if (request.action === 'fork') return `从分支 ${request.branch} 第 ${request.at} 步${request.trial ? '进入共同推演' : '新建分支并切换'}`;
    if (request.action === 'switch') return `切换至${isTrialName(request.branch) ? '推演' : '分支'} ${request.branch} 的第 ${branchLength(archive, request.branch)} 步`;
    if (request.action === 'delete') {
      if (isTrialName(request.branch)) return `退出并删除推演 ${request.branch}`;
      const n = descendantsOf(archive, request.branch).length - 1;
      return `删除分支 ${request.branch}${n ? ` 及 ${n} 条子分支` : ''}，切回父分支`;
    }
    if (request.action === 'substitute') return '申请' + (request.fork ? '新建分支后' : '') +
      '替 AI 落在第 ' + (request.board + 1) + ' 宫第 ' + (request.cell + 1) + ' 格';
    if (request.action === 'swap') return '申请换边';
    if (request.member !== request.from) return `邀请 ${who(request.member)} 执`;
    if (archive.config.seats[request.player].kind === 'ai') return '申请接替 AI 执';
    return room.occupant(request.player) ? '申请接替棋手执' : '申请执';
  });
  const title = $derived(`${who(request.from)} ${action}${request.action === 'sit' ? playerName(request.player) : ''}`);
  function reply(accept: boolean) {
    void room.act({ action: 'reply', id: request.id, accept });
  }
</script>

{#snippet description()}
  {who(request.from)} {action}{#if request.action === 'sit'} <Mark inline player={request.player}/>{/if}
{/snippet}

<div class={['request', { compact }]}>
  <Icon name={request.action === 'undo' ? 'undo' : request.action === 'swap' ? 'swap' : request.action === 'sit' ? 'seats' : 'branch'} size={16}/>
  <div class="summary">
    {#if compact}
      <button class="detail" {title} onclick={() => room.show()}>
        <span class="truncate">{@render description()}</span>
        {#if signed}<span>已同意</span>{/if}
        {#if room.pending.length > 1}<b>+{room.pending.length - 1}</b>{/if}
      </button>
    {:else}
      <div class="headline"><strong>{@render description()}</strong><small class="num">{remaining} 秒</small></div>
      <div class="people">
        {#each request.voters as id}
          <span>{who(id)} · {request.approved.includes(id) ? '已同意' : '待确认'}</span>
        {/each}
      </div>
    {/if}
  </div>
  {#if mine || signed || canAnswer}
    <button class="answer" disabled={room.locked || remaining === 0} onclick={() => reply(false)}>{mine ? '撤回请求' : signed ? '撤回同意' : '拒绝'}</button>
    {#if canAnswer}
      <button class="answer accent" disabled={room.locked || remaining === 0} onclick={() => reply(true)}>同意</button>
    {/if}
  {/if}
</div>

<style>
  .request {
    animation: appear var(--dur) var(--ease);
    display: flex; align-items: center; gap: 7px; padding: 9px 10px;
    color: var(--accent-strong); background: var(--accent-soft); border-radius: var(--r-md);
    font-size: var(--fs-sm); line-height: 1.4; min-width: 0;
  }
  .request :global(svg) { flex-shrink: 0; }
  .summary { min-width: 0; flex: 1; overflow-wrap: anywhere; }
  .headline { display: flex; align-items: baseline; gap: 8px; }
  small { font-size: var(--fs-xs); color: var(--fg-2); white-space: nowrap; }
  .people { display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: var(--fs-xs); color: var(--fg-2); }
  .compact { padding: 5px 6px 5px 10px; }
  .detail { max-width: 100%; color: inherit; background: none; border: 0; display: flex; align-items: center; gap: 6px; padding: 0; }
  .detail .truncate { white-space: normal; text-align: left; overflow-wrap: anywhere; display: -webkit-box; line-clamp: 2; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .detail span:last-child:not(:first-child) { white-space: nowrap; }
  .answer { font-size: var(--fs-sm); padding: 4px 10px; min-height: 30px; white-space: nowrap; }
  .answer:not(.accent) { border-color: var(--line); }
  @media (max-width: 690px) {
    .request { gap: 5px; padding: 5px 6px; font-size: var(--fs-xs); }
    .request > :global(svg) { display: none; }
    .answer { font-size: var(--fs-xs); padding: 4px 7px; }
    .detail { font-size: var(--fs-xs); text-align: left; }
    .request:not(.compact) { flex-wrap: wrap; justify-content: flex-end; }
    .request:not(.compact) .summary { flex-basis: 100%; }
  }
</style>
