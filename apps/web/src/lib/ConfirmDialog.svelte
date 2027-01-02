<script lang="ts">
  import { params } from './params.svelte';
  import { modal } from './dialog';
  import Mark from './Mark.svelte';

  const request = $derived(params.confirm);
  const close = () => params.cancel();
</script>

{#if request}
  <dialog {@attach modal(close)} oncancel={close}
    aria-labelledby="confirm-title" aria-describedby="confirm-message">
    <h2 id="confirm-title">{#if request.player !== undefined}<Mark inline player={request.player}/> {/if}{request.title}</h2>
    <div id="confirm-message">
      {#each request.message.split('\n') as line}
        {#if line.trim()}<p>{line}</p>{/if}
      {/each}
    </div>
    <footer class={{ choice: !!request.alt }}>
      <button onclick={close}>取消</button>
      {#if request.alt}
        <button class={{ danger: request.alt.danger }} onclick={() => params.acceptAlt()}>{request.alt.label}</button>
      {/if}
      <button class={['accent', { erase: request.severity === 'error', warning: request.severity === 'warning' }]} onclick={() => params.accept()}>{request.confirmLabel}</button>
    </footer>
  </dialog>
{/if}

<style>
  dialog { width: 445px; }
  div { margin-block: 14px 22px; color: var(--fg-2); overflow-wrap: anywhere; }
  p { margin: 6px 0; }
  footer { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
  button { font-size: var(--fs-sm); min-height: 38px; }
  .erase { --action-ink: var(--danger); --action-bg: var(--danger-soft); }
  .warning { --action-ink: var(--warn); --action-bg: var(--warn-soft); }
  @media (max-width: 390px) {
    footer.choice { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    footer.choice button { padding-inline: 5px; }
    footer.choice .accent { grid-column: 1 / -1; }
  }
</style>
