<script lang="ts">
  import { EVALUATIONS, ruleName } from '@uttt/core';
  import { game } from '../game.svelte';
  import type { EvaluationTarget } from '../params.svelte';
  import CopySettings from './CopySettings.svelte';
  import { sections, methodKey } from './copy';
  import { applyEvaluation, applyMethod, evaluationTarget } from './evaluationTarget';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import PanelBody from '../PanelBody.svelte';
  import SettingBar from '../settings/SettingBar.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import { choiceSummary } from './library';
  import { ratingEngines } from './ratingSettings';
  import AiChoice from './AiChoice.svelte';
  import RatingSettings from './RatingSettings.svelte';
  import OpeningSettings from './OpeningSettings.svelte';

  let { target }: { target: EvaluationTarget } = $props();
  let pending = $state<string | null>(null);
  const title = $derived(sections.find(section => section.id === target)!.title);
  const profile = $derived(target === 'rating' ? null : EVALUATIONS[target]);
  const { models, config, raw, engine, key } = $derived(evaluationTarget(target));
  const current = $derived(choiceSummary(engine, models, key, target));
  const active = $derived(!!profile && !!raw[profile.enabled]);

  function enableOpening(enabled: boolean) {
    if (target === 'rating') return;
    applyEvaluation(target, { [EVALUATIONS[target].enabled]: enabled });
  }
</script>

<PanelBody topic={target}>
  <section class="block">
    {#if profile}
      <div class="section-head">
        <h3 class="block-title"><Icon name={target === 'fairness' ? 'balance' : 'board'}/>{title}</h3>
        <SettingHelp {title} items={[
          [target === 'heatmap' ? '比较首步' : '评估开局', target === 'heatmap'
            ? '评估全盘首步。修改首步限制只会改变可选标记，方便对照不同开局。'
            : '只评估当前规则允许的首步。直接预测时，取先手预计得分最高的合法首步。'],
          ['查看结果', '在规则页查看评估，随时暂停或继续。公平性和热力图各自保留设置。'],
          ['评估预设', '预设只调整当前算法的评估方式、计算量和适用的停止条件。更换策略或模型请打开分析方法。'],
        ]}/>
        {#if game.shared}<SettingAccess label="仅本机"/>{/if}
        <input class="toggle" type="checkbox" aria-label="开启{title}" checked={active}
          onchange={event => enableOpening(event.currentTarget.checked)}/>
      </div>
      <p class="tone-note">
        {config ? ruleName((game.fairnessConfig ?? config).settings, prefs.presets['rules']) + ' · ' + config.settings['cols'] + ' × ' + config.settings['rows'] : '请先修正规则设置'}
        · {target === 'heatmap' ? '全部首步' : '仅合法首步'}
      </p>
    {/if}
    {#if !game.room.ratesAllowed}
      <p class="panel-note">房间已关闭评估。{target === 'rating' ? '若允许建议，棋盘上只显示灯泡。' : '可预先调整本机设置。'}</p>
    {/if}
    {#snippet method()}
      <SettingRow name="method" title="分析方法" icon="adjust" warning={!!current.issue}
        summary={current.issue || (engine === 'gnn' ? '神经网络' : 'MCTS') + (key === 'auto' ? ' · 自动 · ' : ' · ') + current.name}>
        <SettingBar disabled={!pending && engine === 'mcts' && key === 'auto'}
          onreset={() => { pending = null; applyMethod(target, { engine: 'mcts', key: 'auto' }); }}/>
        {#if target === 'rating'}<p class="section-note">换用其他算法、策略或模型后，候选落点需重新估算。已有证明保留。</p>{/if}
        <AiChoice label={title + '算法'} role={title} choices={ratingEngines} active={engine}
          {models} {config} purpose={target} bind:pending read={id => raw[methodKey(target, id)]}
          onselect={(id, keys) => applyMethod(target, {
            engine: id === 'gnn' ? 'gnn' : 'mcts', key: String(keys[id === 'gnn' ? 'model' : 'strategy']),
          })}/>
        <p class="section-note">{engine === 'mcts' ? 'MCTS 通过模拟后续对局来估算结果。自动匹配优先使用已验证的策略，其他规则采用经典 MCTS。'
          : '模型预测胜、和、负概率。纯价值模型与双头模型都可以使用，单次预测无法证明胜负。'}</p>
        <p class="tone-note">选择方法只影响{title}。复制时自动匹配会按目标规则重新选择。{target === 'rating'
          ? '每个落点的用量单独保留。' : '公平性与首步热力图互相复制时，包含开关、用量和目标误差。'}</p>
      </SettingRow>
    {/snippet}
    {#if target === 'rating'}
      <RatingSettings {engine} {method}/>
    {:else}
      {@render method()}
      {#key engine + ':' + key}
        <OpeningSettings {target} neural={engine === 'gnn'}/>
      {/key}
    {/if}
  </section>
</PanelBody>
{#if !pending}<CopySettings source={target}/>{/if}
