<script lang="ts">
  import type { ratingSummary } from '../ai/ratingSummary';
  import { aiLabel, resultNames } from './marks';
  import Icon from '../Icon.svelte';
  import PanelState from '../PanelState.svelte';
  import RatingMark from './RatingMark.svelte';
  import ResultMark from './ResultMark.svelte';

  let { stats, onselect }: { stats: ReturnType<typeof ratingSummary>; onselect: (step: number) => void } = $props();
</script>

{#snippet losses(values: typeof stats.ai)}
  {#if values.count}
    <div class="row num">
      <span>平均损失 <b>{values.average}</b> 分 · {values.count} 步</span>
      {#if values.turn}
        <button class="minor" onclick={() => onselect(values.turn)}>
          最大 {values.highest} 分 · 第 {values.turn} 步<Icon name="arrow" size={13}/>
        </button>
      {:else if values.highest !== '0.0'}
        <span>最大 {values.highest} 分</span>
      {/if}
    </div>
  {/if}
{/snippet}

{#if stats.grades.length}
  <div class="row"><strong>AI 评级</strong><span>共 {stats.ai.count} 步</span></div>
  <div class="groups num">
    {#each stats.grades as { grade, count }}
      <div><RatingMark {grade} size={17}/>{aiLabel(grade)}<b>{count}</b></div>
    {/each}
  </div>
  {#if stats.special.length}
    <div class="tempo">其中
      {#each stats.special as { grade, count }}
        <span><RatingMark {grade} size={17}/>{aiLabel(grade)} {count} 次</span>
      {/each}
    </div>
  {/if}
  {@render losses(stats.ai)}
{/if}
{#if stats.results.length || stats.proof.count}
  <div class="row"><strong>求解结果</strong>
    <span>含界限共 {stats.solvedCount} 步</span>
  </div>
  <div class="groups num">
    {#each stats.results as { result, count }}
      <div><ResultMark {result} size={17}/>{resultNames[result]}<b>{count}</b></div>
    {/each}
  </div>
  {#if stats.fastest || stats.longest}
    <div class="tempo">
      {#if stats.fastest}<span><ResultMark result="win" tempo="fastest" size={17}/>最快胜 {stats.fastest} 次</span>{/if}
      {#if stats.longest}<span><ResultMark result="loss" tempo="longest" size={17}/>最长抵抗 {stats.longest} 次</span>{/if}
    </div>
  {/if}
  {@render losses(stats.proof)}
{/if}
{#if !stats.grades.length && !stats.results.length && !stats.proof.count}<PanelState icon="chart" title="暂无可比较的估分或求解结果" compact/>{/if}

<style>
  .row { display: flex; align-items: center; justify-content: space-between; gap: 2px 6px; flex-wrap: wrap;
    font-size: var(--fs-xs); color: var(--fg-2); margin: 8px 0 6px; }
  .row strong, .row b { color: var(--fg); }
  .groups { display: flex; flex-wrap: wrap; gap: 5px 8px; }
  .groups div { background: var(--surface-2); padding: 5px 8px; border-radius: var(--r-sm); display: flex;
    align-items: center; gap: 6px; font-size: var(--fs-xs); flex: 1 0 116px; min-width: max-content; }
  .groups:has(> :nth-child(4):last-child) div { flex-basis: calc(50% - 4px); }
  .groups b { margin-left: auto; }
  .tempo, .tempo span { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
  .tempo { margin-top: 9px; gap: 8px 18px; font-size: var(--fs-xs); color: var(--fg-2); }
  .minor { font-size: inherit; gap: 3px; padding: 4px; }
</style>
