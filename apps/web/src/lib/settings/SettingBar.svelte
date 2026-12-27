<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../Icon.svelte';
  import SettingAccess from './SettingAccess.svelte';

  let { scope = '仅在本机生效', reading = false, disabled = false, onreset, help }: {
    scope?: string; reading?: boolean; disabled?: boolean; onreset: () => void; help?: Snippet;
  } = $props();
</script>

<div class="section-head">
  <SettingAccess locked={reading} label={scope}/>
  {@render help?.()}
  {#if !reading}
    <button class="minor" type="button" {disabled} title="只恢复这一组设置" onclick={onreset}>
      <Icon name="reset" size={14}/>恢复默认
    </button>
  {/if}
</div>
