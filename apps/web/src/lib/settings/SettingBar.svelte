<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../Icon.svelte';
  import SettingAccess from './SettingAccess.svelte';

  let { group, scope, reading = false, disabled = false, onreset, help }: {
    group?: string;
    scope?: string; reading?: boolean; disabled?: boolean; onreset: () => void; help?: Snippet;
  } = $props();
</script>

<div class="section-head">
  {#if group}
    <h3 class="block-title">{group}</h3>
  {:else}
    <SettingAccess locked={reading} label={scope ?? '仅在本机生效'}/>
  {/if}
  {@render help?.()}
  {#if group && scope}<SettingAccess locked={reading} label={scope}/>{/if}
  {#if !reading}
    <button class="minor" type="button" {disabled} title="只恢复这一组设置"
      aria-label={group ? group + '恢复默认' : undefined} onclick={onreset}>
      <Icon name="reset" size={14}/>恢复默认
    </button>
  {/if}
</div>
