<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { params } from './params.svelte';
  import Icon from './Icon.svelte';
  import AiTabs from './ai/AiTabs.svelte';
  import PanelBody from './PanelBody.svelte';
  let { title, panel, topic, toolbar, actions, children, body = $bindable() }: {
    title: string;
    panel: 'rules' | 'settings' | 'saves' | 'seat';
    topic?: string;
    toolbar?: Snippet;
    actions?: Snippet;
    body?: HTMLDivElement;
    children: Snippet;
  } = $props();

  let page: HTMLElement;
  const parent = $derived(params.editorParent === 'rules' ? '规则' : params.editorParent === 'settings' ? '设置' : null);
  const remember = $derived(panel === 'rules' || panel === 'settings');
  onMount(() => {
    if (!page.contains(document.activeElement)) page.focus({ preventScroll: true });
    if (remember && body) body.scrollTop = params.panelScroll;
    return () => queueMicrotask(() => {
      if (params.panel !== 'none') return;
      const previous = params.panelTrigger;
      params.panelTrigger = null;
      if (previous instanceof HTMLElement && document.activeElement === document.body) previous.focus({ preventScroll: true });
    });
  });

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || params.confirm || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    params.back();
  }
</script>

<svelte:window {onkeydown} />
<button class="backdrop" tabindex="-1" aria-label="返回棋盘" onclick={() => params.closePanel()}></button>
<section class={['drawer', { seat: panel === 'seat', rules: panel === 'rules' || params.editorParent === 'rules' }]} bind:this={page} tabindex="-1" aria-label={title}>
  <header>
    {#if parent}
      <button class="back" title="返回{parent}" aria-label="返回{parent}" onclick={() => params.back()}>
        <Icon name="chevronLeft" size={19}/>
      </button>
    {/if}
    {#if panel === 'seat'}<AiTabs />{:else}<h2>{title}</h2>{/if}
    {#if !parent}
      <button title="返回对局" aria-label={panel === 'seat' ? '返回棋谱' : '关闭'}
        onclick={() => params.closePanel()}><Icon name="close" size={20}/></button>
    {/if}
  </header>
  {#if panel === 'seat'}
    {@render children()}
  {:else}
    {@render toolbar?.()}
    <PanelBody {topic} bind:body {remember} {children}/>
    {@render actions?.()}
  {/if}
</section>

<style>
  .drawer {
    position: absolute; inset: 0; overflow: hidden; display: flex; flex-direction: column; outline: 0;
    container-type: inline-size;
    background: var(--surface); border-radius: 0 0 calc(var(--r-lg) - 1px) calc(var(--r-lg) - 1px);
    z-index: var(--z-drawer);
  }
  header, .backdrop { display: none; }
  header { flex: none; align-items: center; justify-content: space-between; padding: 8px var(--panel-x); border-bottom: 1px solid var(--line); }
  .seat header { display: flex; gap: 8px; }
  h2 { font-size: 16px; margin: 0; }
  header button { flex: none; display: grid; place-items: center; width: 34px; height: 34px; background: none; border: 0; padding: 0; color: var(--fg-2); }
  header button:hover:not(:disabled) { color: var(--accent-strong); background: var(--accent-soft); }
  header button:last-child { margin-right: -6px; }
  .back { margin-left: -6px; }
  @media (max-width: 740px), (max-aspect-ratio: 1/1), (max-height: 560px) {
    .backdrop, .backdrop:hover:not(:disabled) {
      display: block; position: fixed; inset: var(--topbar-h) 0 0; z-index: var(--z-drawer);
      border: 0; border-radius: 0; background: var(--scrim); animation: appear var(--dur) var(--ease);
    }
    header { display: flex; }
    .drawer {
      position: fixed; inset: var(--topbar-h) 0 0; width: min(100%, 620px); margin: auto;
      border-radius: 0; padding-bottom: env(safe-area-inset-bottom); box-shadow: var(--shadow-2);
    }
  }
  @media (min-width: 760px) and (max-aspect-ratio: 1/1) {
    .drawer.rules { width: min(52vw, 580px); margin-right: max(0px, (100vw - 1040px) / 2); }
  }
  @media (min-width: 741px) and (max-height: 560px) {
    .backdrop, .backdrop:hover:not(:disabled) { inset: 0; }
    .drawer { inset: 0 0 0 auto; width: min(55vw, 460px); }
  }
  @media (max-height: 480px) {
    .drawer, .backdrop, .backdrop:hover:not(:disabled) { top: 0; }
    header { padding-block: 4px; }
  }
  @media (max-height: 360px) {
    .drawer { overflow-y: auto; overscroll-behavior: contain; }
  }
</style>
