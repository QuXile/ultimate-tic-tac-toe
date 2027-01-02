<script lang="ts">
  import { expandText } from './motion';
  import { searchError, sentence } from './uiText';
  import PanelState from './PanelState.svelte';
  import { topPanel } from './dialog';
  import { game } from './game.svelte';
  import { ratings } from './ai/ratings.svelte';
  import { prefs } from './prefs.svelte';
  import { params } from './params.svelte';
  import { saves } from './saves/saves.svelte';
  import { playerName } from './settings/format';
  import type { Problem } from './messages';
  import Icon from './Icon.svelte';
  import Mark from './Mark.svelte';

  const room = game.room;
  let disconnected = $state(false);
  $effect(() => {
    if (!room.offline) {
      disconnected = false;
      return;
    }
    const timer = setTimeout(() => disconnected = true, 8000);
    return () => clearTimeout(timer);
  });

  // 只检查生效的配置。浏览算法、编辑尚未应用的规则不产生全局警告。
  $effect.pre(() => {
    const live: Problem[] = [];
    if (!room.guest && saves.writeError) live.push({ source: 'save', kind: 'error',
      text: '进度未保存', detail: sentence(saves.writeError) });
    if (game.live.error) live.push({ source: 'interrupted', kind: 'error',
      text: '对局中断', detail: searchError(game.live.error) });
    for (const { player, issue } of game.aiIssues)
      live.push({ source: player, kind: 'warning', text: playerName(player) + ' AI 不可用', detail: sentence(issue) });
    if (room.ratesAllowed && ratings.issue) live.push({ source: 'rating', kind: 'warning',
      text: '评估不可用', detail: sentence(ratings.issue) });
    if (disconnected && room.offline) live.push({ source: 'offline', kind: 'warning', text: '房间已断线', detail: '正在重连。' });
    if (prefs.saveFailed) live.push({ source: 'prefs', kind: 'warning', text: '设置未保存', detail: '刷新后将恢复原值。' });
    params.syncProblems(live);
  });

  const urgent = $derived(params.urgent);
  const banner = $derived(urgent ? null : params.banner);
  const reading = $derived(params.reading);
  const message = $derived(urgent?.source === 'save' && saves.metas.length ? '进度未保存，关闭前请导出' : urgent?.text || banner?.text);
  const kind = $derived(urgent?.kind ?? banner?.kind);
  const highest = $derived(params.alerts[0]);
  const count = $derived(params.alerts.length);
  const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  let opener: HTMLButtonElement;
  let hovering = $state(false);
  let holding = $state(false);
  $effect(() => params.holdBanner(hovering || holding));

  function dismiss(event: MouseEvent) {
    holding = false;
    if (event.detail === 0) opener.focus({ preventScroll: true });
    if (urgent) params.acknowledge(urgent);
    else params.dismiss();
  }

  function toggle() {
    if (params.messagesOpen) return close();
    params.reading = banner?.player !== undefined ? banner : null;
    params.messagesOpen = true;
  }

  function close() {
    params.messagesOpen = false;
    params.reading = null;
  }

  function clearRecent() {
    params.recent = [];
    if (banner && banner.player === undefined) params.dismiss();
  }
</script>

<div class="messages">
  <div class={['summary', kind]} role="group" aria-label="对局消息"
    onpointerenter={event => hovering = event.pointerType === 'mouse'}
    onpointerleave={() => hovering = false}>
    <button class="inbox" bind:this={opener} data-panel-anchor disabled={room.connecting}
      title={message || highest?.text || '消息记录'} aria-label="消息记录" aria-describedby={count ? 'message-count' : undefined}
      aria-haspopup="dialog" aria-controls="message-panel" aria-expanded={params.messagesOpen} onclick={toggle}>
      <span class={['bell', highest?.kind]}>
        {#key urgent ?? banner}
          <span class={{ ring: !!banner, repeat: !!urgent, fast: urgent?.kind === 'error' }}><Icon name="bell" size={18}/></span>
        {/key}
        {#if count}
          <b class="num" aria-hidden="true">{count > 99 ? '99+' : count}</b>
          <span class="sr-only" id="message-count">待处理 {count} 项</span>
        {/if}
      </span>
      {#if message}
        <span class="snippet" transition:expandText>
          <span class="truncate">
            {#if banner?.step && banner.player !== undefined}
              <Mark inline player={banner.player}/> 第 {banner.step} 步 ·
            {/if}
            {message}
            {#if banner && !banner.step && banner.player !== undefined}<Mark inline player={banner.player}/>{/if}
          </span>
        </span>
      {/if}
    </button>
    {#if message}
      <button class="dismiss" aria-label={urgent ? '知晓这条提醒' : '关闭这条提示'}
        onfocus={event => holding = event.currentTarget.matches(':focus-visible')} onblur={() => holding = false} onclick={dismiss}><Icon name="close" size={15}/></button>
    {/if}
  </div>
  <span class="sr-only" role="alert">{urgent?.kind === 'error' ? message : ''}</span>
  <span class="sr-only" role="status">{urgent?.kind === 'warning' ? urgent.text : banner ?
    (banner.step ? '第 ' + banner.step + ' 步 · ' : '') + banner.text +
    (banner.player !== undefined && !banner.step ? playerName(banner.player) : '') : ''}</span>
</div>

{#if params.messagesOpen}
  <dialog id="message-panel" popover="manual" {@attach topPanel('start', close)} aria-labelledby="message-title">
    <header class="panel-head">
      <h2 id="message-title"><Icon name="bell" size={17}/>消息记录</h2>
      <button class="minor panel-close" aria-label="关闭消息记录" onclick={close}><Icon name="close" size={18}/></button>
    </header>
    <div class="body scroll-y">
      {#if count}<div class="log-head"><strong>待处理</strong><span class="num">{count}</span></div>{/if}
      {#each params.alerts as item (item)}
        {const source = $derived(item.source)}
        <section class={item.kind}>
          <div class="heading">
            <Icon name="caution" size={16}/>
            <span class="sr-only">{item.kind === 'error' ? '严重警告' : '警告'}</span>
            <strong>{item.text}</strong>
            {#if item.count}<span class="count num">× {item.count}</span>{/if}
            {#if !item.acknowledged}
              <button class="minor" aria-label={'知道了 · ' + item.text} onclick={() => params.acknowledge(item)}>知道了</button>
            {/if}
          </div>
          {#if item.detail}<p>{item.detail}{source === 'save' && saves.metas.length ? '关闭前请导出存档。' : ''}</p>{/if}
          {#if source === 'save' && !room.guest}
            <button disabled={saves.retrying} onclick={() => void saves.retry()}><Icon name="reset" size={15}/>{saves.retryLabel}</button>
            {#if saves.metas.length}
              <button onclick={() => saves.exportUnsaved()}><Icon name="download" size={15}/>导出存档</button>
            {/if}
            <button onclick={() => { close(); params.openPanel('saves'); }}>查看存档</button>
          {:else if typeof source === 'number'}
            <button onclick={() => { close(); params.editAi(source); }}><Icon name="adjust" size={15}/>
              {game.seatAccess.editable ? '调整' : '查看'}{playerName(source)} AI
            </button>
          {:else if source === 'interrupted' && game.canControl}
            <button onclick={() => { close(); game.primary(); }}><Icon name="play" size={15}/>继续重试</button>
          {:else if source === 'rating'}
            <button onclick={() => { close(); params.editAi('rating', 'method'); }}><Icon name="adjust" size={15}/>调整评估</button>
          {:else if source === 'offline'}
            <button onclick={() => { close(); room.show('members'); }}>查看房间</button>
          {/if}
        </section>
      {/each}
      {#if reading && reading.player !== undefined}
        <section class="notice">
          {#if reading.step}
            <strong><Mark inline player={reading.player}/> 第 {reading.step} 步的备注</strong>
            <p>{reading.text}</p>
          {:else}
            {reading.text}<Mark inline player={reading.player}/>
          {/if}
        </section>
      {/if}
      {#if params.recent.length}
        <div class="log-head">
          <strong>最近消息</strong>
          <button class="minor" onclick={clearRecent}>清空记录</button>
        </div>
        <ol>
          {#each params.recent as item (item)}
            <li>
              <span class="num muted">{clock.format(item.time)}</span>
              <div>
                <p class={item.resolved ? 'muted' : item.kind}>{item.resolved ? '已解除 · ' : ''}{item.text}{(item.count ?? 1) > 1 ? ' × ' + item.count : ''}</p>
                {#if item.detail && !item.resolved}<p class="muted">{item.detail}</p>{/if}
              </div>
            </li>
          {/each}
        </ol>
      {:else if !reading && !count}
        <PanelState icon="bell" title="暂无消息" compact/>
      {/if}
    </div>
  </dialog>
{/if}

<style>
  .messages, .summary, .snippet, button, .log-head { display: flex; align-items: center; }
  .messages { container: messages / inline-size; min-width: 32px; flex: 1; }
  .summary {
    min-width: 0; max-width: min(100%, 560px); border-radius: var(--r-md); color: var(--fg-2);
    --hover: color-mix(in srgb, currentColor 8%, var(--tint, var(--surface)));
    transition: background-color var(--dur), color var(--dur), scale var(--quick) var(--settle);
  }
  .notice { --tint: var(--accent-soft); }
  .summary.notice { color: var(--accent-strong); }
  .warning { color: var(--warn); --tint: var(--warn-soft); }
  .error { color: var(--danger); --tint: var(--danger-soft); }
  .summary, section { background: var(--tint, transparent); }
  @media (hover: hover) {
    .summary:has(button:enabled:hover) { background: var(--hover); }
  }
  .summary:has([aria-expanded=true]) { background: var(--hover); }
  .summary:has(.snippet) .bell { color: inherit; }
  .summary:has(button:enabled:active) { scale: .98; }
  .summary button, .summary button:hover:enabled, .summary button:active:enabled {
    border: 0; background: transparent; padding: 0; scale: none;
    height: var(--control-h); min-width: 0; color: inherit; font-size: var(--fs-sm);
  }
  .bell { flex: none; position: relative; display: grid; place-items: center; width: 34px; }
  .bell > span:first-child { display: flex; }
  .bell.warning { --badge: var(--warn); }
  .bell.error { --badge: var(--danger); }
  .bell b {
    position: absolute; top: -8px; left: 19px; min-width: 15px; padding: 0 3px; font-size: 10px;
    line-height: 15px; border-radius: 9px; color: var(--surface); background: var(--badge);
  }
  .snippet { min-width: 0; text-align: left; padding-left: 2px; }
  .truncate { display: block; }
  .inbox .ring, .inbox .repeat { transform-origin: 50% 12%; animation: ring var(--emphasis) var(--settle); }
  .inbox .repeat { animation: remind 5s ease-in-out infinite; }
  .inbox .fast { animation-duration: 2.5s; }
  @keyframes remind { 0%, 12%, 100% { rotate: 0deg; } 3% { rotate: 12deg; } 6% { rotate: -9deg; } 9% { rotate: 4deg; } }
  @keyframes ring { 20% { rotate: 14deg; } 45% { rotate: -10deg; } 70% { rotate: 5deg; } }
  .summary .dismiss { flex: none; width: 32px; justify-content: center; }
  .dismiss :global(svg) { opacity: .8; transition: scale var(--dur) var(--settle), opacity var(--dur); }
  .dismiss:is(:hover, :focus-visible) :global(svg) { scale: 1.15; opacity: 1; }
  .count { font-size: var(--fs-xs); font-weight: 600; white-space: nowrap; }
  dialog { width: 430px; padding: 0; overflow: hidden; }
  dialog:is([open], :popover-open) { display: flex; flex-direction: column; }
  header { justify-content: space-between; }
  .log-head { gap: var(--sp-2); }
  .log-head .num {
    padding: 1px 6px; border-radius: 12px; color: var(--fg-2);
    background: var(--surface-3); font-size: var(--fs-xs); font-weight: 600;
  }
  .body { padding: 12px 8px 12px 16px; max-height: 60dvh; overflow-wrap: anywhere; }
  section { border-radius: var(--r-md); padding: 12px; }
  section + section, section + .log-head { margin-top: 14px; }
  section:not(.notice) { display: flex; flex-wrap: wrap; column-gap: 6px; }
  .heading, section > p { width: 100%; }
  section > button {
    justify-content: center; gap: var(--sp-1); margin-top: 10px; padding: 4px 10px;
    min-height: var(--control-sm); color: var(--fg); font-size: var(--fs-sm);
  }
  section > button :global(svg) { color: var(--accent-strong); }
  @media (max-width: 380px) {
    section > button { padding-inline: 8px; font-size: var(--fs-xs); }
    section > button :global(svg) { display: none; }
  }
  .log-head + section { margin-top: 6px; }
  .heading { display: flex; align-items: center; gap: 7px; min-height: 22px; }
  .heading :global(svg) { flex: none; }
  .log-head button, .heading button { flex: none; font-size: var(--fs-xs); padding: 3px 6px; margin-left: auto; }
  .heading + p { font-size: var(--fs-sm); margin-top: 4px; }
  ol { padding: 0; margin: 0; }
  li { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: baseline; gap: 12px; padding: 10px 0; }
  li + li { border-top: 1px solid var(--line); }
  li span, li .muted { font-size: var(--fs-xs); }
  p { margin: 0; white-space: pre-wrap; }
  p + p, strong + p { margin-top: 4px; }
  @container messages (width < 240px) {
    .summary button { font-size: var(--fs-xs); }
    .summary .dismiss { width: 30px; }
  }
  @container messages (width < 114px) {
    .snippet, .summary .dismiss { display: none; }
  }
</style>
