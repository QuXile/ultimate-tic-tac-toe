<script lang="ts">
  import { LOSS_LIMITS } from '@uttt/core';
  import DetailColumns from '../DetailColumns.svelte';
  import { aiGrades, aiLabel, resultKinds, resultNames } from './marks';
  import RatingMark from './RatingMark.svelte';
  import ResultMark from './ResultMark.svelte';
  import MissingMark from './MissingMark.svelte';

  const [imprecise, mistake, blunder] = LOSS_LIMITS;
  const labels = {
    best: '损失 = 0', good: '0 ＜ 损失 ＜ ' + imprecise,
    inaccuracy: imprecise + ' ≤ 损失 ＜ ' + mistake,
    mistake: mistake + ' ≤ 损失 ＜ ' + blunder, blunder: '损失 ≥ ' + blunder,
  };
  const scores = { win: '100', lower: '≥ 50', draw: '50', upper: '≤ 50', loss: '0' };
</script>

<div class="guide num">
  <DetailColumns leftLabel="AI 估计" rightLabel="精确求解">
    {#snippet left()}
      <section>
        <h3>AI 估计<small>方形标记 · 损失分</small></h3>
        {#each aiGrades as grade}
          <div class="line"><RatingMark {grade} size={18}/>{aiLabel(grade)}<span>{labels[grade]}</span></div>
        {/each}
      </section>
      <section>
        <h4>特殊首选<small>计入首选</small></h4>
        <div class="line"><RatingMark grade="critical" size={18}/>关键着</div>
        <p>本轮及两次复核均领先其他落点至少 10 分。</p>
        <div class="line"><RatingMark grade="brilliant" size={18}/>妙手</div>
        <p>初看明显落后，复查反超且通过基准校验。</p>
      </section>
      <section>
        <h4>未评级<small>不计入 AI 评级统计</small></h4>
        <div class="pair">
          {#each ['forced', 'symmetric', 'flat'] as const as grade}
            <div class="line"><RatingMark {grade} size={18}/>{aiLabel(grade)}</div>
          {/each}
          <div class="line"><MissingMark size={18}/>估分未完成</div>
        </div>
        <p>对称等价指各着局面经旋转或镜像后相同。</p>
      </section>
      <section>
        <h4>估分与损失<small>按落子方计算</small></h4>
        <dl>
          <dt>AI 估分</dt><dd>胜率 + 和率 ÷ 2，满分 100</dd>
          <dt>AI 损失</dt><dd>同轮最高估分 − 本着估分</dd>
        </dl>
        <p>求解结果可修正胜率，AI 估分保持独立。</p>
      </section>
    {/snippet}
    {#snippet right()}
      <section>
        <h3>精确求解<small>圆形标记 · 得分</small></h3>
        {#each resultKinds as result}
          <div class="line"><ResultMark {result} size={18}/>{resultNames[result]}<span>{scores[result]}</span></div>
        {/each}
      </section>
      <section>
        <h4>候选记法<small>含本手，每落一子算一步</small></h4>
        <dl>
          <dt>W / D / L</dt><dd>落子方必胜、必和、必负，只看结果</dd>
          <dt>W? / D? / L?</dt><dd>结果已证，步数尚未确定</dd>
          <dt>W5 / L24</dt><dd>落子方 5 步胜 / 24 步负</dd>
          <dt>D8</dt><dd>8 步和</dd>
          <dt>D4/8</dt><dd>保和只有 4 步、8 步两种长度</dd>
          <dt>D·多种</dt><dd>保和步数不唯一，尚未查全</dd>
          <dt>D·4种</dt><dd>已查全 4 种长度，详见着法对比</dd>
          <dt>L33~48</dt><dd>必负，步数在 33 到 48 之间</dd>
          <dt>W≤12</dt><dd>最多 12 步取胜</dd>
          <dt>L≥18</dt><dd>至少能抵抗到第 18 步</dd>
        </dl>
      </section>
      <section>
        <h4>最佳步数<small>步数不影响损失</small></h4>
        <div class="pair">
          <div class="line"><ResultMark result="win" tempo="fastest" size={18}/>最快胜</div>
          <div class="line"><ResultMark result="loss" tempo="longest" size={18}/>最长抵抗</div>
        </div>
        <p>全部必负时才标最长抵抗。只标已证的步数优势，并列时一起标。</p>
      </section>
      <section>
        <h4>证明与界限</h4>
        <p>实底表示结果确定，描边表示已证界限。候选 L24 落下后，棋谱在胜方一侧显示 W23。保和步数查全后才逐个列出。</p>
      </section>
    {/snippet}
  </DetailColumns>

  <div class="board">
    <h4>棋盘标记</h4>
    <div class="samples">
      <div class="line"><i class="suggestion" aria-hidden="true"></i>唯一建议</div>
      <div class="line"><i class="actual" aria-hidden="true"></i>实着</div>
      <div class="line"><i class="compared" aria-hidden="true"></i>对照落点</div>
      <div class="line">
        <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
          <path d="M8 1V21M14 1V21M1 8H21M1 14H21" stroke="var(--line-strong)"/>
          <rect x="1" y="1" width="20" height="20" rx="2" fill="var(--mark-0)" fill-opacity=".05"
            stroke="var(--mark-0)" stroke-width="1.8" stroke-dasharray="4.3 2.1"/>
        </svg>
        对手目标宫
      </div>
    </div>
    <p>双标并列时，左侧是 AI 估计，右侧是求解结果。</p>
  </div>
</div>

<style>
  .guide { container-type: inline-size; font-size: var(--fs-xs); }
  h3, h4, .line { display: flex; align-items: center; gap: 7px; }
  h3, h4 { margin: 0 0 3px; font-size: var(--fs-sm); color: var(--fg); }
  h3 { font-size: var(--fs-md); border-bottom: 1px solid var(--line); padding-bottom: 5px; }
  section + section { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--line); }
  .line { min-height: 24px; }
  .line span, small { margin-left: auto; font-size: var(--fs-xs); font-weight: 400; color: var(--fg-2); }
  small { text-align: right; }
  p, dd { color: var(--fg-2); line-height: 1.5; margin: 0; }
  p + .line, .pair + p { margin-top: 4px; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 3px 12px; margin: 4px 0; }
  dt { font-weight: 600; }
  .pair, .samples { display: grid; grid-template-columns: 1fr 1fr; gap: 0 8px; }
  .board {
    display: grid; grid-template-columns: auto 1fr; gap: 7px 20px; margin-top: 10px;
    padding-top: 10px; border-top: 1px solid var(--line);
  }
  .board h4 { margin: 0; }
  .board p { grid-column: 1 / -1; }
  .samples { grid-template-columns: repeat(4, 1fr); }
  i { width: 22px; height: 22px; border-radius: 3px; flex: none; }
  .suggestion { background: var(--suggestion-glow) var(--surface-2); }
  .actual { background: var(--cell-last-bg); border: 2px solid var(--cell-last-ring); }
  .compared { background: var(--accent-soft); border: 2px solid var(--accent); }
  @container (max-width: 500px) {
    .board { grid-template-columns: 1fr; }
    .samples { grid-template-columns: 1fr 1fr; row-gap: 3px; }
  }
</style>
