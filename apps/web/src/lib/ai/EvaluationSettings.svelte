<script lang="ts">
  import { EVALUATIONS, ruleName } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params, type EvaluationTarget } from '../params.svelte';
  import CopySettings from './CopySettings.svelte';
  import { sections, methodKey } from './copy';
  import { applyEvaluation, applyMethod, evaluationTarget } from './evaluationTarget.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import PanelBody from '../PanelBody.svelte';
  import SettingBar from '../settings/SettingBar.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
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
  const { models, config, source, raw, engine, key } = $derived(evaluationTarget(target));
  const current = $derived(choiceSummary(engine, models, key, target));
  const active = $derived(!!profile && !!raw[profile.enabled]);

  function enableOpening(enabled: boolean) {
    if (target === 'rating') return;
    applyEvaluation(target, { [EVALUATIONS[target].enabled]: enabled });
  }

  function viewResults() {
    const detail = target === 'fairness' ? 'fairness' : 'opening';
    params.openPanel('rules');
    params.showDetail(detail);
  }
</script>

<PanelBody topic={target}>
  <section class="block">
    {#if profile}
      <div class="opening">
        <div class="section-head">
          <h3 class="block-title"><Icon name={target === 'fairness' ? 'balance' : 'board'}/>{target === 'fairness' ? '评估合法首步' : '评估全部首步'}</h3>
          <SettingHelp {title} items={[
            [title, target === 'heatmap'
              ? '逐格比较全部首步。改动首步限制只改变可选标记。'
              : '直接预测时，取先手预计得分最高的合法首步。'],
            ['查看结果', '在规则页查看、暂停或继续。本机设置独立于房间。'],
            ['评估预设', '调整当前算法的计算方式、用量和停止条件。更换策略或模型请打开分析方法。'],
            ['复制设置', '公平性与热力图互相复制时包含开关、用量和目标误差。其他用途只复制兼容项。'],
          ]}/>
          <input class="toggle" type="checkbox" aria-label="开启{title}" checked={active}
            onchange={event => enableOpening(event.currentTarget.checked)}/>
        </div>
        <div class="context">
          <span>{source ? ruleName(source.settings, prefs.presets['rules']) + ' · ' + source.settings['cols'] + ' × ' + source.settings['rows'] : '请先修正规则设置'}{game.shared ? ' · 仅本机' : ''}</span>
          {#if active && target !== 'rating' && game.room.ratesAllowed}
            <button class="minor" aria-label={'查看' + title + '结果'} onclick={viewResults}>
              {params.openingPaused[target] ? '已暂停 · 查看结果' : '查看结果'}<Icon name="arrow" size={14}/>
            </button>
          {/if}
        </div>
      </div>
    {/if}
    {#if !game.room.ratesAllowed}
      <p class="panel-note">房间已关闭评估。{target === 'rating' ? '若允许建议，棋盘上只显示灯泡。' : '可预先调整本机设置。'}</p>
    {/if}
    {#snippet method()}
      <SettingRow name="method" title="分析方法" icon="adjust" warning={!!current.issue}
        summary={current.issue || (engine === 'gnn' ? '神经网络' : 'MCTS') + (key === 'auto' ? ' · 自动 · ' : ' · ') + current.name}>
        <SettingBar disabled={!pending && engine === 'mcts' && key === 'auto'}
          onreset={() => { pending = null; applyMethod(target, { engine: 'mcts', key: 'auto' }); }}/>
        <AiChoice label={title + '算法'} role={title} choices={ratingEngines} active={engine}
          {models} {config} purpose={target} bind:pending read={id => raw[methodKey(target, id)]}
          onselect={(id, keys) => applyMethod(target, {
            engine: id === 'gnn' ? 'gnn' : 'mcts', key: String(keys[id === 'gnn' ? 'model' : 'strategy']),
          })}/>
        {#if target === 'rating'}
          <p class="section-note">切换后重新估算各落点，保留已有证明。</p>
        {/if}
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

<style>
  .opening { display: grid; gap: 3px; }
  .context { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 26px; font-size: var(--fs-xs); color: var(--fg-2); }
  .context span { overflow-wrap: anywhere; }
  .context button { flex: none; }
</style>
