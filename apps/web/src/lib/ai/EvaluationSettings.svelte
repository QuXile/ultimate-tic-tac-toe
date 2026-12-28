<script module lang="ts">
  export const sections = [
    { id: 'rating', title: '局面分析' },
    { id: 'fairness', title: '公平性' },
    { id: 'heatmap', title: '首步热力图' },
  ] as const;
</script>

<script lang="ts">
  import { EVALUATIONS, ruleName, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params, type EvaluationTarget } from '../params.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import PanelBody from '../PanelBody.svelte';
  import SettingBar from '../settings/SettingBar.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import { choiceSummary } from './library';
  import { ratingEngines } from './ratingSettings';
  import AiChoice from './AiChoice.svelte';
  import RatingSettings from './RatingSettings.svelte';
  import OpeningSettings from './OpeningSettings.svelte';

  let { target }: { target: EvaluationTarget } = $props();
  let pending = $state<string | null>(null);
  const title = $derived(sections.find(section => section.id === target)!.title);
  const profile = $derived(target === 'rating' ? null : EVALUATIONS[target]);
  const raw = $derived(profile ? prefs.appSettings : prefs.rating);
  const engine = $derived(raw[profile?.engine ?? 'engine'] === 'gnn' ? 'gnn' : 'mcts');
  const models = $derived(modelsFor(target));
  const config = $derived(configFor(target));
  const key = $derived(String(raw[keyOf(target, engine)]));
  const current = $derived(choiceSummary(engine, models, key, target));
  const active = $derived(profile && !!raw[profile.enabled]);

  function modelsFor(id: EvaluationTarget) {
    return id === 'heatmap' ? game.heatmapModels : id === 'fairness' ? game.fairnessModels : game.analysisModels;
  }

  function configFor(id: EvaluationTarget) {
    return id === 'heatmap' ? game.heatmapConfig : id === 'fairness' ? game.fairnessConfig : game.config;
  }

  function keyOf(id: EvaluationTarget, kind: string) {
    return id === 'rating' ? kind : kind === 'gnn' ? EVALUATIONS[id].model : EVALUATIONS[id].strategy;
  }

  function apply(id: EvaluationTarget, kind: string, value: string) {
    const patch: Settings = {
      [id === 'rating' ? 'engine' : EVALUATIONS[id].engine]: kind,
      [keyOf(id, kind)]: value,
    };
    if (id === 'rating') prefs.setRating(patch);
    else prefs.setAppSettings(patch);
  }

  function copyTo(id: EvaluationTarget) {
    const to = id === 'rating' ? prefs.rating : prefs.appSettings;
    const issue = !configFor(id) ? '请先修正目标规则' : current.issue || choiceSummary(engine, modelsFor(id), key, id).issue;
    const same = to[id === 'rating' ? 'engine' : EVALUATIONS[id].engine] === engine && to[keyOf(id, engine)] === key;
    return { issue, same };
  }
</script>

<PanelBody topic={target}>
  <section class="block">
    <div class="section-head">
      <h3 class="block-title"><Icon name={target === 'rating' ? 'chart' : target === 'fairness' ? 'balance' : 'board'}/>{title}</h3>
      {#if game.shared}<SettingAccess label="仅本机"/>{/if}
      {#if profile}
        <input class="toggle" type="checkbox" aria-label="开启{title}" checked={active}
          onchange={event => prefs.setAppSettings({ [profile!.enabled]: event.currentTarget.checked })}/>
      {/if}
    </div>
    <p class="section-note">
      {#if target === 'rating'}
        胜率、落子建议和着法评级共用一次分析。棋手独立思考。
      {:else}
        {config ? ruleName((game.fairnessConfig ?? config).settings, prefs.presets['rules']) + ' · ' + config.settings['cols'] + ' × ' + config.settings['rows'] : '请先修正规则设置'}。
        {target === 'heatmap' ? '比较全部首步落点，首步限制只影响可选标记。' : '只评估当前规则允许的首步落点。'}
      {/if}
    </p>
    {#if !game.room.ratesAllowed}
      <p class="panel-note">房间已关闭评估。{target === 'rating' ? '若允许建议，棋盘上只显示灯泡。' : '可预先调整本机设置。'}</p>
    {/if}
    <SettingRow name="method" title="分析方法" icon="adjust" warning={!!current.issue}
      summary={current.issue || (engine === 'gnn' ? '神经网络' : 'MCTS') + (key === 'auto' ? ' · 自动 · ' : ' · ') + current.name}>
      <SettingBar disabled={!pending && engine === 'mcts' && key === 'auto'}
        onreset={() => { pending = null; apply(target, 'mcts', 'auto'); }}/>
      <AiChoice label={title + '算法'} role={title} choices={ratingEngines} active={engine}
        {models} {config} purpose={target} bind:pending read={id => raw[keyOf(target, id)]}
        onselect={(id, keys) => apply(target, id, String(keys[id === 'gnn' ? 'model' : 'strategy']))}/>
      <p class="section-note">{engine === 'mcts' ? 'MCTS 通过模拟后续对局来估算结果。自动匹配优先使用已验证的策略，其他规则采用经典 MCTS。'
        : '模型预测胜、和、负概率。纯价值模型与双头模型都可以使用，单次预测无法证明胜负。'}</p>
      <p class="tone-note">选择方法只影响{title}。复制时只带上算法和策略或模型，自动匹配随目标规则更新，计算量和显示选项不变。</p>
    </SettingRow>
    {#if target === 'rating'}
      <RatingSettings {engine}/>
    {:else}
      <OpeningSettings {target} neural={engine === 'gnn'}/>
    {/if}
  </section>
</PanelBody>
<footer class="page-actions copies">
  <span title="只复制算法和策略或模型"><Icon name="copy" size={16}/>复制到</span>
  {#each sections.filter(item => item.id !== target) as item}
    {const copy = $derived(copyTo(item.id))}
    <button class={{ matched: copy.same }} disabled={copy.same || !!copy.issue || !!pending || !config}
      aria-label={'复制到' + item.title} title={copy.issue || (copy.same ? '分析方法已相同' : '只复制算法与策略或模型，保留目标参数')}
      onclick={() => {
        apply(item.id, engine, key);
        params.notice(item.title + '已采用该方法，其他设置保持不变。');
      }}>
      {item.title}{#if copy.same}<span class="done"><Icon name="check" size={14}/></span>{/if}
    </button>
  {/each}
</footer>
