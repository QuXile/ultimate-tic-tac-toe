<script lang="ts">
  import { activeOf } from '@uttt/core';
  import { MediaQuery } from 'svelte/reactivity';
  import { copyText } from '../clipboard';
  import { topPanel } from '../dialog';
  import { hostPlace, MAX_MEMBERS, MAX_NAME, type LanAdapter, type LanLink } from '../../../lan/protocol';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import RoomSettings from './RoomSettings.svelte';
  import { canShare, desktop, joinOnly, invitation } from './room.svelte';
  import { sentence } from '../uiText';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import RoomLobby from './RoomLobby.svelte';

  const room = game.room;
  const form = $derived(room.form);
  const joining = $derived(form.joining);
  const adapter = $derived(room.adapters.find(item => item.ip === form.adapter) ?? room.adapters[0]);
  const view = $derived(room.view);
  let copied = $state('');
  const seats = $derived(game.hostingSeats);
  const place = $derived(hostPlace(seats, form.keepAI));
  const configurable = $derived(canShare && !room.connecting && (!!view || !joining));
  const wide = new MediaQuery('(min-width: 940px)');
  let settingsPage = $state(false);
  const settings = $derived(configurable && (wide.current ? room.settingsExpanded : settingsPage));
  const active = $derived(room.addresses[0]);
  const links = $derived<LanLink[]>(room.guest || !active
    ? [{ url: (room.origin || location.origin) + '/' }] : room.addresses);
  const local = $derived(!room.origin && !active && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname));
  const target = $derived(invitation(form.code));

  function toggleSettings() {
    if (wide.current) room.settingsExpanded = !settings;
    else settingsPage = !settings;
  }

  function enter(event: SubmitEvent) {
    event.preventDefault();
    if (joining && target?.browser) {
      window.open(`${target.origin}/?room=${target.code}`, '_blank', 'noopener,noreferrer');
    } else {
      void game.enterRoom(joining ? form.code : form.keepAI, form.nickname);
    }
  }
  function close() {
    if (room.connecting) return;
    room.notice = '';
    room.panel = false;
  }

  function confirmLeave() {
    const { ticket, host, offline } = room;
    params.ask({
      title: host ? '结束共享？' : '离开房间？',
      message: [
        host ? '房间将关闭，聊天记录清空。本局转为私人对战。' : '恢复私人对战。联机进度仅房主保存。',
        desktop && host && '局域网仍开启，可在「联机对战」中关闭。',
        offline && '已断线，仅保留最后同步的进度，无法通知其他成员。',
      ].filter(Boolean).join('\n'),
      severity: 'error', confirmLabel: host ? '确认结束共享' : '确认离开',
      run: () => { if (room.ticket === ticket) void room.leave(offline && room.offline); },
    });
  }

  async function copy(field: HTMLInputElement): Promise<void> {
    if (await copyText(field.value)) copied = field.value;
    else {
      field.select();
      room.notice = '链接已选中，请手动复制。';
    }
  }
</script>

{#snippet networkName(item: LanAdapter)}
  <span class="network-name">
    <b class={{ physical: item.kind === 'Wi-Fi' || item.kind === '有线网络' }}>{item.kind}</b>
    <span>{item.profile ? item.profile + ' · ' : ''}{item.name}</span>
    {#if item.ip.startsWith('169.254.')}<small>本地链路</small>{/if}
  </span>
{/snippet}

<dialog id="room-panel" popover="manual" class={{ split: settings && wide.current, settings }}
  {@attach topPanel('end', close)} aria-labelledby="room-title">
  <header class="panel-head">
    <h2 id="room-title"><Icon name="seats" size={17}/>{room.ticket ? '房间 ' + room.ticket.code : canShare ? '联机对战' : '联机说明'}</h2>
    {#if view}<span class="count num">{view.members.length} / {MAX_MEMBERS} 人</span>{/if}
    {#if !room.connecting}
      {#if configurable}
        <button class="choose" aria-expanded={settings} onclick={toggleSettings}>
          <Icon name={settings && !wide.current ? 'chevronLeft' : 'adjust'} size={15}/>
          {settings && !wide.current ? '返回' : '联机设置'}
        </button>
      {/if}
      <button class="minor panel-close" aria-label="关闭联机面板" title="关闭" onclick={close}><Icon name="close" size={18}/></button>
    {/if}
  </header>
  {#if room.notice}
    <p class="tone-warning" role="status">{sentence(room.notice)}</p>
  {/if}
    <div class="main scroll-y">
      {#if room.connecting}
        {#if room.offline && room.ticket}
          <button class="accent wide" disabled={room.busy} onclick={() => room.leave(true)}>停止重连，回到私人对战</button>
        {:else}
          <p role="status">正在同步棋局…</p>
        {/if}
      {:else if !canShare}
        <p>联机请使用<a href="https://github.com/QuXile/ultimate-tic-tac-toe/releases/latest/download/uttt-windows.zip"> Windows 版</a>或<a href="https://github.com/QuXile/ultimate-tic-tac-toe/releases/latest" target="_blank" rel="noopener noreferrer">独立房间服务</a>。</p>
        {#if !game.notStarted}
          <p>导出存档后可在联机版继续本局。</p>
        {/if}
        <button class="accent wide" onclick={() => game.exportCurrentSave()}>导出当前存档</button>
      {:else if room.ticket && view}
          <div class="segments" role="group" aria-label="房间页面" style:--slot={room.page === 'members' ? 0 : 1}>
            <button aria-pressed={room.page === 'members'} onclick={() => room.page = 'members'}>座位与观战
              {#if room.pending.length}<b>{room.pending.length}</b>{/if}
            </button>
            <button aria-pressed={room.page === 'invite'} onclick={() => room.page = 'invite'}>邀请朋友</button>
          </div>
          {#key room.page}
            <div class="body scroll-y">
              {#if room.page === 'members'}
                <RoomLobby {view}/>
              {:else}
                <div class="gate">
                  <div>
                    <strong>{view.open ? '开放加入' : '暂停加入'}</strong>
                    <small>{view.open ? '加入后先观战' : '现有成员仍可重连'}</small>
                  </div>
                  {#if room.host}
                    <button disabled={room.locked} onclick={() => room.act({ action: 'gate', open: !view.open })}>
                      <Icon name="lock" size={15}/>{view.open ? '暂停加入' : '开放加入'}
                    </button>
                  {/if}
                </div>
                {#if view.open && room.networkBusy && !active}
                  <p role="status">正在查找邀请地址…</p>
                {:else if view.open}
                  {#if links.length > 1}<p>请选择与朋友共用的网络。</p>{/if}
                  {#each links as base, index}
                    {const link = $derived(base.url + '?room=' + room.ticket.code)}
                    <div class="link-name" id="network-{index}">
                      {#if base.adapter}
                        {@render networkName(base.adapter)}
                      {:else}
                        {local ? '仅限本机' : '当前连接'} · {new URL(base.url).host}
                      {/if}
                    </div>
                    <div class="url">
                      <input aria-label="邀请链接" aria-describedby="network-{index}" type="text" readonly value={link} onclick={e => e.currentTarget.select()} />
                      <button aria-live="polite" aria-describedby="network-{index}" onclick={e => copy(e.currentTarget.previousElementSibling as HTMLInputElement)}>
                        <Icon name="copy" size={15}/>{copied === link ? '已复制' : '复制'}
                      </button>
                    </div>
                  {/each}
                  {#if !local && view.options.allowVoice && !links[0]?.url.startsWith('https:')}
                    <p class="network-note">手机仅可收听。电脑可用 Windows 版开麦。</p>
                  {/if}
                {/if}
                <p class="network-note">全员可见所有分支和备注。仅房主保存进度。</p>
              {/if}
            </div>
          {/key}
          <footer class="actions">
            <button disabled={room.busy} onclick={confirmLeave}>{room.host ? '结束共享' : '离开房间'}</button>
            <button class="accent" onclick={close}>返回棋盘</button>
          </footer>
      {:else}
        {#if !joinOnly}
          <div class="segments" role="group" aria-label="联机方式" style:--slot={joining ? 1 : 0}>
            <button aria-pressed={!joining} onclick={() => form.joining = false}>开放本局</button>
            <button aria-pressed={joining} onclick={() => form.joining = true}>加入对局</button>
          </div>
        {/if}
        {#key joining}
          <div class="entry">
            {#if desktop && active && !joining}
              <div class="network">
                <div>
                  <strong>局域网已开启 · {room.https ? 'HTTPS' : 'HTTP'}</strong>
                  {#if active.adapter}{@render networkName(active.adapter)}{/if}
                  <small>{active.url}</small>
                </div>
                <button disabled={room.busy || room.networkBusy} onclick={() => room.network(null)}>关闭局域网</button>
              </div>
            {/if}
            {#if !joining && desktop && !active}
              <h3>选择与朋友共用的可信网络</h3>
              {#if adapter}
                <div class="adapters" role="group" aria-label="选择网络">
                  {#each room.adapters as item}
                    <label>
                      <input type="radio" name="network" checked={item === adapter} disabled={room.networkBusy}
                        onchange={() => form.adapter = item.ip}/>
                      {@render networkName(item)}
                      <span class="num">{item.ip}</span>
                    </label>
                  {/each}
                </div>
                <p class="network-note">{adapter.kind.includes('虚拟') ? '请确认朋友可访问此虚拟网络。' : ''}Windows 询问权限时请选择专用网络。</p>
                <button class="accent wide" disabled={room.networkBusy} onclick={() => room.network(adapter?.ip)}>
                  <Icon name="seats" size={18}/>{room.networkBusy ? '正在连接…' : '开启局域网'}
                </button>
                <details class="https disclosure">
                  <summary>{room.https ? 'HTTPS · 开启时校验证书' : '手机开麦需配置 HTTPS'}<Icon name="down" size={15}/></summary>
                  <p>开启前将受信任的证书链 <code>cert.pem</code> 和私钥 <code>key.pem</code> 放入 <code>%LOCALAPPDATA%\UltimateTicTacToe\https</code>。</p>
                  <p>证书需包含 {adapter.ip}，或在 <code>host.txt</code> 填写手机可访问的域名并用对应证书。请勿分享私钥。</p>
                </details>
              {:else if room.networkBusy}
                <p role="status">正在查找可用网络…</p>
              {:else}
                <p class="tone-warning">未找到局域网，请连接 Wi-Fi 或网线。</p>
                <button class="wide" onclick={() => room.network()}>重新检测</button>
              {/if}
            {:else}
              <form onsubmit={enter}>
                {#if joining}
                  <label>{joinOnly ? '房间号' : '房间号或邀请链接'}
                    <input class={['pin num', { digits: joinOnly }]} type="text" inputmode={joinOnly ? 'numeric' : 'text'}
                      maxlength={joinOnly ? 6 : 512} autocomplete="off" spellcheck="false"
                      placeholder={joinOnly ? '6 位数字' : '6 位数字或完整链接'} required bind:value={form.code}/>
                  </label>
                  {#if form.code.trim() && !target}
                    <p class="tone-warning">{joinOnly ? '请输入 6 位房间号。' : '请检查房间号或局域网邀请链接。'}</p>
                  {:else if target?.browser}
                    <p class="destination">将在新标签页打开 {target.origin} · 房间 {target.code}</p>
                  {:else if target?.origin}
                    <p class="destination">将连接到 {target.origin} · 房间 {target.code}</p>
                  {:else if !joinOnly}
                    <p class="network-note">跨服务器请粘贴完整链接。</p>
                  {/if}
                {/if}
                {#if joining && target?.browser}
                  <p>请确认链接来自房主。</p>
                  <button class="accent wide">打开 HTTPS 邀请 <Icon name="arrow" size={16}/></button>
                {:else}
                  <label>昵称 <small>选填，最多 {MAX_NAME} 个字</small>
                    <input type="text" aria-label="昵称" maxlength={MAX_NAME} placeholder={joining ? '自动分配昵称' : '房主'} bind:value={form.nickname} />
                  </label>
                {/if}
                {#if joining && !target?.browser}
                  <p>加入后先观战，离开后恢复私人对战。仅房主保存进度。</p>
                  <button class="accent wide" disabled={room.busy || !target}>加入房间</button>
                {:else if !joining}
                  <div class="summary">
                    <strong>{game.ruleName} · {game.config.settings.cols}×{game.config.settings.rows} · 分支 {game.liveArchive.branch} · 第 {activeOf(game.liveArchive)} 步</strong>
                    {#if seats !== game.config.seats}
                      <p>本地模型不会上传，对应座位改为人类。</p>
                    {/if}
                    {#if seats.some(s => s.kind === 'ai')}
                      <label class="keep"><input type="checkbox" bind:checked={form.keepAI}/>保留当前 AI</label>
                    {/if}
                    <p>{#if game.liveTrial}共享当前推演，房主和棋手可替双方试走。
                      {:else if place === null}双方由 AI 落子，你观战。
                      {:else}你执 <Mark inline player={place}/>，{form.keepAI && seats[place === 0 ? 1 : 0].kind === 'ai' ? '对方由 AI 执子' : '另一座位留空'}。
                      {/if}</p>
                  </div>
                  <p>所有分支和备注对全员可见。仅房主保存进度。{game.projection.run === 'playing' && !game.projection.outcome ? (game.liveTrial || (form.keepAI && seats.some(s => s.kind === 'ai')) ? '本局将继续。' : '有空位时暂停。') : ''}</p>
                  <button type="submit" class="accent wide" disabled={room.busy || room.networkBusy}>
                    <Icon name="seats" />创建房间
                  </button>
                {/if}
              </form>
            {/if}
          </div>
        {/key}
      {/if}
    </div>
  {#if settings}
    <aside class="scroll-y" aria-label="联机设置"><RoomSettings/></aside>
  {/if}
</dialog>

<style>
  /* 主列贴着顶栏入口，宽屏展开时只向左增加设置列。 */
  dialog {
    --pad: clamp(16px, 2.5vw, 24px);
    --main-width: 500px;
    --settings-width: 402px;
    width: var(--main-width); padding: 0; overflow: hidden;
    grid-template: auto auto minmax(0, 1fr) / minmax(0, 1fr) min(100%, var(--main-width) - 2px);
    transition: width var(--reveal) var(--settle);
  }
  dialog:is([open], :popover-open) { display: grid; }
  dialog.split { width: calc(var(--main-width) + var(--settings-width)); }
  dialog:has(.body), dialog.settings:not(.split) { height: min(620px, var(--panel-room)); }
  header, dialog > .tone-warning, .main, aside { grid-column: 2; }
  dialog > .tone-warning { margin: 8px var(--pad) 0; }
  .main, aside { grid-row: 3; min-width: 0; padding: 16px var(--pad); }
  aside { padding-inline: var(--panel-x); animation: panel-in var(--dur) var(--ease); }
  .split aside {
    grid-area: 1 / 1 / -1 / 2; justify-self: end; width: var(--settings-width);
    contain: size; border-right: 1px solid var(--line); background: var(--surface-2);
  }
  .settings:not(.split) .main { display: none; }
  aside :global(.field-list) { --field-gap: 12px; }
  aside :global(.panel-note) { padding: 0; }
  .main:has(.body) { display: flex; flex-direction: column; overflow: hidden; scrollbar-gutter: auto; }
  .main > p:first-child { margin-top: 0; }
  .choose { margin-left: auto; padding: 6px 8px; border: 0; font-size: var(--fs-sm); color: var(--accent-strong); }
  .choose[aria-expanded=true] { background: var(--accent-soft); }
  .choose + .panel-close { margin-left: 0; }
  .destination { color: var(--accent-strong); overflow-wrap: anywhere; font-size: var(--fs-sm); }

  button, .actions, .url, .network, .gate { display: flex; align-items: center; gap: 8px; }
  h3 { font-size: var(--fs-title); margin: 14px 0 8px; }
  p:not(.tone-warning), small { color: var(--fg-2); }
  p:not(.tone-warning) { line-height: var(--lh-body); margin: 12px 0; }
  .main .tone-warning { margin-block: 8px; }
  small { font-size: var(--fs-xs); }
  button { justify-content: center; min-height: 36px; }
  .panel-close { margin-left: auto; }
  .segments { flex: none; }
  .body, .entry { animation: panel-in var(--dur) var(--ease); }
  .destination, .network { animation: appear var(--dur) var(--ease); }
  form input.pin { padding: 10px; }
  form input.digits { text-align: center; padding: 10px; display: block; width: 100%; margin-top: 6px; letter-spacing: 4px; font-size: 19px; }
  label { display: block; margin-top: 14px; }
  .adapters { border: 1px solid var(--line); border-radius: var(--r-md); overflow: hidden; }
  .adapters label { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 9px; padding: 10px; margin: 0; cursor: pointer; }
  .adapters label + label { border-top: 1px solid var(--line); }
  .adapters label:hover { background: var(--surface-2); }
  .adapters label:has(:checked) { background: var(--accent-soft); }
  .adapters .num, .link-name { color: var(--fg-2); font-size: var(--fs-sm); }
  .link-name { margin: 14px 0 6px; overflow-wrap: anywhere; }
  .network-name { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; font-size: var(--fs-sm); overflow-wrap: anywhere; }
  .network-name b { border-radius: var(--r-sm); background: var(--surface-3); padding: 2px 6px; font-size: var(--fs-xs); font-weight: 600; }
  .network-name b.physical { background: var(--accent-soft); color: var(--accent-strong); }
  .network .network-name { margin-top: 6px; }
  .network-note { color: var(--fg-3); font-size: var(--fs-sm); margin: 8px 0 0; }
  .network { display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap; margin-top: 16px; }
  .network > div { min-width: 0; }
  .network strong { color: var(--accent-strong); }
  .network small { display: block; margin-top: 4px; overflow-wrap: anywhere; }
  .https { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
  .https p { margin: 6px 0; line-height: 1.65; }
  .https code { user-select: all; overflow-wrap: anywhere; }
  .network button { font-size: var(--fs-sm); }
  .count { color: var(--fg-2); font-size: var(--fs-sm); }
  .body { flex: 1; padding: 0 5px 5px; margin: 0 -5px; }
  .wide { width: 100%; height: 42px; margin-top: 12px; }
  a { color: var(--accent-strong); text-underline-offset: 3px; }
  .actions { justify-content: flex-end; flex-wrap: wrap; }
  footer.actions { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 14px; justify-content: space-between; }
  .summary { margin-top: 14px; padding: 10px 12px; background: var(--surface-2); border-radius: var(--r-md); overflow-wrap: anywhere; }
  .summary p { margin: 6px 0 0; font-size: var(--fs-sm); }
  .keep { display: flex; align-items: center; gap: 7px; margin-top: 10px; }
  form input[type=text] { width: 100%; margin-top: 6px; }
  .url { margin-bottom: 8px; }
  .url input { flex: 1; min-width: 0; font-size: var(--fs-sm); }
  .gate { justify-content: space-between; margin-top: 16px; }
  .gate small { display: block; margin-top: 4px; }
  .gate button { font-size: var(--fs-sm); flex: none; }
  .segments b { background: var(--accent); color: var(--surface); border-radius: var(--r-sm); padding: 1px 5px; font-size: var(--fs-xs); }
  @media (max-height: 495px) {
    .main:has(.body) { display: block; overflow-y: auto; scrollbar-gutter: stable; }
    .body { overflow: visible; }
    .main, aside { padding-block: 9px; }
  }
  @media (max-width: 482px) {
    .adapters label { grid-template-columns: auto 1fr; row-gap: 3px; }
    .adapters input { grid-row: span 2; }
    .adapters .num { grid-column: 2; }
    .count { display: none; }
    header { gap: 5px; }
    h2 { gap: 5px; }
    .main { padding-block: 15px; }
    .url button { padding-inline: 8px; }
  }
  @media (max-width: 346px) {
    h2 :global(svg), .choose :global(svg) { display: none; }
  }
</style>
