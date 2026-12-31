<script lang="ts">
  import { activeOf } from '@uttt/core';
  import { copyText } from '../clipboard';
  import { modal } from '../dialog';
  import { hostPlace, MAX_MEMBERS, MAX_NAME, type LanAdapter, type LanLink } from '../../../lan/protocol';
  import { game } from '../game.svelte';
  import RoomSettings from './RoomSettings.svelte';
  import { canShare, desktop, joinOnly, invitation } from './room.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import RoomLobby from './RoomLobby.svelte';

  const room = game.room;
  let code = $state(room.invite);
  let joining = $state(joinOnly || !!room.invite);
  let selected = $state('');
  const adapter = $derived(room.adapters.find(item => item.ip === selected) ?? room.adapters[0]);
  let nickname = $state(room.name);
  let keepAI = $state(true);
  const view = $derived(room.view);
  let confirming = $state(false);
  let copied = $state('');
  const seats = $derived(game.hostingSeats);
  const place = $derived(hostPlace(seats, keepAI));
  const split = $derived(canShare && !room.connecting && !confirming && (!!view || !joinOnly));
  const active = $derived(room.addresses[0]);
  const links = $derived<LanLink[]>(room.guest || !active
    ? [{ url: (room.origin || location.origin) + '/' }] : room.addresses);
  const local = $derived(!room.origin && !active && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname));
  const target = $derived(invitation(code));
  let settings = $state(false);
  function enter(event: SubmitEvent) {
    event.preventDefault();
    if (joining && target?.browser) {
      window.open(`${target.origin}/?room=${target.code}`, '_blank', 'noopener,noreferrer');
    } else {
      void game.enterRoom(joining ? code : keepAI, nickname);
    }
  }
  function close() {
    if (room.connecting) return;
    room.notice = '';
    room.panel = false;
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

<dialog class={{ split, settings }} {@attach modal(close)} oncancel={event => room.connecting ? event.preventDefault() : close()} aria-labelledby="room-title">
  <header>
    <h2 id="room-title"><Icon name="seats" size={21}/>{room.ticket ? '房间 ' + room.ticket.code : canShare ? '联机对战' : '联机说明'}</h2>
    {#if view}<span class="count num">{view.members.length} / {MAX_MEMBERS} 人</span>{/if}
    {#if !room.connecting}
      {#if split}
        <button class="choose" aria-expanded={settings} onclick={() => settings = !settings}>
          <Icon name={settings ? 'chevronLeft' : 'adjust'} size={15}/>{settings ? '返回' : '联机设置'}
        </button>
      {/if}
      <button class="dismiss" aria-label="关闭" onclick={close}><Icon name="close" size={20}/></button>
    {/if}
  </header>
  {#if room.notice || room.offline}
    <p class="notice" role="status">{room.offline ? '连接已中断，正在重连。' : room.notice}</p>
  {/if}
  <div class="columns">
    <div class="main scroll-y">
      {#if room.connecting}
        {#if room.offline && room.ticket}
          <button class="primary wide" disabled={room.busy} onclick={() => room.leave(true)}>停止重连，回到私人对战</button>
        {:else}
          <p role="status">正在同步棋局…</p>
        {/if}
      {:else if !canShare}
        <p>此网页支持同屏对战和 AI 对弈。想和朋友联机，请<a href="https://github.com/QuXile/ultimate-tic-tac-toe/releases/latest/download/uttt-windows.zip">下载 Windows 版</a>，在「联机对战」中开启局域网。其他平台可使用<a href="https://github.com/QuXile/ultimate-tic-tac-toe/releases/latest" target="_blank" rel="noopener noreferrer">独立房间服务</a>。</p>
        <p>如需继续本局，请先导出存档，再到联机版的「存档」中导入。</p>
        <button class="primary wide" onclick={() => game.exportCurrentSave()}>导出当前存档</button>
      {:else if room.ticket && view}
        {#if confirming}
          <p>{room.host ? '结束共享后，所有成员将离开，聊天记录会清空。你可以在私人对战中继续本局。' : '离开后恢复你的私人对战。联机进度只由房主保存。'}</p>
          {#if desktop && room.host}<p>局域网服务会继续运行，可在「联机对战」中关闭。</p>{/if}
          {#if room.offline}<p class="notice">只能恢复到最后同步的进度。断线期间无法通知其他成员。</p>{/if}
          <div class="actions">
            <button onclick={() => confirming = false}>取消</button>
            <button class="danger" disabled={room.busy} onclick={() => room.leave(room.offline)}>{room.host ? '确认关闭' : '确认离开'}</button>
          </div>
        {:else}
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
                    <small>{view.open ? '新成员先进入观战席' : '已加入的成员仍可重连'}</small>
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
                  <p>
                    {#if !local}
                      {links.length > 1 ? '复制与朋友所在网络对应的链接。通常选择 Wi-Fi 或有线网络。' : '同一局域网内可直接打开邀请链接。'}
                      {#if view.options.allowVoice}
                        {#if links[0]?.url.startsWith('https:')}
                          设备信任证书后，可在「聊天」中加入语音，点「开麦」并允许使用麦克风。
                        {:else}
                          手机浏览器只能收听。电脑上可用 Windows 版粘贴完整链接加入并开麦。
                        {/if}
                      {/if}
                    {:else}当前仅限本机，可在另一个浏览器中打开链接。{/if}
                  </p>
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
                      <button aria-describedby="network-{index}" onclick={e => copy(e.currentTarget.previousElementSibling as HTMLInputElement)}>
                        <Icon name="copy" size={15}/>{copied === link ? '已复制' : '复制'}
                      </button>
                    </div>
                  {/each}
                {/if}
                <p class="network-note">房间成员可查看完整规则、全部分支和备注。只有房主保存进度。</p>
              {/if}
            </div>
          {/key}
          <footer class="actions">
            <button disabled={room.busy} onclick={() => confirming = true}>{room.host ? '结束共享' : '离开房间'}</button>
            <button class="primary" onclick={close}>返回棋盘</button>
          </footer>
        {/if}
      {:else}
        {#if !joinOnly}
          <div class="segments" role="group" aria-label="联机方式" style:--slot={joining ? 1 : 0}>
            <button aria-pressed={!joining} onclick={() => joining = false}>开放本局</button>
            <button aria-pressed={joining} onclick={() => joining = true}>加入对局</button>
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
              <h3>选择要共享的局域网</h3>
              <p>开启局域网后，再开放本局，朋友就能加入。请只在可信网络中使用。</p>
              {#if adapter}
                <div class="adapters" role="group" aria-label="选择网络">
                  {#each room.adapters as item}
                    <label>
                      <input type="radio" name="network" checked={item === adapter} disabled={room.networkBusy}
                        onchange={() => selected = item.ip}/>
                      {@render networkName(item)}
                      <span class="num">{item.ip}</span>
                    </label>
                  {/each}
                </div>
                <p class="network-note">{adapter.kind.includes('虚拟') ? '仅当朋友也能访问这个虚拟网络时选择它。' : '请选择与朋友共用的网络。'}如果 Windows 询问是否允许访问，请选择专用网络。</p>
                <button class="primary wide" disabled={room.networkBusy} onclick={() => room.network(adapter?.ip)}>
                  <Icon name="seats" size={18}/>{room.networkBusy ? '正在连接…' : '开启局域网'}
                </button>
                <div class="https">
                  <strong>{room.https ? '已检测到 HTTPS 配置，开启时校验证书' : '当前使用 HTTP，手机只能收听'}</strong>
                  <p>手机开麦需要受信任的 HTTPS 链接。开启局域网前，将证书链 <code>cert.pem</code> 和私钥 <code>key.pem</code> 放入此目录。</p>
                  <code>%LOCALAPPDATA%\UltimateTicTacToe\https</code>
                  <p>证书需包含 {adapter.ip}。也可在同目录的 <code>host.txt</code> 填写域名，使用对应的域名证书，并让手机能通过此域名访问这台电脑。请勿分享私钥。</p>
                </div>
              {:else if room.networkBusy}
                <p role="status">正在查找可用网络…</p>
              {:else}
                <p class="notice">未找到可用的局域网，请连接 Wi-Fi 或网线后重试。</p>
                <button class="wide" onclick={() => room.network()}>重新检测</button>
              {/if}
            {:else}
              <form onsubmit={enter}>
                {#if joining}
                  <label>{joinOnly ? '房间号' : '房间号或邀请链接'}
                    <input class={['pin num', { digits: joinOnly }]} type="text" inputmode={joinOnly ? 'numeric' : 'text'}
                      maxlength={joinOnly ? 6 : 512} autocomplete="off" spellcheck="false"
                      placeholder={joinOnly ? '6 位数字' : '粘贴完整邀请链接或输入 6 位房间号'} required bind:value={code}/>
                  </label>
                  {#if code.trim() && !target}
                    <p class="notice">{joinOnly ? '请输入 6 位房间号。' : '请检查房间号或局域网邀请链接。'}</p>
                  {:else if target?.browser}
                    <p class="destination">将在新标签页打开 {target.origin} · 房间 {target.code}</p>
                  {:else if target?.origin}
                    <p class="destination">将连接到 {target.origin} · 房间 {target.code}</p>
                  {:else if !joinOnly}
                    <p class="network-note">加入另一台电脑的房间，请粘贴朋友发来的完整链接。房间号仅适用于同一台房间服务器。</p>
                  {/if}
                {/if}
                {#if joining && target?.browser}
                  <p>确认地址来自房主后，打开邀请，在新页面填写昵称并加入。当前棋局不受影响。</p>
                  <button class="primary wide">打开 HTTPS 邀请 <Icon name="arrow" size={16}/></button>
                {:else}
                  <label>昵称 <small>选填，最多 {MAX_NAME} 个字</small>
                    <input type="text" aria-label="昵称" maxlength={MAX_NAME} placeholder={joining ? '自动分配昵称' : '房主'} bind:value={nickname} />
                  </label>
                {/if}
                {#if joining && !target?.browser}
                  <p>加入后先观战，可自行选择空位。仅房主保存联机进度，离开后恢复你的私人对战。</p>
                  <button class="primary wide" disabled={room.busy || !target}>加入房间</button>
                {:else if !joining}
                  <div class="summary">
                    <strong>{game.ruleName} · {game.config.settings.cols}×{game.config.settings.rows} · 分支 {game.liveArchive.branch} · 第 {activeOf(game.liveArchive)} 步</strong>
                    {#if seats !== game.config.seats}
                      <p>本地模型不会上传。开房后，它的座位改为人类，建议、评估和评级仍可在本机使用。</p>
                    {/if}
                    {#if seats.some(s => s.kind === 'ai')}
                      <label class="keep"><input type="checkbox" bind:checked={keepAI}/>保留当前 AI</label>
                    {/if}
                    <p>{#if game.liveTrial}将开放当前推演，房主和在座棋手都能替双方试走。
                      {:else if place === null}双方都由 AI 落子，你在观战席。
                      {:else}你执 <Mark inline player={place}/>，{keepAI && seats[place === 0 ? 1 : 0].kind === 'ai' ? '对方由 AI 执子' : '另一座位留空'}。
                      {/if}朋友加入后先观战，可自行选择空位。</p>
                  </div>
                  <p>开放后，所有成员都能查看全部分支和备注。只有你的浏览器保存进度。{game.projection.run === 'playing' && !game.projection.outcome ? (game.liveTrial || (keepAI && seats.some(s => s.kind === 'ai')) ? '本局将继续。' : '有空位时会暂停对局。') : ''}</p>
                  <button type="submit" class="primary wide" disabled={room.busy || room.networkBusy}>
                    <Icon name="seats" />开放当前房间
                  </button>
                {/if}
              </form>
            {/if}
          </div>
        {/key}
      {/if}
    </div>
    {#if split}
      <aside class="scroll-y" aria-label="联机设置"><RoomSettings joining={!view && joining}/></aside>
    {/if}
  </div>
</dialog>

<style>
  dialog { width: 480px; padding: 0; overflow: hidden; --pad: clamp(16px, 2.5vw, 24px); }
  dialog[open] { display: flex; flex-direction: column; }
  dialog.split { width: 926px; }
  .columns { min-height: 0; display: grid; grid-template: minmax(0,1fr) / minmax(0,1fr); }
  .split .columns { grid-template-columns: minmax(0,1fr) 43%; height: min(610px, 90dvh - 68px); }
  .main, aside { min-width: 0; padding: 20px var(--pad); }
  aside { border-left: 1px solid var(--line); background: var(--surface-2); padding-inline: var(--panel-x); }
  aside :global(.field-list) { --field-gap: 12px; }
  aside :global(.panel-note) { padding: 0; }
  .main:has(.body) { display: flex; flex-direction: column; overflow: hidden; scrollbar-gutter: auto; }
  .main > p:first-child { margin-top: 0; }
  .choose { display: none; }
  .destination { color: var(--accent-strong); overflow-wrap: anywhere; font-size: 13px; }

  header, button, .actions, .url, .network, .gate { display: flex; align-items: center; gap: 8px; }
  h2, h3 { margin: 0; }
  h2 { display: flex; align-items: center; gap: 9px; }
  h3 { font-size: 15px; margin-top: 22px; }
  header { border-bottom: 1px solid var(--line); padding: 13px var(--pad); }
  p, small { color: var(--fg-2); }
  p { line-height: 1.8; margin: 14px 0; }
  small { font-size: 12px; }
  .notice { padding: 8px 12px; border-radius: var(--r-sm); background: var(--warn-soft); color: var(--warn); }
  button { justify-content: center; min-height: 36px; }
  .dismiss { margin-left: auto; border: 0; padding: 6px; }
  .segments { flex: none; }
  .body, .entry { animation: panel-in var(--dur) var(--ease); }
  .notice, .destination, .network { animation: appear var(--dur) var(--ease); }
  form input.pin { padding: 10px; }
  form input.digits { text-align: center; padding: 10px; display: block; width: 100%; margin-top: 6px; letter-spacing: 4px; font-size: 19px; }
  label { display: block; margin-top: 18px; }
  .adapters { border: 1px solid var(--line); border-radius: var(--r-md); overflow: hidden; }
  .adapters label { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 9px; padding: 10px; margin: 0; cursor: pointer; }
  .adapters label + label { border-top: 1px solid var(--line); }
  .adapters label:hover { background: var(--surface-2); }
  .adapters label:has(:checked) { background: var(--accent-soft); }
  .adapters .num, .link-name { color: var(--fg-2); font-size: 13px; }
  .link-name { margin: 14px 0 6px; overflow-wrap: anywhere; }
  .network-name { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; font-size: 13px; overflow-wrap: anywhere; }
  .network-name b { border-radius: var(--r-sm); background: var(--surface-3); padding: 2px 6px; font-size: 12px; font-weight: 600; }
  .network-name b.physical { background: var(--accent-soft); color: var(--accent-strong); }
  .network .network-name { margin-top: 6px; }
  .network-note { color: var(--fg-3); font-size: 13px; margin: 8px 0 0; }
  .network { display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap; margin-top: 16px; }
  .network strong { color: var(--accent-strong); }
  .network small { display: block; margin-top: 4px; overflow-wrap: anywhere; }
  .https { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 13px; }
  .https p { margin: 6px 0; line-height: 1.65; }
  .https code { user-select: all; overflow-wrap: anywhere; }
  .network button { font-size: 13px; }
  .count { color: var(--fg-2); font-size: 13px; }
  .body { flex: 1; padding: 0 5px 5px; margin: 0 -5px; }
  .wide { width: 100%; height: 42px; margin-top: 18px; }
  a { color: var(--accent-strong); text-underline-offset: 3px; }
  .actions { justify-content: flex-end; flex-wrap: wrap; }
  footer.actions { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 14px; justify-content: space-between; }
  .summary { margin-top: 16px; padding: 12px 14px; background: var(--surface-2); border-radius: var(--r-md); }
  .summary p { margin: 6px 0 0; font-size: 13px; }
  .keep { display: flex; align-items: center; gap: 7px; margin-top: 10px; }
  form input[type=text] { width: 100%; margin-top: 6px; }
  .url { margin-bottom: 8px; }
  .url input { flex: 1; min-width: 0; font-size: 13px; }
  .gate { justify-content: space-between; margin-top: 16px; }
  .gate small { display: block; margin-top: 4px; }
  .gate button { font-size: 13px; }
  .segments b { background: var(--accent); color: var(--surface); border-radius: var(--r-sm); padding: 1px 5px; font-size: 12px; }
  @media (max-height: 495px) {
    .main:has(.body) { display: block; overflow-y: auto; scrollbar-gutter: stable; }
    .body { overflow: visible; }
    header, .main, aside { padding-block: 9px; }
  }
  @media (max-width: 820px) {
    dialog.split { width: 520px; }
    .split .columns { grid-template-columns: minmax(0,1fr); height: min(596px, 90dvh - 72px); }
    .choose { display: flex; margin-left: auto; padding: 6px; border: 0; color: var(--accent-strong); font-size: 13px; }
    .choose + .dismiss { margin-left: 0; }
    .split.settings .main, dialog:not(.settings) aside { display: none; }
    .split .main, aside { animation: panel-in var(--dur) var(--ease); }
    aside { border-left: 0; }
  }
  @media (max-width: 482px) {
    .adapters label { grid-template-columns: auto 1fr; row-gap: 3px; }
    .adapters input { grid-row: span 2; }
    .adapters .num { grid-column: 2; }
    .count { display: none; }
    header { gap: 5px; padding-block: 10px; }
    h2 { font-size: 16px; gap: 5px; }
    .main { padding-block: 15px; }
    .url button { padding-inline: 8px; }
  }
  @media (max-width: 346px) {
    h2 :global(svg), .choose :global(svg) { display: none; }
  }
</style>
