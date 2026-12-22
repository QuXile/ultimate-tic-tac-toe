<script lang="ts">
  import type { ModelSet } from '../../models/catalog';

  let { label, choices, active, models, disabled = false, onselect }: {
    label: string;
    choices: readonly { id: string; name: string; description?: string }[];
    active: string;
    models: ModelSet;
    disabled?: boolean;
    onselect: (id: string) => void;
  } = $props();
  const index = $derived(choices.findIndex(item => item.id === active));
  const row = $derived(Math.floor(index / 3));
  const reason = $derived(models.available.length ? '' : models.unsupported.length
    ? '已有模型均不支持当前规则' : '此版本未包含神经网络模型');
</script>

<div class={['choice segments', { five: choices.length === 5 }]} role="group" aria-label={label}
  style:--slot={index % 3} style:--count={Math.min(3, choices.length - row * 3)}
  style:--row={row} style:--rows={Math.ceil(choices.length / 3)}>
  {#each choices as item (item.id)}
    {const unavailable = $derived(item.id === 'gnn' && reason)}
    <button disabled={disabled || !!unavailable} aria-pressed={item.id === active} title={unavailable || item.description}
      onclick={() => active !== item.id && onselect(item.id)}>
      {item.name}
      {#if unavailable}<small>无可用模型</small>{/if}
    </button>
  {/each}
</div>

<style>
  .choice { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); grid-auto-rows: 1fr; }
  .five::before { transition-property: transform, width; }
  .choice button { grid-column: span 2; flex-direction: column; gap: 0; min-height: 40px; line-height: 1.25; }
  .choice.five button:nth-last-child(-n+2) { grid-column: span 3; }
  .choice button:has(small) { opacity: 1; color: var(--fg-3); font-weight: 450; }
  .choice small { font-size: 11px; }
</style>
