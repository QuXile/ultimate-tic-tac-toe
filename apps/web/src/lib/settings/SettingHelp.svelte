<script lang="ts">
  import Icon from '../Icon.svelte';
  import SidePage from '../SidePage.svelte';

  let { title, items }: {
    title: string;
    items: readonly (readonly [string, string])[];
  } = $props();
</script>

<div class="help">
  <SidePage title={title + '说明'} icon="help" width={400}>
    {#snippet trigger(props)}
      <button {...props} type="button" class="minor" aria-label="{title}说明" title="{title}说明">
        <Icon name="help" size={16}/>
      </button>
    {/snippet}
    <dl>
      {#each items.filter(([, text]) => text) as [term, text]}
        <dt>{term}</dt>
        <dd>{text}</dd>
      {/each}
    </dl>
  </SidePage>
</div>

<style>
  .help { flex: none; }
  :global(.section-head) > .help:last-child { margin-left: 0; }
  .minor { color: var(--fg-2); padding: 5px; }
  .minor:hover, .minor[aria-expanded=true] { color: var(--accent-strong); background: var(--accent-soft); }
  dl { margin: 0; font-size: var(--fs-sm); text-align: left; }
  dt { font-weight: 650; color: var(--fg); }
  dt:not(:first-child) { margin-top: 14px; }
  dd { margin: 4px 0 0; color: var(--fg-2); line-height: 1.65; font-weight: 400; }
</style>
