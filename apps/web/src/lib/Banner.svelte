<script lang="ts">
  import { modal } from './dialog';
  import { params } from './params.svelte';
  import Mark from './Mark.svelte';

  const reading = $derived(params.reading);
  const close = () => params.reading = null;
</script>

{#if params.banner}
  {const banner = $derived(params.banner)}
  <div class="banners">
    {#key banner}
      <div class="banner {banner.kind}" role={banner.kind === 'error' ? 'alert' : 'status'}>
        <button class="message" aria-haspopup="dialog" title="查看完整内容" onclick={() => params.reading = banner}>
          {#if banner.step && banner.player !== undefined}
            <span class="mark"><Mark player={banner.player} /></span>
            第 {banner.step} 步 ·
          {/if}
          {banner.text}
          {#if !banner.step && banner.player !== undefined}<Mark inline player={banner.player}/>{/if}
        </button>
        <button class="dismiss" aria-label="关闭这条提示" onclick={() => params.dismiss()}>×</button>
      </div>
    {/key}
  </div>
{/if}

{#if reading}
  <dialog {@attach modal(close)} oncancel={close} aria-labelledby="message-title">
    <h2 id="message-title">
      {#if reading.step && reading.player !== undefined}
        <span class="mark"><Mark player={reading.player} /></span> 第 {reading.step} 步的备注
      {:else}
        对局提示
      {/if}
    </h2>
    <p>{reading.text}{#if !reading.step && reading.player !== undefined}<Mark inline player={reading.player}/>{/if}</p>
    {#if reading.detail}<p class="muted">{reading.detail}</p>{/if}
    <button class="primary" onclick={close}>关闭</button>
  </dialog>
{/if}

<style>
  .banners, .banner { display: flex; min-width: 0; align-items: center; }
  .banners { flex: 1; justify-content: center; }
  .banner {
    max-width: 560px; gap: 5px; padding: 5px 7px 5px 12px; border-radius: var(--r-md);
    background: var(--accent-soft); color: var(--accent-strong); font-size: var(--fs-sm);
    animation: toast-drop var(--dur) var(--ease);
  }
  .warning { background: var(--warn-soft); color: var(--warn); }
  .error { background: var(--danger-soft); color: var(--danger); }
  .banner button { padding: 0; border: 0; background: none; }
  .message {
    min-width: 0; text-align: left; line-height: 1.4; overflow: hidden;
    display: -webkit-box; -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--lines, 2); line-clamp: var(--lines, 2);
  }
  .message:hover { text-decoration: underline; }
  .dismiss { flex: none; width: 24px; height: 24px; font-size: 17px; opacity: .7; }
  .dismiss:hover { opacity: 1; }
  .mark { display: inline-grid; width: 1em; height: 1em; vertical-align: -.1em; }
  :global(dialog) .banners { position: fixed; inset: 12px 4vw auto; z-index: var(--z-toast); pointer-events: none; }
  :global(dialog) .banner { pointer-events: auto; border: 1px solid var(--line); box-shadow: var(--shadow-2); }
  dialog { width: 460px; overflow-wrap: anywhere; }
  p { white-space: pre-wrap; }
  .primary { display: block; margin-left: auto; }
  @media (max-width: 600px) {
    .banner { font-size: 12px; padding: 4px 2px 4px 7px; gap: 2px; }
    .message { --lines: 3; line-height: 1.25; }
  }
</style>
