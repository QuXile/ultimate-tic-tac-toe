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
  const parent = $derived(params.editorParent === 'rules' ? '规则' : params.editorParent === 'settings' ? '设置'
    : params.editorParent === 'analysis' ? '分析' : params.editorParent === 'saves' ? '存档' : null);
  const exitLabel = $derived(parent ? '返回' + parent : panel === 'seat' ? '返回对局' : '关闭');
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
<button class="backdrop" tabindex="-1" aria-label={parent ? '收起设置，' + exitLabel : '返回棋盘'} onclick={() => params.back()}></button>
<section class={['drawer', { seat: panel === 'seat', rules: panel === 'rules' || params.editorParent === 'rules' }]} bind:this={page} tabindex="-1" aria-label={title}>
  <header>
    {#if panel === 'seat'}<AiTabs />{:else}<h2>{title}</h2>{/if}
    <button title={exitLabel} aria-label={exitLabel} onclick={() => params.back()}>
      <Icon name="close" size={20}/>
    </button>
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
    animation: panel-in var(--reveal) var(--settle);
  }
  header, .backdrop { display: none; }
  header { flex: none; align-items: center; justify-content: space-between; padding: 8px var(--panel-x); border-bottom: 1px solid var(--line); }
  .seat header { display: flex; gap: 8px; }
  h2 { font-size: 16px; margin: 0; }
  header button { flex: none; display: grid; place-items: center; width: 34px; height: 34px; background: none; border: 0; margin-right: -6px; padding: 0; color: var(--fg-2); }
  header button:hover:not(:disabled) { color: var(--accent-strong); background: var(--accent-soft); }
  @media (max-width: 740px), (max-aspect-ratio: 1/1), (max-height: 560px) {
    .backdrop, .backdrop:hover:not(:disabled) {
      display: block; position: fixed; inset: var(--topbar-h) 0 0; z-index: var(--z-drawer);
      border: 0; border-radius: 0; background: var(--scrim); animation: appear var(--dur) var(--ease);
    }
    header { display: flex; }
    .drawer {
      position: fixed; inset: var(--topbar-h) 0 0; width: min(100%, 620px); margin: auto;
      animation: appear var(--dur) var(--ease);
      border-radius: 0; padding-bottom: env(safe-area-inset-bottom); box-shadow: var(--shadow-2);
    }
  }
  @media (min-width: 760px) and (max-aspect-ratio: 1/1) {
    .drawer.rules { width: min(52vw, 580px); margin-right: max(0px, (100vw - 1040px) / 2); }
  }
  @media (min-width: 741px) and (max-height: 560px) {
    .drawer { left: auto; width: min(55vw, 460px); }
  }
  @media (max-height: 480px) {
    header { padding-block: 4px; }
  }
  @media (max-height: 400px) {
    .drawer { overflow-y: auto; overscroll-behavior: contain; }
  }
</style>
