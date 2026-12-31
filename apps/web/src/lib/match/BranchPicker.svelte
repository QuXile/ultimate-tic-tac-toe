<script lang="ts">
  import { branchLength, isTrialName } from '@uttt/core';
  import { game } from '../game.svelte';
  import { Menu } from '../menu.svelte';
  import Icon from '../Icon.svelte';
  let { compact = false }: { compact?: boolean } = $props();
  const branches = $derived(game.archive.branches);
  const fork = $derived(game.forkDecision);
  const menu = new Menu({
    count: () => branches.length,
    index: () => branches.findIndex(branch => branch.name === game.branchName),
    pick: index => game.viewBranch(branches[index]!.name),
  });
</script>

<svelte:window onclick={menu.outside} onfocusin={menu.outside} onresize={menu.place} />
<div class={['branch', { compact }]} bind:this={menu.root}>
  <button class="trigger num" aria-haspopup="menu" aria-expanded={menu.open} title="查看分支 · {game.branchName}" aria-label="分支 {game.branchName}"
    bind:this={menu.trigger} onclick={() => void menu.toggle()} onkeydown={menu.onKeydown}>
    <Icon name="branch" size={15}/>
    <span class="truncate"><span class="prefix">分支</span>{game.branchName}</span>
    <Icon name="down" size={14}/>
  </button>
  {#if menu.open}
    <div class="menu scroll-y" role="menu" tabindex="-1" aria-label="分支列表" bind:this={menu.panel} onkeydown={menu.onKeydown}>
      <div class={['scroll-y', { manage: !game.room.guest && branches.length > 1 }]}>
        {#each branches as branch, index (branch.name)}
          {const current = $derived(branch.name === game.branchName)}
          {const trial = $derived(isTrialName(branch.name))}
          <div class={['row', { on: current }]} {...menu.row(index)}>
            <span class="check">{#if current}<Icon name="check" size={15}/>{/if}</span>
            <span class="name truncate" title={branch.name}>{branch.name}</span>
            <span class="muted num">{branchLength(game.archive, branch.name)} 步</span>
            {#if branch.name === game.liveArchive.branch}
              <span class={['live', { trial }]}>{trial ? '推演中' : '实战中'}</span>
            {:else if game.room.mayPropose && !game.liveTrial}
              {const action = $derived(game.branchAction('switch', branch.name))}
              {const label = $derived(trial ? '继续推演' : '切为实战')}
              <button class={['resume', { trial }]}
                aria-label="{label} · 分支 {branch.name}" disabled={typeof action === 'string'}
                title={typeof action === 'string' ? action : action.voters.length ? '申请切到这条分支的最后一步，需相关成员同意' : '切到这条分支的最后一步'}
                onclick={event => {
                  event.stopPropagation();
                  void menu.close();
                  game.makeLive(branch.name);
                }}>{label}</button>
            {:else if branch.name === game.liveArchive.trialOrigin?.branch}<span class="live">原实战</span>
            {:else if trial}<span class="trial">推演</span>{/if}
            {#if !game.room.guest && branch.parent !== null}
              {const deletion = $derived(game.branchAction('delete', branch.name))}
              <button class="del" disabled={typeof deletion === 'string'}
                title={typeof deletion === 'string' ? deletion : trial ? '退出推演' : '删除分支'}
                aria-label="删除分支 {branch.name}"
                onclick={event => {
                  event.stopPropagation();
                  void menu.close();
                  game.deleteBranch(branch.name);
                }}>
                <Icon name="delete" size={15}/>
              </button>
            {/if}
          </div>
        {/each}
      </div>
      {#if game.shared || branches.length > 1}
        <p class="hint"><Icon name="eye" size={14}/>{!game.room.mayPropose ? '观战中，可自由回看各分支'
          : game.liveTrial ? '推演中，仅可回看其他分支'
          : game.room.guest && !game.room.view?.options.allowBranches ? '房主已关闭申请，可自由回看'
          : '点名称回看，不改变实战'}</p>
      {/if}
      {#if game.room.mayPropose}
        <button class="new" disabled={typeof fork === 'string'}
          title={typeof fork === 'string' ? fork : game.shared ? '保留原分支，全房间从这一步改走新分支' : '从当前这一步开始新分支'}
          onclick={() => { game.newBranch(); void menu.close(); }}>
          <Icon name="plus" size={16}/>{game.room.opponent ? '申请从' : '在'}第 {game.track.cursor} 步新建分支
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .branch { position: relative; min-width: 0; }
  .prefix { margin-right: .25em; }
  button { display: flex; align-items: center; gap: 6px; border: 0; background: none; }
  .trigger { max-width: 100%; padding: 0 8px; height: 32px; color: var(--fg-2); background: var(--surface-2); }
  .trigger[aria-expanded=true], .trigger:hover:not(:disabled), .row.on {
    background: var(--accent-soft); color: var(--accent-strong);
  }
  .menu {
    display: flex; flex-direction: column; max-height: var(--room, 300px); scroll-margin-block: 10px;
    position: absolute; top: calc(100% + 5px); left: -48px; z-index: 4; width: min(272px, 100vw - 64px);
    border: 1px solid var(--line); background: var(--surface); box-shadow: var(--shadow-2); border-radius: var(--r-md);
  }
  .menu, .menu > div { scrollbar-gutter: auto; }
  .menu > div { min-height: 44px; max-height: min(212px, 28vh); padding: 4px; }
  .menu > :is(.hint, .new) { flex-shrink: 0; }
  .hint { margin: 0; padding: 5px 12px 9px; display: flex; align-items: center; gap: 6px; color: var(--fg-3); font-size: 12px; }
  .live, .resume { justify-content: center; display: flex; align-items: center; font-size: 12px; width: 60px; padding: 0; white-space: nowrap; flex: none; height: 28px; color: var(--accent-strong); }
  .live { font-weight: 600; }
  .resume { border: 1px solid var(--line); background: var(--surface); }
  .resume:hover:not(:disabled) { border-color: var(--accent); background: var(--accent-soft); }
  .row {
    --fields: 15px minmax(0, 1fr) max-content 60px;
    display: grid; grid-template-columns: var(--fields); align-items: center; gap: 6px;
    padding: 2px 6px; height: 36px; border-radius: calc(var(--r-md) - 5px); cursor: pointer;
  }
  .manage .row { grid-template-columns: var(--fields) 27px; }
  .row:focus-visible { outline-offset: -2px; }
  .row:hover:not(.on) { background: var(--surface-2); }
  .check { display: flex; width: 15px; }
  .trial { color: var(--status-spec); }
  .del { grid-column: 5; color: var(--fg-3); padding: 6px; }
  .del:hover:not(:disabled) { color: var(--danger); background: var(--danger-soft); }
  .new { border-radius: 0; outline-offset: -2px; padding: 10px 12px; border-top: 1px solid var(--line); color: var(--accent-strong); width: 100%; }
  .new:hover:not(:disabled) { background: var(--accent-soft); }
  @media (max-width: 380px) {
    .trigger { padding-inline: 5px; gap: 4px; }
    .trigger :global(svg:first-child) { display: none; }
  }
  @container log-head (max-width: 520px) {
    .compact .trigger { max-width: 72px; padding-inline: 6px; gap: 3px; }
    .compact .prefix { display: none; }
  }
  @container log-head (max-width: 420px) {
    .compact .trigger { max-width: 51px; }
    .compact .trigger :global(svg:first-child) { display: none; }
    .compact .menu { left: -30px; }
  }
  @container log-head (max-width: 365px) {
    .compact .menu { left: 0; }
  }
  @container log-head (max-width: 324px) {
    .compact .trigger { width: 30px; padding-inline: 4px; justify-content: center; }
    .compact .trigger :global(svg) { display: none; }
  }
</style>
