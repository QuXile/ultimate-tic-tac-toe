<script lang="ts">
  import type { Snippet } from 'svelte';
  import { modal } from './dialog';
  import Icon from './Icon.svelte';

  let { title, subtitle, selected, close, compact = false, busy = false, tools, filters, list, children, footer }: {
    title: string; subtitle: string; selected?: string; compact?: boolean; close: () => void; busy?: boolean;
    tools?: Snippet; filters?: Snippet; list: Snippet; children: Snippet; footer: Snippet;
  } = $props();

  const heading = $props.id();
  let article: HTMLElement;
  let nav = $state<HTMLElement>();
  $effect(() => {
    article.scrollTop = 0;
    if (selected) nav?.querySelector('.entry[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
</script>

<dialog class={{ compact, filtered: !!filters }} {@attach modal(close)} oncancel={e => { e.preventDefault(); close(); }} aria-labelledby={heading}>
  <header>
    <div><h2 id={heading}>{title}</h2><p>{subtitle}</p></div>
    <button class="minor close" aria-label={'关闭' + title} disabled={busy} onclick={close}><Icon name="close" size={19}/></button>
    {#if !compact}{@render tools?.()}{/if}
  </header>
  <div class="filters">{#if !compact}{@render filters?.()}{/if}</div>
  <div class="content">
    {#if !compact}<nav bind:this={nav} aria-label={title + '列表'}>{@render list()}</nav>{/if}
    <article aria-live="polite" bind:this={article}>{@render children()}</article>
  </div>
  <footer>{@render footer()}</footer>
</dialog>

<style>
  dialog { width: 776px; height: min(648px, 90dvh); padding: 0; overflow: hidden; }
  dialog[open] { display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; }
  header, footer, nav :global(.entry span), dialog :global(button) { display: flex; align-items: center; gap: 8px; }
  header, footer { justify-content: space-between; padding: 16px 22px; }
  header { border-bottom: 1px solid var(--line); }
  header p { margin: 2px 0 0; font-size: 13px; line-height: 1.65; color: var(--fg-2); overflow-wrap: anywhere; }
  .close { order: 2; flex: none; }
  footer { border-top: 1px solid var(--line); padding-block: 12px; font-size: 13px; }
  footer > :global(span) { flex: 1; }
  footer :global(button) { white-space: nowrap; }
  dialog :global(button) { justify-content: center; }
  .content { display: grid; min-height: 0; grid-template-columns: min(224px, 34vw) minmax(0, 1fr); }
  nav, article { overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
  nav { padding: 12px; scroll-padding: 12px; background: var(--surface-2); border-right: 1px solid var(--line); }
  nav :global(section) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  nav :global(section + section) { margin-top: 12px; border-top: 1px solid var(--line); padding-top: 10px; }
  nav :global(h3) { display: flex; align-items: center; gap: 6px; grid-column: 1 / -1; margin: 2px 12px 4px; font-size: 13px; font-weight: 600; color: var(--fg-2); }
  nav :global(h3 span) { color: var(--fg-3); font-weight: 400; }
  nav :global(.entry) { display: block; min-width: 0; padding: 7px 12px; text-align: left; border-color: transparent; background: none; }
  nav :global(.entry[aria-pressed=false]:hover:enabled) { background: var(--surface); }
  nav :global(.entry strong) { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 600; }
  nav :global(.entry span) { justify-content: space-between; color: var(--fg-2); font-size: 12px; margin-top: 3px; }
  nav :global(.entry[aria-pressed=true]) { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-strong); }
  nav :global(.unavailable[aria-pressed=true]) { background: var(--surface); border-color: var(--line-strong); color: var(--fg); }
  article { padding: 22px 24px; }
  article :global(.detail) { animation: panel-in var(--dur) var(--ease); }
  article :global(h3) { margin: 0; font-size: 18px; overflow-wrap: anywhere; }
  article :global(p) { color: var(--fg-2); margin: 8px 0 0; font-size: 14px; line-height: 1.65; overflow-wrap: anywhere; }
  article :global(dl) { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 10px 20px; margin: 15px 0 0; border-top: 1px solid var(--line); padding-top: 14px; font-size: 13px; line-height: 1.65; }
  article :global(dt) { color: var(--fg-3); }
  article :global(dd) { margin: 0; overflow-wrap: anywhere; }
  dialog.filtered { height: min(748px, 90dvh); }
  dialog.compact { width: 520px; height: fit-content; }
  .compact .content { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
  @media (max-width: 650px) {
    dialog:not(.compact) { height: 92dvh; max-height: 92dvh; }
    header, footer, article { padding: 12px 14px; }
    nav :global(.entry) { padding: 6px 8px; font-size: 13px; }
    nav :global(.entry span) { margin-top: 3px; gap: 2px; }
    header { display: grid; grid-template-columns: 1fr auto auto; gap: 2px 4px; }
    header > div { display: contents; }
    .close { grid-column: 3; }
    header p { grid-area: 2 / 1 / 3 / -1; margin: 0; font-size: 12px; }
    header h2 { font-size: 16px; }
    article :global(dl) { gap: 8px 12px; }
  }
  @media (max-width: 499px), (max-width: 650px) and (min-height: 501px) {
    .content { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
    nav { height: min(25dvh, 187px); padding: 8px 10px; scroll-padding: 8px; border-right: none; border-bottom: 1px solid var(--line); }
    nav :global(section) { grid-template-columns: repeat(auto-fit, minmax(min(136px, 48%), 1fr)); }
    nav :global(section + section) { margin-top: 6px; padding-top: 6px; }
    nav :global(h3) { margin: 0 8px; font-size: 12px; }
  }
  @media (max-height: 490px) {
    dialog:not(.compact) { height: 96dvh; max-height: 96dvh; }
    header, footer { padding-block: 6px; }
    article { padding: 12px 14px; }
  }
</style>
