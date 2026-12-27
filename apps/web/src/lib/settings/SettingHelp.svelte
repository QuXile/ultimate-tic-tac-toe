<script lang="ts">
  import { modal } from '../dialog';
  import Icon from '../Icon.svelte';

  let { title, items }: {
    title: string;
    items: readonly (readonly [string, string])[];
  } = $props();

  const id = $props.id();
  let open = $state(false);
  const close = () => { open = false; };
</script>

<div class="help">
  <button type="button" class="minor" aria-haspopup="dialog" aria-label="{title}说明" title="{title}说明" onclick={() => open = true}>
    <Icon name="help" size={16}/>
  </button>
  {#if open}
    <dialog {@attach modal(close)} oncancel={close} aria-labelledby={id}>
      <div class="section-head">
        <h2 {id}>{title}说明</h2>
        <button type="button" class="minor" aria-label="关闭说明" onclick={close}><Icon name="close" size={18}/></button>
      </div>
      <dl>
        {#each items as [term, text]}
          <dt>{term}</dt>
          <dd>{text}</dd>
        {/each}
      </dl>
    </dialog>
  {/if}
</div>

<style>
  .help { flex: none; }
  :global(.section-head) > .help:last-child { margin-left: 0; }
  .minor { color: var(--fg-2); padding: 5px; }
  .minor:hover { color: var(--accent-strong); }
  dialog { width: 424px; overscroll-behavior: contain; }
  dl { margin: 0; font-size: var(--fs-sm); }
  dt { margin-top: 14px; font-weight: 650; }
  dd { margin: 4px 0 0; color: var(--fg-2); line-height: 1.65; }
</style>
