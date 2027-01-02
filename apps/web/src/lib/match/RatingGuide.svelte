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
        <h4>特殊</h4>
        <div class="line"><RatingMark grade="critical" size={18}/>关键着<span>计入首选</span></div>
        <p>本轮和两次复核均领先至少 {mistake} 分。</p>
        <div class="line"><RatingMark grade="brilliant" size={18}/>妙手<span>计入首选</span></div>
        <p>初看落后至少 {mistake} 分，复查成为关键着。</p>
        <div class="line"><RatingMark grade="trap" size={18}/>陷阱<span>计入失误</span></div>
        <p>初看距最高分不超过 {imprecise} 分，两次复核均落后本轮首选至少 {mistake} 分。</p>
        <div class="line"><RatingMark grade="trapSevere" size={18}/>严重陷阱<span>计入严重失误</span></div>
        <p>陷阱且本轮损失 ≥ {blunder} 分。</p>
        <div class="line"><RatingMark grade="blind" size={18}/>AI 盲点<span>标记可关闭</span></div>
        <p>AI 首选已证有损失。只换标记，评级和统计不变。</p>
      </section>
      <section>
        <h4>未评级<small>不计入 AI 评级统计</small></h4>
        <div class="pair">
          {#each ['forced', 'symmetric', 'flat'] as const as grade}
            <div class="line"><RatingMark {grade} size={18}/>{aiLabel(grade)}</div>
          {/each}
          <div class="line"><MissingMark size={18}/>估分未完成</div>
        </div>
        <p>旋转或镜像后局面相同即对称等价。</p>
      </section>
      <section>
        <h4>估分与损失<small>按落子方计算</small></h4>
        <dl>
          <dt>AI 估分</dt><dd>胜率 + 和率 ÷ 2，满分 100</dd>
          <dt>AI 损失</dt><dd>同轮最高估分 − 本着估分</dd>
        </dl>
        <p>求解结果可修正胜率，AI 估分保持独立。</p>
        <p>初看用浅层模拟或网络预测。复核取两组 MCTS 模拟，或网络引导搜索的半程和本轮读数。</p>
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
        <h4>候选记法<small>含本手</small></h4>
        <dl>
          <dt>W、D、L</dt><dd>落子方必胜、必和、必负</dd>
          <dt>W/D、D/L</dt><dd>胜或和、和或负</dd>
          <dt>W?、D?、L?</dt><dd>结果已证，步数未知</dd>
          <dt>W5 / L24</dt><dd>落子方 5 步胜 / 24 步负</dd>
          <dt>D8</dt><dd>8 步和</dd>
          <dt>D4/8</dt><dd>仅 4 步、8 步可保和</dd>
          <dt>D×n</dt><dd>保和步数有多种，未查全</dd>
          <dt>D×4</dt><dd>保和步数共 4 种，已查全</dd>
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
        <p>只标已证优势，并列同标。全部必负才标最长抵抗。</p>
      </section>
      <section>
        <h4>证明与界限</h4>
        <p>实底为确定结果，描边为已证界限。棋谱从落子后计算剩余步数。</p>
      </section>
    {/snippet}
  </DetailColumns>

  <div class="board">
    <h4>棋盘标记</h4>
    <div class="samples">
      <div class="line"><i class="suggestion" aria-hidden="true"></i>建议</div>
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
    <p>棋盘上排、棋谱左侧是 AI 估计，下排、右侧是求解结果。</p>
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
  .suggestion { background: var(--suggestion-glow); }
  .actual { background: var(--cell-last-bg); border: 2px solid var(--cell-last-ring); }
  .compared { background: var(--accent-soft); border: 2px solid var(--accent); }
  @container (max-width: 500px) {
    .board { grid-template-columns: 1fr; }
    .samples { grid-template-columns: 1fr 1fr; row-gap: 3px; }
  }
</style>
