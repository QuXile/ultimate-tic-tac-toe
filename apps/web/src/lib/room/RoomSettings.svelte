<script lang="ts">
  import { ROOM_SETTINGS } from '@uttt/core';
  import { game } from '../game.svelte';
  import AppFields from '../settings/AppFields.svelte';

  let { joining = false }: { joining?: boolean } = $props();
</script>

<AppFields title={joining ? '我开房时的联机设置' : '联机设置'} defs={ROOM_SETTINGS}
  note={game.shared ? undefined : joining ? '加入朋友的房间后，使用对方的设置。' : '开放自己的房间时生效，私人对战不受影响。'}/>
