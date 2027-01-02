<script lang="ts">
  import { ratings } from './ratings.svelte';
  import { checkSettings, describeSetting, seatIssue, searchPlan, resolveAiSettings, type Player, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { reveal } from '../motion';
  import CopySettings from './CopySettings.svelte';
  import { playerName, settingsEqual } from '../settings/format';
  import { mctsCost } from './mctsCost';
  import { activeSettings, aiPresets, currentPreset, describeAi } from '../settings/presets';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import InlineSetting from '../settings/InlineSetting.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import PanelBody from '../PanelBody.svelte';
  import SearchDetails from './SearchDetails.svelte';
  import AiChoice from './AiChoice.svelte';
  import SeatMembers from '../match/SeatMembers.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import SwapSeats from '../match/SwapSeats.svelte';
  import { modelEntry, selectSeatModel } from '../../../models/catalog';

  let { target }: { target: Player } = $props();
  let pending = $state<string | null>(null);
  const seat = $derived(game.seats[target]!.seat);
  const factory = $derived(seat.kind === 'ai' && game.rule.ais.find(item => item.id === seat.aiId));
  const defs = $derived(factory ? factory.settings() : []);
  const values = $derived<Settings>(seat.kind === 'ai' ? seat.settings : {});
  const neural = $derived(factory && factory.id === 'gnn');
  const models = $derived(game.seatModels);
  const family = $derived(factory && (factory.id === 'mcts' || factory.id === 'minimax') ? factory.id : null);
  const method = $derived(neural ? 'gnn:' + values['model'] : factory && factory.id);
  const defaults = $derived.by(() => {
    if (!factory) return {};
    const base = resolveAiSettings(factory, {
      noteInfo: values['noteInfo'] ?? false,
      model: values['model'] ?? 'auto',
    });
    return neural ? selectSeatModel(base, models, values['model']) : base;
  });

  const validate = (input: Settings) => checkSettings(defs, input);
  const valueOnly = $derived(neural && modelEntry(models, values['model'])?.heads === 'value');
  const fields = $derived(defs.filter(def => def.key !== 'model' && def.key !== 'strategy'
    && (!valueOnly || def.key !== 'mode')));
  const advanced = $derived(fields.filter(d => ['temperature', 'exploration'].includes(d.key)));
  const basic = $derived(fields.filter(d => !advanced.includes(d) && d.key !== 'noteInfo'));
  const logging = $derived(fields.find(d => d.key === 'noteInfo'));
  const { editable, disabled } = $derived(game.seatAccess);
  const showParams = $derived(!pending && !!factory && !seatIssue(seat, models));
  const builtin = $derived(aiPresets(defs, defaults, models.profile, !!valueOnly));
  const search = $derived(activeSettings(defs, values));
  const level = $derived(currentPreset(builtin, search));
  const parameterHelp = $derived.by(() => {
    const items: [string, string][] = [
      ['思考预设', '四档按搜索量区分，耗时随设备和局面变化。'],
      ['恢复参数', '保留模型与搜索记录开关。'],
    ];
    if (family === 'mcts') {
      items.push(['搜索树', '按节点上限估算，不含查表和预留空间。' + (game.shared ? '' : '耗时参考本机模拟速度。')]);
    } else if (valueOnly) {
      items.push(['纯价值模型', '模型只判断局势，引擎按成线机会和对手的应手分配搜索次数。']);
    }
    return items;
  });

  function groupHelp(list: SettingDef[]) {
    const items: [string, string][] = [];
    for (const def of list) {
      if (def.visibleWhen?.(values) === false) continue;
      const note = def.key === 'budget'
        ? '按时间自动时，AI 会在限时内尽量多搜。同时限量时先到上限即停，仍遵守落子间隔。'
        : describeSetting(def, values);
      if (note) items.push([def.label, note]);
    }
    if (list === basic && 'budget' in search) {
      if (family !== 'minimax') items.push(['搜索复用', '模拟和访问次数包含复用的部分。']);
      if ('depth' in search) items.push(['如何分配节点', '只按深度搜索时，选固定搜索量并将节点上限设为 0。']);
    }
    if (list === advanced && 'exploration' in search)
      items.push(['探索与温度', '探索影响搜索时的尝试次数，温度影响最终选点时的随机性。']);
    return items;
  }

  function saved(id: string) {
    return prefs.aiSeat(target, game.rule.ais.find(ai => ai.id === id)!);
  }

  function choose(id: string, key?: string) {
    if (id === 'human') return game.setSeat(target, { kind: 'human' });
    const next = seat.kind === 'ai' && seat.aiId === id ? seat : saved(id);
    const settings = id === 'gnn' ? selectSeatModel(next.settings, models, key) : next.settings;
    if (seat === next && settingsEqual(settings, next.settings)) return;
    game.setSeat(target, { ...next, settings });
  }

  function commit(changes: Settings) {
    if (seat.kind !== 'ai' || !showParams || disabled) return;
    const next = validate({ ...values, ...changes });
    if (next.ok && !settingsEqual(values, next.values)) return game.setSeat(target, { ...seat, settings: next.values });
  }

  function mctsExtra(def: SettingDef, settings: Settings): string {
    if (def.key !== 'iterations') return '';
    return mctsCost(settings, !game.shared ? ratings.msPerPlayout : undefined);
  }
</script>

<PanelBody topic={target}>
  <section class="block">
    <div class="section-head">
      <h3 class="block-title"><Icon name="person" size={18}/>落子方式</h3>
      <SettingHelp title="落子方式" items={[
        ['MCTS 和 Minimax', 'MCTS 模拟后续对局，Minimax 逐层考虑对方的最佳应对。'],
        ['神经网络', '纯价值模型需引导搜索，双头模型还可直接选点。'],
        ['对局中更换棋手', '切换人类和 AI 时暂停对局，保留棋谱。'],
        ['计算位置', '私人对战在本机计算，联机棋手由房间服务器计算。'],
        ...showParams && logging ? [[logging.label, describeSetting(logging, values)] as const] : [],
      ]}/>
    </div>
    {#if !editable}
      <div class="section-head">
        <strong>{factory ? factory.name : '人类'}</strong>
        <SettingAccess locked label={game.room.guest ? '仅房主可修改' : game.speculating ? '退出推演后可修改' : '回到实战末尾后可修改'}/>
      </div>
    {/if}
    <AiChoice label={playerName(target) + '算法'} lastAi={() => prefs.lastAi(target)}
      role={playerName(target)} choices={game.rule.ais} active={factory ? factory.id : 'human'}
      {models} config={game.config} remote={game.shared} reading={!editable} {disabled} bind:pending
      readModel={() => (neural ? values : saved('gnn').settings)['model']}
      policyBlocked={valueOnly && values['mode'] === 'policy'} onselect={choose}/>
    {#if showParams && logging}
      <InlineSetting field={logging} {values} icon="note" reading={!editable} {disabled}
        onchange={noteInfo => commit({ noteInfo })}/>
    {:else if !pending && !factory && game.room.host && game.room.occupant(target) && editable}
      <p class="section-note">切换到 AI 后，当前棋手会回到观战席，对局暂停。</p>
    {:else if !pending && !factory && editable && game.projection.run === 'playing'}
      <p class="section-note">切换到 AI 将暂停对局。</p>
    {/if}
  </section>
  {#if game.shared && !game.reviewing && !game.speculating}
    <SeatMembers player={target} {seat}/>
  {/if}
  {#if showParams && factory && (basic.length || advanced.length)}
    {#key method}
      <section class="block" in:reveal>
        <div class="section-head">
          <h3 class="block-title">思考参数</h3>
          <SettingHelp title="思考参数" items={parameterHelp}/>
          {#if editable}
            {#if game.shared}<SettingAccess label="全房间"/>{/if}
            <button class="minor" title="恢复 {factory.name} 的默认参数" disabled={disabled || settingsEqual(defaults, values)}
              onclick={() => commit(defaults)}>
              <Icon name="reset" size={14}/>恢复参数
            </button>
          {/if}
        </div>
        {#if editable}
          <PresetPicker group={'ai:' + factory.id} label="思考预设" {builtin} draft={search}
            accepts={valueOnly ? settings => settings['mode'] !== 'policy' : undefined}
            {disabled} describe={describeAi} onapply={commit}/>
          {#if level?.name === '极致'}
            <p class="tone-warning">极致档耗时较长，可在搜索上限中加限时。</p>
          {/if}
        {:else}
          <span class="section-note">思考预设 · {level?.name ?? '自定义'}</span>
        {/if}
        {#snippet edit(group: string, list: SettingDef[])}
          {#if list.some(def => def.visibleWhen?.(values) !== false)}
            <SettingsForm {group} defs={list} {values} {defaults} reading={!editable} {disabled} {validate}
              onapply={commit} extraFor={mctsExtra}
              icons={{ mode: 'hint', budget: 'adjust', timeLimitMs: 'clock', iterations: 'chart', visits: 'chart',
                depth: 'search', nodeLimit: 'branch', exploration: 'trial', temperature: 'adjust' }}>
              {#snippet help()}<SettingHelp title={group} items={groupHelp(list)}/>{/snippet}
            </SettingsForm>
          {/if}
        {/snippet}
        {@render edit('计算量', basic)}
        {#if family}
          <SearchDetails plan={searchPlan(models.profile, family, values['strategy'])}
            onmode={family === 'mcts' ? strategy => commit({ strategy }) : undefined}
            reading={!editable} {disabled}>
            {@render edit('选点偏好', advanced)}
          </SearchDetails>
        {:else}
          {#key values['mode']}{@render edit('选点偏好', advanced)}{/key}
        {/if}
      </section>
    {/key}
  {/if}
</PanelBody>
{#if (!game.shared || game.room.mayPropose) || (showParams && editable)}
  <footer>
    <SwapSeats/>
    {#if showParams && editable}<CopySettings source={target}/>{/if}
  </footer>
{/if}

<style>
  footer {
    display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 8px; padding: 11px var(--panel-x); border-top: 1px solid var(--line);
  }
</style>
