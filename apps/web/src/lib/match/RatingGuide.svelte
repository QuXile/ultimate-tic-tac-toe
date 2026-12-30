<script lang="ts">
  import { GRADE_NAMES, LOSS_LIMITS, type Grade } from '@uttt/core';
  import RatingMark from './RatingMark.svelte';

  const [good, inaccurate, mistake, severe] = LOSS_LIMITS;
  const legend: [Grade | 'brilliant', string][] = [
    ['best', '0 分'], ['excellent', '不到 ' + good + ' 分'], ['good', good + ' 至 ' + inaccurate + ' 分'],
    ['inaccuracy', inaccurate + ' 至 ' + mistake + ' 分'], ['mistake', mistake + ' 至 ' + severe + ' 分'],
    ['blunder', severe + ' 分起'], ['forced', '仅此一手'], ['equal', '结果相同'], ['unrated', '证据不足'], ['brilliant', '低估后反超'],
  ];
</script>

<div class="legend">
  {#each [legend.slice(0, 5), legend.slice(5)] as group}
    <div>
      <div class="line labels"><span>评级</span><span>估计</span><span>已证</span><span>判定</span></div>
      {#each group as [name, description]}
        {const brilliant = $derived(name === 'brilliant')}
        {const grade = $derived(name === 'brilliant' ? 'best' : name)}
        <div class="line">
          <span>{brilliant ? '妙手' : GRADE_NAMES[grade]}</span>
          {#each [false, true] as exact}
            {#if exact ? ['best', 'blunder', 'forced', 'equal'].includes(grade) : grade !== 'forced' && grade !== 'equal'}
              <RatingMark {grade} {exact} {brilliant} size={19}/>
            {:else}
              <span class="na">—</span>
            {/if}
          {/each}
          <span>{description}</span>
        </div>
      {/each}
    </div>
  {/each}
</div>
<div class="symbols">
  <RatingMark grade="best" exact tempo="fastest" size={18}/><span>最快胜</span>
  <RatingMark grade="equal" exact tempo="longest" size={18}/><span>最长抵抗</span>
  <RatingMark grade="best" exact={false} brilliant size={18}/><span>妙手</span>
</div>
<dl>
  <dt>评级</dt>
  <dd>实底表示评级已证，具体胜负或损失仍可能未定。虚线表示估计，虚线减号表示证据不足。所有着法对称等价也能证明同结果。图例中的横线表示该组合不会出现。</dd>
  <dt>损失</dt>
  <dd>胜 100 分，和 50 分，负 0 分。若已有保和着，必负着至少损失 50 分，无论能否取胜，都能确定是严重失误。≥50 表示损失为 50 或 100 分。</dd>
  <dt>估算</dt>
  <dd>≈ 表示按同轮 AI 估分计算的分差。估分按落子方的胜率加上和棋概率的一半计算。强制、同结果和未定不计分。</dd>
  <dt>界限</dt>
  <dd>「至少和」表示不会输，「至多和」表示无法赢。「≤9 步胜」表示对手怎样应对都能在 9 步内取胜。「≥5 步负」表示至少能拖到第 5 步。「5～9 步」只限定最优步数的范围。单写必胜、必和或必负时没有给出距离。</dd>
  <dt>保和</dt>
  <dd>「4 或 8 步和」表示保和路线只有这两种长度。「步数不一」表示已找到多种长度，仍可能有其他走法。选中落点可看详情。</dd>
  <dt>步数</dt>
  <dd>从所选落点算起，每落一子算 1 步。胜方尽快赢，负方尽量拖延。能证明谁更快取胜或抵抗更久时才标皇冠。并列最快或最长的着法一起标记。步数不影响损失。</dd>
  <dt>妙手</dt>
  <dd>钻石标出初看被低估，复查后成为唯一最佳的着法。</dd>
  <dt>反推</dt>
  <dd>在设置中开启「反向更新证明结果」后，本分支后续的证明可以更新前面实着的结果和步数。估分和实战走过的步数不能作为证明。</dd>
</dl>

<style>
  .legend { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
  .line {
    display: grid; align-items: center; justify-items: center; grid-template-columns: 1fr .65fr .65fr 1.25fr;
    height: 31px; border-bottom: 1px solid var(--line); padding-inline: 8px;
  }
  .line > span:first-child { justify-self: start; }
  .line > span:last-child { justify-self: end; color: var(--fg-2); font-size: var(--fs-xs); }
  .labels { font-size: var(--fs-xs); background: var(--surface-2); color: var(--fg-2); }
  .na { color: var(--fg-3); }
  .symbols { margin: 12px 0; display: flex; align-items: center; gap: 5px; }
  .symbols span { margin-right: 10px; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 10px; color: var(--fg-2); font-size: var(--fs-xs); margin: 0 0 16px; }
  dt { font-weight: 600; color: var(--fg); }
  dd { margin: 0; }
  @container (max-width: 575px) { .legend { grid-template-columns: 1fr; gap: 6px; } }
</style>
