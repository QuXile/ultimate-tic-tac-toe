<script lang="ts">
  import { untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { prefersReducedMotion } from 'svelte/motion';
  import { prefs } from './lib/prefs.svelte';
  import Icon from './lib/Icon.svelte';
  import Mark from './lib/Mark.svelte';
  import Banner from './lib/Banner.svelte';
  import BoardStage from './lib/board/BoardStage.svelte';
  import ConfirmDialog from './lib/ConfirmDialog.svelte';
  import Controls from './lib/Controls.svelte';
  import ErrorBoundary from './lib/ErrorBoundary.svelte';
  import PanelError from './lib/PanelError.svelte';
  import HistoryPanel from './lib/match/HistoryPanel.svelte';
  import InfoPanel from './lib/match/InfoPanel.svelte';
  import RoomRequest from './lib/room/RoomRequest.svelte';
  import { ratings } from './lib/ai/ratings.svelte';
  import { game } from './lib/game.svelte';
  import { params } from './lib/params.svelte';
  import { saves } from './lib/saves/saves.svelte';
  import { canShare, desktop } from './lib/room/room.svelte';
  import { canSpeak } from './lib/room/talk.svelte';

  ratings.connect();
  const compact = new MediaQuery('(max-width: 740px), (max-aspect-ratio: 1/1), (max-height: 560px)');
  const narrow = new MediaQuery('(max-width: 450px)');
  const room = game.room;
  const hosting = $derived(desktop && room.addresses.length > 0);
  const place = $derived(hosting ? '局域网已开启' : '私人对战');
  const enterLabel = canShare ? '联机对战' : '联机说明';
  const role = $derived(room.host ? '房主' : room.spectator ? '观战中' : '棋手');
  const connection = $derived(room.offline ? '正在重连' : room.connecting ? '正在连接'
    : room.hostAway ? '等待房主重连' : room.seatAway ? '等待棋手重连' : room.waiting ? '等待入座' : role);
  const proposal = $derived(room.request);
  let foldedRequest = $state<number>();
  const panelOpen = $derived(params.panel !== 'none' && params.panel !== 'analysis');
  const analyzing = $derived(params.analyzing);
  const started = $derived(!game.notStarted);
  let guide = $state(game.notStarted);
  $effect.pre(() => { if (started) guide = false; });
  const talk = room.talk;
  const chatOpen = $derived(!!room.view && talk.open && !panelOpen && !analyzing);
  const micLabel = $derived(talk.micFull ? '麦位已满' : talk.voice?.mic === 'on' ? '关闭麦克风' : talk.voice?.mic === 'asking' ? '取消开麦' : '打开麦克风');
  let chatButton = $state<HTMLButtonElement>();
  let analysisPage = $state<HTMLDivElement>();
  let app = $state<HTMLDivElement>();

  // 竖排时从棋盘切到分析，保留棋盘；已滚到棋谱则就近显示详情。翻步时不滚动整页。
  let lastPanel = params.panel;
  $effect(() => {
    const current = params.panel;
    if (compact.current) {
      if (current === 'analysis' && app && app.scrollTop > 0) analysisPage?.scrollIntoView({ block: 'start' });
      else if (current === 'none' && lastPanel === 'analysis') app?.scrollTo({ top: 0 });
    }
    lastPanel = current;
  });

  function toggleChat() {
    talk.open = !chatOpen;
    if (talk.open) params.closePanel();
    else chatButton?.focus({ preventScroll: true });
  }

  let themeReady = false;
  $effect(() => {
    const root = document.documentElement;
    const { dark, colorBlind } = prefs;
    function apply() {
      root.classList.toggle('dark', dark);
      root.classList.toggle('colorblind', colorBlind);
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim());
    }
    // 首屏直接采用已保存的配色。手动切换时整页一起淡入，避免逐格过渡。
    if (themeReady && document.startViewTransition && !untrack(() => prefersReducedMotion.current)) {
      document.startViewTransition(apply);
    } else apply();
    themeReady = true;
  });
</script>

<svelte:window
  onfocus={() => { if (desktop && !room.ticket && !room.panel) void room.refreshLinks(); }}
  onpagehide={event => {
    ratings.stop();
    room.talk.endVoice();
    if (event.persisted) saves.flush();
    else game.dispose();
  }}
  onoffline={() => talk.endVoice('网络中断，已退出语音。')}
  onpageshow={event => { if (event.persisted && !game.alive) game.revive(); }}
/>
<ErrorBoundary>
  <div bind:this={app} class={['app', { floating: chatOpen && compact.current }]}>
    <header class="topbar">
      <div class="bar">
        <h1>
          <img width="36" height="36" alt="" src="./favicon.svg"/>
          <span>终极井字棋<small>ULTIMATE TIC-TAC-TOE</small></span>
        </h1>
        {#if proposal}
          <div class={['proposal', { folded: foldedRequest === proposal.expires }]} role="status">
            {#key proposal.id}<RoomRequest request={proposal}/>{/key}
            <button class="fold" aria-label="收起请求" title="收起后可在观战席处理"
              onclick={() => foldedRequest = proposal.expires}><Icon name="down" size={17}/></button>
          </div>
        {:else if !narrow.current}
          <Banner />
        {/if}
        {#if compact.current}<Controls compact />{/if}
        <button class="theme" title={prefs.dark ? '切换到浅色' : '切换到深色'} aria-label="深色模式"
          aria-pressed={prefs.dark} onclick={() => { prefs.dark = !prefs.dark; prefs.save(); }}>
          {#key prefs.dark}<Icon name={prefs.dark ? 'sun' : 'moon'} size={18} />{/key}
        </button>
        <div class={['room-tools', { calling: !!talk.voice }]}>
          {#if room.view}
            {#if talk.voice}
              {const voice = $derived(talk.voice)}
              {const action = $derived(canSpeak ? micLabel : voice.muted ? '恢复收听' : '暂停收听')}
              <button class={['quick-mic', { live: voice.mic === 'on', speaking: voice.speaking.includes(room.id) }]}
                title={action} aria-label={action} disabled={canSpeak && talk.micFull} onclick={async () => {
                  if (!canSpeak) return voice.muteOutput();
                  await talk.toggleMic();
                  if (talk.notice && !chatOpen) params.warn(talk.notice);
                }}>
                <Icon name={canSpeak ? voice.mic === 'on' ? 'mic' : 'micOff' : voice.muted ? 'silence' : 'headset'} size={18}/>
              </button>
            {/if}
            <button class="chat-link" bind:this={chatButton} title="房间聊天与语音" aria-expanded={chatOpen}
              aria-label={talk.unread ? `房间聊天，${talk.unread} 条未读` : '房间聊天与语音'} onclick={toggleChat}>
              <Icon name="chat" size={18}/><span>聊天</span>
              {#if talk.unread}<b class="num">{talk.unread > 99 ? '99+' : talk.unread}</b>
              {:else if talk.peers.length && !talk.voice}<i title="{talk.peers.length} 人在通话"></i>{/if}
            </button>
          {/if}
          {#if room.ticket}
            <button class="watchers" title="查看棋手、观战席和请求" aria-label="观战席 · {room.watchers.length} 人"
              aria-haspopup="dialog" aria-expanded={room.panel && room.page === 'members'} onclick={() => room.show()}>
              <Icon name="eye" size={18}/><span>观战席</span><b class="num">{room.watchers.length}</b>
            </button>
          {/if}
          <button class={['invite', { room: !!room.ticket }]} aria-haspopup="dialog"
            title={room.ticket ? connection + ' · 房间与邀请' : hosting ? '管理局域网与邀请' : canShare ? '邀请或加入房间' : '查看联机方法'}
            aria-label={room.ticket ? `房间与邀请 · ${role} · ${room.ticket.code}` : `${place} · ${enterLabel}`}
            aria-expanded={room.panel && (!room.ticket || room.page === 'invite')} onclick={() => room.show('invite')}>
            {#if room.view && !room.view.open}<Icon name="lock" size={14}/>{/if}
            <i class={{ offline: room.offline || room.hostAway, waiting: room.waiting }}></i>
            <span class="state">{room.ticket ? connection : place}</span>
            {#if room.ticket}
              {#if room.mine !== null}<span class="mine"><Mark player={room.mine}/></span>{/if}
              <b class="num">{room.ticket.code}</b>
            {:else}
              <Icon name="seats" size={17}/><b>联机<span>{canShare ? '对战' : '说明'}</span></b>
            {/if}
            <Icon name="down" size={14}/>
          </button>
        </div>
      </div>
    </header>
    {#if narrow.current && !proposal}
      <div class={['notice', { caption: panelOpen && !analyzing && params.aiEditor === null }]}><Banner /></div>
    {/if}
    <main class="stage">
      <BoardStage covered={compact.current && panelOpen} />
      <aside class="side-col" aria-label="对局工作区">
        {#if !compact.current}<Controls />{/if}
        <div class="page">
          <div class={['panels', { analyzing, chatting: chatOpen && !compact.current }]} inert={panelOpen}>
            {#if analyzing}
              <div class="analysis-page" bind:this={analysisPage}>
                {#await import('./lib/match/RatingPanel.svelte') then { default: RatingPanel }}
                  <RatingPanel/>
                {:catch error}
                  <PanelError name="着法分析" {error}/>
                {/await}
              </div>
            {:else}
              <InfoPanel />
            {/if}
            {#key saves.activeId}<HistoryPanel bind:guide />{/key}
            {#if chatOpen}
              {#await import('./lib/room/ChatPanel.svelte') then { default: ChatPanel }}
                <ChatPanel floating={compact.current} close={toggleChat}/>
              {:catch error}
                <PanelError name="聊天" {error} dismiss={() => talk.open = false}/>
              {/await}
            {/if}
          </div>
          {#if params.aiEditor !== null}
            {#await import('./lib/ai/AiSettings.svelte') then { default: AiSettings }}
              <AiSettings target={params.aiEditor}/>
            {:catch error}
              <PanelError name="棋手与评估设置" {error} dismiss={() => params.back()}/>
            {/await}
          {:else if params.panel === 'rules'}
            {#await import('./lib/rules/RulesPanel.svelte') then { default: RulesPanel }}
              <RulesPanel />
            {:catch error}
              <PanelError name="规则" {error} dismiss={() => params.back()}/>
            {/await}
          {:else if params.panel === 'settings'}
            {#await import('./lib/settings/SettingsPanel.svelte') then { default: SettingsPanel }}
              <SettingsPanel />
            {:catch error}
              <PanelError name="设置" {error} dismiss={() => params.back()}/>
            {/await}
          {:else if params.panel === 'saves' && !room.guest}
            {#await import('./lib/saves/SavesPanel.svelte') then { default: SavesPanel }}
              <SavesPanel />
            {:catch error}
              <PanelError name="存档" {error} dismiss={() => params.back()}/>
            {/await}
          {/if}
        </div>
      </aside>
    </main>
    {#if room.panel || room.connecting}
      {#await import('./lib/room/RoomPanel.svelte') then { default: RoomPanel }}
        <RoomPanel />
      {:catch error}
        <PanelError name="房间面板" {error} dismiss={() => room.panel = false}/>
      {/await}
    {/if}
    <ConfirmDialog />
  </div>
</ErrorBoundary>

<style>
  .app { display: grid; grid-template: var(--topbar-h) minmax(0,1fr) / minmax(0,1fr); height: 100dvh; overflow: hidden; }
  .topbar { background: var(--surface); border-bottom: 1px solid var(--line); }
  .bar, .stage { margin-inline: auto; padding-inline: clamp(20px, 3.2vw, 56px); }
  .bar, h1, .bar button { display: flex; align-items: center; }
  .bar { width: min(100%,1512px); height: 100%; gap: 14px; }
  h1 { margin: 0 auto 0 0; gap: 10px; font-size: 18px; font-weight: 720; letter-spacing: .03em; line-height: 1.2; white-space: nowrap; }
  small { display: block; font-size: 9px; margin-top: 3px; letter-spacing: .095em; color: var(--fg-3); font-weight: 650; }
  i { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); transition: background-color var(--dur); }
  i.waiting { background: var(--warn); }
  i.offline { background: var(--danger); }
  .bar button { height: 36px; gap: 7px; font-weight: 600; white-space: nowrap; border: 0; }
  .theme { flex: none; width: 36px; justify-content: center; padding: 0; color: var(--fg-2); }
  .theme :global(svg) { animation: turn var(--reveal) var(--settle); }
  @keyframes turn { from { rotate: -35deg; scale: .8; } }
  .bar .invite { padding-inline: 12px 9px; color: var(--accent-strong); background: var(--surface-2); border: 1px solid var(--line); }
  .bar .invite:hover:not(:disabled), .bar .invite[aria-expanded=true] { background: var(--accent-soft); border-color: var(--accent); }
  .invite b { font-weight: 650; }
  .mine { width: 18px; height: 18px; display: flex; }
  .state { font-size: 13px; font-weight: 450; padding-right: 10px; border-right: 1px solid var(--line-strong); color: var(--fg-2); }
  .room b { letter-spacing: .06em; }
  .room-tools { display: flex; align-items: center; gap: 5px; flex: none; }
  .bar :is(.watchers,.chat-link,.quick-mic) { position: relative; color: var(--fg-2); padding-inline: 9px; font-size: 13px; }
  .watchers b { color: var(--accent-strong); min-width: 1ch; }
  .bar :is(.watchers,.chat-link,.quick-mic):hover, .bar .chat-link[aria-expanded=true], .bar .quick-mic {
    color: var(--accent-strong); background: var(--accent-soft);
  }
  .bar .quick-mic.live { color: white; background: var(--primary); }
  .bar .quick-mic.speaking { box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 25%, transparent); }
  .chat-link :is(b,i) { position: absolute; top: 2px; left: 22px; animation: icon-in var(--reveal) var(--settle); }
  .chat-link b {
    border-radius: 8px; padding: 0 4px; background: var(--primary); color: white;
    font-size: 10px; min-width: 15px; line-height: 15px; top: -3px;
  }
  .chatting :global(.log) { display: none; }
  .proposal { min-width: 0; margin-right: auto; max-width: 480px; }
  .bar .fold { display: none; }
  .notice {
    position: fixed; z-index: var(--z-toast); top: calc(var(--topbar-h) + 6px);
    left: 12px; right: 12px; pointer-events: none;
  }
  .notice :global(.banner) { pointer-events: auto; box-shadow: var(--shadow-2); border: 1px solid var(--line); }
  .notice.caption { left: 58px; right: 58px; top: var(--topbar-h); height: 50px; display: flex; }
  .notice.caption :global(.banner) { box-shadow: none; border: 0; }
  .notice.caption :global(.message) { --lines: 2; }
  @media (max-height: 480px) { .notice.caption { height: 42px; } }
  .stage {
    display: grid; grid-template-columns: minmax(0, 1fr) var(--sidebar-w);
    --stage-width: min(100vw, clamp(1070px, 100dvh + 460px, 1450px));
    --gap: clamp(24px, 3.5vw, 64px);
    gap: var(--gap); min-height: 0; width: min(100%, var(--stage-width));
    padding-block: clamp(14px, 2.8vh, 32px);
  }
  .side-col, .page, .panels, .analysis-page { display: grid; min-height: 0; min-width: 0; }
  .side-col {
    grid-template-rows: auto minmax(0, 1fr); background: var(--surface);
    border: 1px solid var(--line); border-radius: var(--r-lg); box-shadow: var(--shadow-1);
  }
  .page { position: relative; }
  .analysis-page {
    container-type: size; grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    border-bottom: 1px solid var(--line);
  }
  .panels { grid-template-rows: auto minmax(0, 1fr); }
  /* 给候选表约六成高度，并为原棋谱的表头、导航和至少两行落子预留空间。 */
  .panels.analyzing { grid-template-rows: minmax(0, 3fr) minmax(276px, 2fr); }
  @media (max-height: 760px), (max-width: 1100px) {
    .panels.analyzing { grid-template-rows: minmax(0, 3fr) minmax(244px, 2fr); }
  }
  @media (max-height: 650px) {
    .panels.analyzing { grid-template-rows: minmax(0, 3fr) minmax(212px, 2fr); }
  }
  .panels[inert] { visibility: hidden; content-visibility: hidden; }
  @media (max-width: 1100px) {
    .stage, .bar { padding-inline: 16px; }
    .stage { gap: 18px; grid-template-columns: minmax(0, 1fr) min(392px, 44vw); }
  }
  @media (max-width: 740px), (max-aspect-ratio: 1/1), (max-height: 560px) {
    .app { overflow: auto; scrollbar-gutter: stable; display: block; }
    .topbar { position: sticky; top: 0; height: var(--topbar-h); z-index: 15; }
    .bar { gap: 4px; }
    .room .state { display: none; }
    .bar, .stage { padding-inline: 12px; }
    .side-col { grid-template-rows: auto; }
    .panels { grid-template-rows: auto clamp(340px, 56dvh, 480px); }
    .analysis-page { scroll-margin-top: calc(var(--topbar-h) + 10px); }
    .panels.analyzing {
      --room-y: calc(100dvh - var(--topbar-h) - 36px);
      grid-template-rows: clamp(320px, var(--room-y) * .6, 500px) clamp(232px, var(--room-y) * .4, 376px);
    }
    .panels[inert] { visibility: visible; content-visibility: visible; }
    h1 { gap: 7px; font-size: 16px; }
    .bar:has(:global(.banners)) h1 span { display: none; }
    .bar .invite { padding: 0 9px; margin-left: 4px; font-size: 13px; gap: 5px; }
  }
  @media (max-width: 740px), (max-aspect-ratio: 1/1) {
    .stage { width: min(100%, 620px); grid-template-columns: minmax(0, 1fr); padding-block: 10px 24px; gap: 14px; }
  }
  @media (min-width: 760px) and (max-aspect-ratio: 1/1) {
    .stage { width: min(100%, 920px); padding: 16px 20px; }
    .analysis-page { border-bottom: 0; border-right: 1px solid var(--line); }
    .panels.analyzing { grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr); grid-template-rows: 432px; }
    .panels { grid-template-columns: minmax(0, .95fr) minmax(0, 1.05fr); grid-template-rows: 390px; }
  }
  @media (min-width: 741px) and (max-height: 560px) {
    .stage { padding-block: 8px; }
    .app { --topbar-h: 46px; }
    .analysis-page { scroll-margin-top: calc(var(--topbar-h) + 6px); }
  }
  @media (min-width: 541px) and (max-height: 480px) {
    .app { --topbar-h: 46px; }
  }
  @media (max-width: 970px) {
    .bar:has(.proposal) h1 span { display: none; }
    .bar .watchers span, .bar .chat-link span { display: none; }
    .bar:has(.room) .state { display: none; }
  }
  @media (max-width: 740px), (max-aspect-ratio: 1/1), (max-height: 560px) {
    .room-tools { gap: 0; }
    .bar :is(.watchers,.chat-link,.quick-mic) { padding-inline: 6px; gap: 5px; min-width: 34px; justify-content: center; }
    .app.floating {
      --chat-height: clamp(196px, 100dvh - var(--topbar-h) - min(100vw - 30px, 56dvh, 700px) - 102px, 46dvh);
      padding-bottom: var(--chat-height);
    }
    .floating :global(.board-frame:not(.zoom)) {
      max-height: min(56dvh, 700px, max(180px, 100dvh - var(--topbar-h) - var(--chat-height) - 102px));
    }
  }
  @media (min-width: 560px) and (min-aspect-ratio: 1/1) and (max-height: 560px) {
    .app.floating { --chat-height: calc(100dvh - var(--topbar-h)); --chat-width: clamp(280px, 46vw, 390px); padding-bottom: 0; }
    .floating :global(.board-frame:not(.zoom)) { max-height: calc(100dvh - var(--topbar-h) - 90px); }
    .floating :global(.table) { position: static; height: auto; }
    .floating .stage { margin-left: 0; width: calc(100% - var(--chat-width)); padding: 5px 8px; grid-template-columns: minmax(0,1fr); }
    .floating .side-col { display: contents; }
    .floating .page, .floating .panels { display: block; }
    .floating :global(.log) { height: 360px; }
    .floating :global(.log), .floating :global(.panels > section:not(.chat)) { background: var(--surface); }
  }
  @media (max-width: 740px) {
    .topbar:has(.proposal:not(.folded)) { z-index: var(--z-toast); }
    .proposal:not(.folded) {
      display: flex; align-items: center; position: absolute; inset: calc(100% + 5px) 7px auto;
      margin-inline: auto; background: var(--accent-soft); box-shadow: var(--shadow-2); border-radius: var(--r-md);
      animation: menu-in var(--dur) var(--settle);
    }
    .proposal :global(.request) { flex: 1; }
    .bar .fold { display: grid; place-items: center; width: 32px; padding: 0; color: var(--accent-strong); background: transparent; }
    .fold :global(svg) { transform: rotate(180deg); }
    .folded { display: none; }
    .bar:has(.proposal) .watchers { background: var(--accent-soft); color: var(--accent-strong); }
    .bar:has(.proposal) .watchers::after {
      content: ''; position: absolute; width: 7px; height: 7px; top: 0; right: 2px;
      border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 2px var(--surface);
    }
  }
  @media (max-width: 620px) {
    .bar:has(:global(.banners)) h1, .bar:has(.room) h1 span, small { display: none; }
    h1 img { width: 30px; height: 30px; }
    .bar { gap: 0; justify-content: flex-end; }
  }
  @media (max-width: 540px) {
    .app { --topbar-h: 90px; }
    .bar { padding-bottom: 40px; }
    .bar:has(.room) h1 { display: flex; margin-right: auto; }
    .bar:has(.room) h1 span { display: none; }
    .bar .invite { margin-left: 4px; }
  }
  @media (max-width: 520px) {
    h1 > span { display: none; }
    .bar:has(.room) h1 { display: flex; }
  }
  @media (max-width: 450px) {
    .invite > :global(svg) { display: none; }
    .state { padding-right: 5px; font-size: 12px; }
    .bar .invite { padding-inline: 7px; }
    .bar:has(.room) h1 { margin-right: auto; }
  }
  @media (min-width: 541px) and (max-width: 650px) {
    .bar .room .state, .bar:has(.room) h1 { display: none; }
    .bar:has(.room) :global(nav) { margin-right: auto; }
  }
  @media (max-width: 385px) {
    .invite b span, .bar .room i { display: none; }
    .bar:has(.room) { padding-inline: 8px; }
    .bar .watchers { padding-inline: 4px; }
  }
  @media (max-width: 400px) {
    .calling .room .mine, .bar .calling .room i { display: none; }
    .bar .calling .room { padding-inline: 5px; }
  }
  @media (max-width: 340px) {
    .stage { padding-inline: 6px; }
  }
  @media (max-width: 360px) {
    .room .mine, .bar .room i { display: none; }
    .bar:has(.room) { padding-inline: 6px; }
    .bar:has(.room) :is(.theme,.quick-mic,.chat-link) { min-width: 32px; width: 32px; padding: 0; }
    .bar .room, .bar .calling .room { font-size: 12px; padding-inline: 4px; }
    .room b { letter-spacing: 0; }
  }
  @media (min-width: 741px) and (min-height: 561px) and (max-height: 650px) {
    .stage { padding-block: 9px; }
  }
</style>
