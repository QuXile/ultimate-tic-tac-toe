<script lang="ts">
  import type { Player } from '@uttt/core';
  import { game } from '../game.svelte';
  import Icon from '../Icon.svelte';
  import { params } from '../params.svelte';
  import { playerName } from '../settings/format';
  import { seatCopy } from './seatCopy';

  let { source }: { source: Player } = $props();
  const target = $derived(source === 0 ? 1 : 0);
  const label = $derived(playerName(target));
  const plan = $derived(seatCopy(game.seats[source]!.seat, game.seats[target]!.seat, game.seatModels));

  function copy() {
    if (!plan || plan.same || game.seatAccess.disabled) return;
    const { seat, trial } = plan;
    const apply = () => game.setSeat(target, seat, () => params.notice(label + '已采用 ' + game.seatLabel(target, seat)));
    if (!trial) return apply();
    params.ask({
      title: '为' + label + '试用此模型？',
      message: '「' + trial + '」在当前规则下尚未验证。确认后将复制全部棋手参数。',
      confirmLabel: '确认试用', run: apply,
    });
  }
</script>

<button class="minor" disabled={game.seatAccess.disabled || !plan || plan.same} onclick={copy}
  title={!plan ? '请先选择可用的算法' : plan.same ? '双方设置已相同' : '复制当前算法与全部参数，包括搜索记录开关'}>
  <Icon name={plan?.same ? 'check' : 'copy'} size={15}/>复制到{label}
</button>
