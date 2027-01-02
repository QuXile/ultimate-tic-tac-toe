<script lang="ts">
  import { EVALUATIONS, OPENING_SETTINGS, modelIssue, searchPlan, withDefaults, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import { locate } from '../settings/locate';
  import { activeSettings, describeEvaluation } from '../settings/presets';
  import SettingBar from '../settings/SettingBar.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import { choiceSummary } from './library';
  import { openingEvaluation } from './evaluationTarget.svelte';
  import { exploration, methodFields, ratingEngines, ratingIssue } from './ratingSettings';
  import SearchDetails from './SearchDetails.svelte';
  import AiChoice from './AiChoice.svelte';
  import RatingSettings from './RatingSettings.svelte';
  import OpeningSettings from './OpeningSettings.svelte';

  const rows = [
    { target: 'fairness', name: 'fairnessSettings', title: '当前评估', icon: 'balance' },
    { target: 'heatmap', name: 'heatmapSettings', title: '首步热力图', icon: 'board' },
  ] as const;
  const opening = $derived(prefs.appSettings);
  const scope = $derived(game.shared ? '仅本机' : undefined);
  const engine = $derived(prefs.rating['engine'] === 'gnn' ? 'gnn' : 'mcts');
  const key = $derived(String(prefs.rating[engine]));
  const plan = $derived(searchPlan(game.analysisModels.profile, 'mcts', key, true));
  let pending = $state<string | null>(null);
  const unavailable = $derived(ratingIssue(prefs.rating, game.analysisModels));
  const focus = $derived(params.detail?.name);
  const fallback = $derived(unavailable && typeof focus === 'string' && ['automatic', 'automation', 'solver', 'budget'].includes(focus));

  function setOpenings(changes: Settings) {
    for (const { target } of rows) {
      const { enabled } = EVALUATIONS[target];
      if (changes[enabled] && !opening[enabled]) params.openingPaused[target] = false;
    }
    prefs.setAppSettings(changes);
  }

  function summary(id: keyof typeof EVALUATIONS, { blocked, models }: ReturnType<typeof openingEvaluation>) {
    const { enabled, effective, fields, tolerance, search } = EVALUATIONS[id];
    if (!opening[enabled]) return { text: '已关闭' };
    if (blocked) return { text: blocked, warning: game.room.ratesAllowed };
    const values = effective(opening);
    const parts = [params.openingPaused[id] && '已暂停'];
    if (engine === 'gnn') {
      const match = choiceSummary(models, key, id);
      if (match.name !== choiceSummary(game.analysisModels, key, 'rating').name) parts.push(match.name);
    }
    if (id === 'heatmap' && !opening['separateHeatmap']) parts.push('跟随当前评估');
    const direct = engine === 'gnn' && values[search] === 'value';
    parts.push(direct ? '直接预测' : describeEvaluation(activeSettings([...fields[engine], tolerance], values)));
    return { text: parts.filter(Boolean).join(' · ') };
  }
</script>

<section class="block method" aria-label="评估方法" tabindex="-1" {@attach locate(fallback ? focus : 'method')}>
  <SettingBar group="评估方法" {scope}
    disabled={!pending && methodFields.every(field => field.default === prefs.rating[field.key])}
    onreset={() => { pending = null; prefs.setRating(withDefaults(methodFields, {})); }}>
    {#snippet help()}
      <SettingHelp title="评估方法" items={[
        ['适用范围', '分析和建议按本局匹配，公平性调整按规则页匹配。切换算法保留已有证明。'],
        ['经典 MCTS', '均匀随机模拟，不校准概率。'],
        ['探索系数', '仅用于引导搜索。设为 0 时按模型自动选择。'],
      ]}/>
    {/snippet}
  </SettingBar>
  <AiChoice label="评估算法" role="评估" choices={ratingEngines} active={engine}
    models={game.analysisModels} config={game.config} purpose="rating" bind:pending readModel={() => prefs.rating['gnn']}
    onselect={(engine, model) => prefs.setRating(model ? { engine, gnn: model } : { engine })}/>
  {#if !pending && engine === 'mcts'}
    <SearchDetails {plan} scope="局面分析与建议" onmode={mcts => prefs.setRating({ mcts })}/>
  {:else if !pending && !unavailable}
    <SettingsForm bare defs={[exploration]} values={prefs.rating} icons={{ exploration: 'trial' }}
      onapply={changes => prefs.setRating(changes)}/>
  {/if}
  {#if !game.room.ratesAllowed}
    <p class="panel-note">房间已关闭评估。若允许建议，棋盘上只显示灯泡。</p>
  {/if}
</section>
{#if !pending && !unavailable}
  <section class="block"><RatingSettings {engine}/></section>
{/if}
{#if !pending}
  <section class="block">
    <SettingBar group="公平性调整" {scope}
      disabled={OPENING_SETTINGS.every(field => field.default === opening[field.key])}
      onreset={() => setOpenings(withDefaults(OPENING_SETTINGS, {}))}>
      {#snippet help()}
        <SettingHelp title="公平性调整" items={[
          ['当前评估', '只看合法首步。直接预测取先手预计得分最高的起点。'],
          ['首步热力图', '比较全盘，包含受限格。关闭后仍可编辑首步限制。'],
          ['跟随当前评估', '仅共用方式和每步强度。两项可独立开关、设置每批次数和目标误差。'],
        ]}/>
      {/snippet}
    </SettingBar>
    {#each rows as { target, name, title, icon }}
      {const enabled = $derived(EVALUATIONS[target].enabled)}
      {const evaluation = $derived(openingEvaluation(target))}
      {const label = $derived(summary(target, evaluation))}
      <SettingRow {name} {title} {icon} summary={label.text} warning={label.warning}>
        {#snippet quick()}
          <input class="toggle" type="checkbox" aria-label={'开启' + title} checked={!!opening[enabled]}
            onchange={event => setOpenings({ [enabled]: event.currentTarget.checked })}/>
        {/snippet}
        {#if engine === 'gnn' && modelIssue(key, evaluation.models, undefined, target)}
          <button class="minor" onclick={() => params.editAi('rating', 'method')}>选择评估方法</button>
        {:else}
          <OpeningSettings {target} neural={engine === 'gnn'}/>
        {/if}
      </SettingRow>
    {/each}
  </section>
{/if}

<style>
  .method { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
</style>
