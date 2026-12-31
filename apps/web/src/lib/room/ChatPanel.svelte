<script lang="ts">
  import { HOST, HISTORY_LIMIT, MESSAGE_LIMIT } from '../../../lan/protocol';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { canSpeak } from './talk.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';

  let { floating, close }: { floating: boolean; close: () => void } = $props();
  const room = game.room;
  const talk = room.talk;
  const voice = $derived(talk.voice);
  const ready = $derived(talk.status === 'ready');
  const chat = $derived(room.view?.options.allowChat);
  const audio = $derived(room.view?.options.allowVoice);
  const active = $derived(voice?.speaking.map(id => id === room.id ? '我' : room.member(id)?.name).filter(Boolean).join('、'));
  const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  let list: HTMLDivElement;
  let input = $state<HTMLInputElement>();
  let following = $state(true);
  let people = $state(false);
  let visible = $state(!document.hidden);
  let height = $state(0);
  let keyboard = $state(0);

  $effect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !floating) return;
    const resize = () => {
      keyboard = viewport.scale === 1 ? Math.max(0, innerHeight - viewport.height - viewport.offsetTop) : 0;
    };
    resize();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', resize);
    };
  });

  function latest() {
    following = true;
    list.scrollTop = list.scrollHeight;
    if (visible && !room.panel && !params.confirm) talk.read();
  }

  $effect(() => {
    if (talk.lines.length && following && height) latest();
  });

  function send(event: SubmitEvent) {
    event.preventDefault();
    talk.say();
    input?.focus({ preventScroll: true });
    latest();
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if (people) people = false;
    else close();
  }
</script>

<svelte:document onvisibilitychange={() => visible = !document.hidden}/>
<svelte:window onkeydown={escape}/>
<section class={['chat', { floating }]} style:--keyboard="{keyboard}px" aria-label="房间聊天">
  <header>
    <h2 class="block-title"><Icon name="chat" size={18}/>房间聊天</h2>
    {#if audio}
      {#if talk.peers.length}
        <button class="people" aria-label="通话成员" aria-expanded={people} onclick={() => people = !people}>
          <Icon name="headset" size={15}/>{talk.peers.length} 人<Icon name="down" size={13}/>
        </button>
      {/if}
      {#if typeof window.AudioContext !== 'function'}
        <span class="off">浏览器不支持语音</span>
      {:else if !voice}
        <button class="join" disabled={!ready} onclick={() => talk.joinVoice()} title="先收听，需要时再开麦">
          {#if !talk.peers.length}<Icon name="headset" size={16}/>{/if}加入语音
        </button>
      {/if}
    {:else}
      <span class="off">语音已关闭</span>
    {/if}
    <button class="close" title={voice ? '收起聊天，保持通话' : '收起聊天'} aria-label="收起聊天" onclick={close}><Icon name={floating ? 'down' : 'close'} size={18}/></button>
  </header>
  {#if people && talk.peers.length}
    <div class="roster scroll-y">
      {#each talk.peers as peer (peer.id)}
        {const name = $derived(room.member(peer.id)?.name)}
        {const muted = $derived(voice?.silenced.has(peer.id))}
        <div class={{ active: voice?.speaking.includes(peer.id) }}>
          <Icon name={peer.mic ? 'mic' : 'headset'} size={14}/>
          <span>{name}{peer.id === room.id ? '（我）' : ''}</span>
          {#if voice && peer.id !== room.id}
            {const label = $derived(muted ? `恢复收听「${name}」` : `静音「${name}」的声音，仅自己生效`)}
            <button title={label} aria-label={label} aria-pressed={muted} onclick={() => voice.toggleMember(peer.id)}>
              <Icon name={muted ? 'silence' : 'volume'} size={15}/>
            </button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
  {#if voice}
    {const mic = $derived(voice.mic)}
    {const speaker = $derived(voice.muted ? '恢复收听' : '暂停收听')}
    <div class="call">
      <span title={active || ''}>{active ? active + '在说话' : voice.muted ? '已暂停收听' : '正在收听'}</span>
      {#if canSpeak}
        <button class={['mic', { live: mic === 'on' }]} aria-pressed={mic === 'on'} disabled={talk.micFull}
          onclick={() => talk.toggleMic()}>
          <Icon name={mic === 'on' ? 'mic' : 'micOff'} size={16}/>
          {mic === 'on' ? '关麦' : mic === 'asking' ? '取消开麦' : talk.micFull ? '麦位已满' : '开麦'}
        </button>
      {/if}
      <button title={speaker} aria-label={speaker} aria-pressed={voice.muted} onclick={() => voice.muteOutput()}>
        <Icon name={voice.muted ? 'silence' : 'volume'}/>
      </button>
      <button class="hangup" aria-label="退出语音" title="退出语音" onclick={() => talk.endVoice()}><Icon name="hangup" size={18}/></button>
    </div>
    {#if !canSpeak}
      <details class="tip">
        <summary>当前页面只能收听，如何开麦？</summary>
        {#if window.isSecureContext}
          请用支持麦克风的系统浏览器打开链接，并在系统中允许浏览器使用麦克风。
        {:else}
          手机请用系统浏览器打开设备信任的 HTTPS 邀请链接。电脑也可用 Windows 版粘贴当前链接加入。
        {/if}
      </details>
    {/if}
  {/if}
  <div class="messages">
    <div class="lines scroll-y" role="log" aria-label="房间消息" bind:this={list} bind:clientHeight={height}
      onscroll={({ currentTarget: box }) => following = box.scrollHeight - box.scrollTop - box.clientHeight < 16}>
      {#if !talk.lines.length}
        <div class="empty">
          <Icon name="chat" size={28}/>
          <strong>{chat ? '和房间里的朋友打个招呼吧' : '房主已关闭文字聊天'}</strong>
          <span>消息对全房间可见，关房后清空</span>
        </div>
      {:else}
        <p class="tip">全员可见 · 最多保留 {HISTORY_LIMIT} 条 · 关房后清空</p>
        {#each talk.lines as line (line.id)}
          {const mine = $derived(line.from === room.id)}
          <article class={{ mine }}>
            <div class="author">
              {#if line.player !== null}
                <span class="stone" role="img" aria-label={line.player === 0 ? 'X 方' : 'O 方'}><Mark player={line.player}/></span>
              {:else}<Icon name="eye" size={14}/>{/if}
              <bdi>{mine ? '我' : line.name}</bdi>
              {#if line.from === HOST}<span>房主</span>{/if}
              <time class="num">{time.format(line.at)}</time>
            </div>
            <p dir="auto">{line.text}</p>
          </article>
        {/each}
      {/if}
    </div>
    {#if !following && talk.unread}
      <button class="unread" onclick={latest}>{talk.unread} 条新消息 <Icon name="down" size={14}/></button>
    {/if}
  </div>
  {#if !ready}
    <div class="status" role="status">
      {#if talk.status === 'taken'}
        聊天已断开
        <button onclick={() => room.ticket && talk.connect(room.ticket, room.origin)}>在此重连</button>
      {:else}
        {talk.status === 'lost' ? '聊天正在重连…' : '正在连接聊天…'}
      {/if}
    </div>
  {:else if talk.notice}
    <div class="status" role="status">{talk.notice}
      <button aria-label="关闭提示" onclick={() => talk.notice = ''}><Icon name="close" size={14}/></button>
    </div>
  {/if}
  {#if chat}
    <form onsubmit={send}>
      <input type="text" aria-label="聊天消息" bind:this={input} bind:value={talk.draft} maxlength={MESSAGE_LIMIT}
        enterkeyhint="send" autocomplete="off" placeholder="发消息给房间里的所有人" />
      {#if talk.draft.length > MESSAGE_LIMIT - 30}
        <small class="num">{MESSAGE_LIMIT - talk.draft.length}</small>
      {/if}
      <button type="submit" class="primary" aria-label="发送消息" title="发送消息" disabled={!ready || talk.sending || !talk.draft.trim()}>
        <Icon name="send" size={18}/>
      </button>
    </form>
  {:else if talk.lines.length}
    <p class="tip paused">房主已关闭文字聊天</p>
  {/if}
</section>

<style>
  .chat {
    position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0;
    background: var(--surface); font-size: 13px; border-radius: 0 0 var(--r-lg) var(--r-lg);
  }
  header, .call, button, .author, form, .status, .roster, .roster div {
    display: flex; align-items: center; gap: 6px;
  }
  h2 { margin-right: auto; white-space: nowrap; }
  button { justify-content: center; font-weight: 550; min-width: 32px; height: 32px; padding: 0 6px; border: 0; background: transparent; color: var(--fg-2); }
  header { padding: 10px var(--panel-x); border-bottom: 1px solid var(--line); flex: none; }
  .join { color: var(--accent-strong); background: var(--accent-soft); padding-inline: 10px; }
  .join:hover:not(:disabled) { box-shadow: inset 0 0 0 1px var(--accent); background: var(--accent-soft); }
  .off, .tip, .author { color: var(--fg-3); font-size: 12px; }
  .tip { margin: 0; text-align: center; padding: 8px 14px; }
  summary { cursor: pointer; color: var(--accent-strong); }
  .close { margin-right: -6px; }
  .roster {
    position: absolute; z-index: 1; inset: 49px 10px auto; max-height: 65%; padding: 12px; flex-wrap: wrap;
    background: var(--surface); box-shadow: var(--shadow-2); border: 1px solid var(--line); border-radius: var(--r-md);
  }
  .roster div { background: var(--surface-2); padding-inline: 8px; min-height: 32px; border-radius: var(--r-sm); overflow-wrap: anywhere; transition: background-color var(--dur); }
  .roster button { margin-right: -6px; }
  .roster button[aria-pressed=true] { color: var(--danger); }
  .roster .active { background: var(--accent-soft); color: var(--accent-strong); }
  .call { padding: 6px var(--panel-x); background: var(--accent-soft); }
  .call span { margin-right: auto; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--accent-strong); }
  .call button { background: var(--surface); flex: none; }
  .call .hangup { color: var(--danger); }
  .call .live { background: var(--primary); color: white; }
  .call button:hover:not(:disabled) { box-shadow: inset 0 0 0 1px var(--accent); }
  .messages { min-height: 0; flex: 1; position: relative; container-type: inline-size; }
  .lines { position: absolute; inset: 0; padding-top: 4px; }
  .empty { display: flex; flex-direction: column; align-items: center; justify-content: center; color: var(--fg-3); height: 100%; min-height: 76px; gap: 4px; }
  .empty strong { color: var(--fg-2); font-weight: 550; }
  article {
    display: flex; flex-direction: column; align-items: flex-start; gap: 4px;
    margin: 6px 0 14px var(--panel-x); width: calc(100cqi - var(--panel-x) * 2);
  }
  .mine { align-items: flex-end; }
  /* 只动最新的气泡，不移动消息列表和滚动锚点。 */
  article:last-child p { animation: bubble-in var(--reveal) var(--settle); transform-origin: top left; }
  .mine:last-child p { transform-origin: top right; }
  @keyframes bubble-in { from { opacity: .4; scale: .96; } }
  .unread, .call, .status { animation: menu-in var(--dur) var(--settle); }
  .unread { --enter-from: 4px; }
  .stone { width: 14px; }
  bdi { color: var(--fg-2); font-weight: 600; }
  article p { max-width: 88%; overflow-wrap: anywhere; padding: 7px 11px; margin: 0; font-size: 14px; background: var(--surface-2); border-radius: 2px var(--r-md) var(--r-md); }
  .mine p { background: var(--accent-soft); border-radius: var(--r-md) 2px var(--r-md) var(--r-md); }
  .unread { position: absolute; bottom: 8px; right: 16px; padding-inline: 10px; background: var(--surface); box-shadow: var(--shadow-2); color: var(--accent-strong); border: 1px solid var(--line); }
  .status { padding: 4px var(--panel-x); color: var(--warn); background: var(--warn-soft); font-size: 12px; justify-content: space-between; }
  form, .paused { padding: 12px var(--panel-x); border-top: 1px solid var(--line); }
  form { position: relative; }
  form input { flex: 1; min-width: 0; height: var(--control-h); padding-right: 33px; }
  form small { position: absolute; right: calc(var(--panel-x) + 56px); color: var(--fg-3); pointer-events: none; }
  form button { height: var(--control-h); width: 40px; }
  .floating {
    container-type: inline-size; position: fixed; inset: auto 0 var(--keyboard); z-index: 14;
    height: min(var(--chat-height), 100dvh - var(--keyboard)); padding-bottom: env(safe-area-inset-bottom);
    border-radius: var(--r-lg) var(--r-lg) 0 0; box-shadow: 0 -4px 24px #132f381c; border: 1px solid var(--line);
  }
  .floating input { font-size: 16px; }
  @media (max-height: 710px) {
    header, form { padding-block: 6px; }
    .roster { top: 43px; }
    .empty :global(svg) { display: none; }
    .empty { min-height: 50px; }
  }
  @media (min-width: 560px) and (min-aspect-ratio: 1/1) and (max-height: 560px) {
    .floating { left: auto; width: var(--chat-width); }
  }
  @media (max-height: 800px), (max-width: 740px) {
    .floating header, .floating form { padding: 7px 12px; }
    .floating form small { right: 68px; }
    .floating:has(.call) h2 { display: none; }
    .floating:has(.call) .close { margin-left: auto; }
    .floating .call {
      position: absolute; top: 7px; right: 46px; left: 91px;
      gap: 4px; padding: 0; background: none; justify-content: flex-end;
    }
    .floating .call span { font-size: 12px; }
    .floating .mic:not(.live) { background: var(--accent-soft); color: var(--accent-strong); }
    .floating .hangup { background: var(--danger-soft); }
  }
  @container (max-width: 348px) {
    .floating .call span { display: none; }
    .floating h2 :global(svg) { display: none; }
    .floating header { gap: 4px; }
    .floating header button { padding-inline: 5px; }
  }
</style>
