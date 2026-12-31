<script lang="ts">
  import { ratings } from './ratings.svelte';
  import { checkSettings, describeSetting, seatIssue, resourcesFor, resolveAiSettings, type Player, type SettingDef, type Settings } from '@uttt/core';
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
  const resources = $derived(factory ? resourcesFor(factory.id) : []);
  const method = $derived(factory && [factory.id, ...resources.map(f => values[f.key])].join(':'));
  const defaults = $derived.by(() => {
    if (!factory) return {};
    const keys = Object.fromEntries(resources.map(f => [f.key, values[f.key] ?? 'auto']));
    const base = resolveAiSettings(factory, { noteInfo: values['noteInfo'] ?? false, ...keys });
    return neural ? selectSeatModel(base, models, values['model']) : base;
  });

  const validate = (input: Settings) => checkSettings(defs, input);
  const valueOnly = $derived(neural && modelEntry(models, values['model'])?.heads === 'value');
  const fields = $derived(defs.filter(def => !resources.some(f => f.key === def.key)
    && (!valueOnly || def.key !== 'mode')));
  const advanced = $derived(fields.filter(d => ['temperature', 'exploration'].includes(d.key)));
  const basic = $derived(fields.filter(d => !advanced.includes(d) && d.key !== 'noteInfo'));
  const logging = $derived(fields.find(d => d.key === 'noteInfo'));
  const unavailable = $derived(seat.kind === 'ai' && seatIssue({ ...seat, settings: values }, models));
  const choices = $derived([
    { id: 'human', name: '人类' },
    ...game.rule.ais.map(ai => ({ id: ai.id, name: game.seatLabel(target, ai.id), description: ai.description })),
  ]);
  const { editable, disabled } = $derived(game.seatAccess);
  const canEditParams = $derived(editable && !unavailable);
  const builtin = $derived(aiPresets(defs, defaults, models.profile, !!valueOnly));
  const search = $derived(activeSettings(defs, values));
  const level = $derived(currentPreset(builtin, search));
  const parameterHelp = $derived.by(() => {
    const items: [string, string][] = [
      ['思考预设', '内置的四档预设固定每步搜索量，耗时随设备和局面变化。极致档可能需要较长时间。调整参数后可保存为自己的预设。'],
      ['恢复参数', '恢复当前算法的计算量和选点偏好。策略、模型和记录搜索信息的开关保持不变。'],
    ];
    if (valueOnly) {
      items.push(['纯价值模型怎么选点', '模型只判断局势。首步之后，引擎先检查一步胜负，再按连线机会和对手可用的应手分配搜索次数。']);
    } else if (neural && search['mode'] !== 'policy') {
      items.push(['初级怎么选点', '双头模型本身已学到走法偏好。初级只访问 4 次，并提高温度，给次优走法更多机会。']);
    }
    if (factory && factory.id === 'dual') {
      items.push(['两种建议不一致时', '两种算法同时思考，各选出一个落点。程序会按对局进度随机选用其中一个。越接近收官，采纳 Minimax 的机会越大。复制到评估时只带上 MCTS 部分。']);
    }
    items.push(['和评估的关系', '棋手自行选点。建议、胜率和评级共用局面分析。概率校准不会改变棋手的选点。']);
    if (factory && !unavailable) items.push(['复制设置', '复制到另一席时也会复制记录搜索信息的开关。' + (factory.id === 'minimax'
      ? '评估不支持 Minimax。' : '每步限时可复制到局面分析，每步用量可复制到公平性和首步热力图的逐手对弈。')]);
    return items;
  });

  function groupHelp(list: SettingDef[]) {
    const items: [string, string][] = [];
    for (const def of list) {
      if (def.visibleWhen?.(values) === false) continue;
      const note = def.key === 'budget'
        ? '按时间自动时，AI 会在限时内尽量多搜。兼有限时和搜索量时，达到任一上限就停止。提前结束时仍会等待落子间隔。'
        : describeSetting(def, values);
      if (note) items.push([def.label, note]);
    }
    if (list === basic && 'budget' in search) {
      items.push(['沿用上一步的分析', '同一棋手在原对局继续时，可以复用走过的分支。模拟和访问次数包含沿用的部分。']);
      if ('depth' in search) items.push(['如何分配节点', '深搜时优先检查有希望的应手。需要严格按深度搜索时，选择固定搜索量并将节点上限设为 0。']);
    }
    if (list === advanced && 'exploration' in search)
      items.push(['探索与温度', '探索影响搜索时的尝试次数，温度影响最终选点时的随机性。']);
    return items;
  }

  function saved(id: string) {
    return prefs.aiSeat(target, game.rule.ais.find(ai => ai.id === id)!);
  }

  function choose(id: string, keys: Settings) {
    if (id === 'human') return game.setSeat(target, { kind: 'human' });
    const next = seat.kind === 'ai' && seat.aiId === id ? seat : saved(id);
    const settings = id === 'gnn' ? selectSeatModel(next.settings, models, keys['model']) : { ...next.settings, ...keys };
    if (seat === next && settingsEqual(settings, next.settings)) return;
    game.setSeat(target, { ...next, settings });
  }

  function commit(changes: Settings) {
    if (seat.kind !== 'ai' || !canEditParams || disabled) return;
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
        ['MCTS 和 Minimax', 'MCTS 反复模拟后续对局，比较各个落点的表现。Minimax 逐层考虑对方的最佳应对，适合分析攻防。混合决策会同时运行两者。'],
        ['神经网络', '需要模型支持当前规则。纯价值模型判断局势，配合搜索选点。双头模型还会给出走法偏好，可以直接选点。'],
        ['对局中更换棋手', '人类和 AI 之间切换时，对局暂停，已有棋谱保留。修改正在思考的 AI 参数后，它会重新搜索。'],
        ...logging ? [[logging.label, describeSetting(logging, values)] as const] : [],
      ]}/>
      <SwapSeats/>
    </div>
    {#if !editable}
      <div class="section-head">
        <strong>{factory ? factory.name : '人类'}</strong>
        <SettingAccess locked label={game.room.guest ? '只读 · 房主设置' : game.speculating ? '推演中只读' : '回看中只读'}/>
      </div>
    {/if}
    <AiChoice label={playerName(target) + '由谁落子'}
      role={playerName(target)} {choices} active={factory ? factory.id : 'human'}
      {models} config={game.config} remote={game.shared} reading={!editable} {disabled} bind:pending
      read={(id, field) => (factory && id === factory.id ? values : saved(id).settings)[field.key]}
      onselect={choose}/>
    {#if !pending && factory}
      <p class="tone-note">{valueOnly ? '纯价值模型通过搜索比较走法。' : factory.description}{factory.id !== 'random' ? (!game.shared ? '在本机计算。' : '在房间服务器计算。') : ''}</p>
      {#if logging}
        <InlineSetting field={logging} {values} icon="note" reading={!canEditParams} {disabled}
          onchange={noteInfo => commit({ noteInfo })}/>
      {/if}
      {#if valueOnly && values['mode'] === 'policy' && !models.unsupported.some(m => m.id === values['model'])}
        <div class="section-head">
          <span class="tone-error">{unavailable}</span>
          {#if editable}<button {disabled} onclick={() => choose('gnn', { model: values['model']! })}>改用引导搜索</button>{/if}
        </div>
      {/if}
    {:else if !pending && game.room.host && game.room.occupant(target) && editable}
      <p class="section-note">切换到 AI 后，当前棋手会回到观战席，对局暂停。</p>
    {:else if !pending && !game.shared && editable}
      <p class="section-note">由玩家落子。切换到 AI 时，对局会暂停。</p>
    {/if}
    {#if !editable && !game.room.guest}
      <p class="section-note">{game.speculating ? '退出推演后可调整棋手。' : '回到实战最新一步后可调整棋手。'}</p>
    {/if}
  </section>
  {#if game.shared && !game.reviewing && !game.speculating}
    <SeatMembers player={target} {seat}/>
  {/if}
  {#if !pending && factory && (basic.length || advanced.length)}
    {#key method}
      <section class="block" in:reveal>
        <div class="section-head">
          <h3 class="block-title">思考参数</h3>
          <SettingHelp title="思考参数" items={parameterHelp}/>
          {#if canEditParams}
            <SettingAccess label={game.shared ? '全房间' : '当前座位'}/>
            <button class="minor" title="恢复 {factory.name} 的默认参数" disabled={disabled || settingsEqual(defaults, values)}
              onclick={() => commit(defaults)}>
              <Icon name="reset" size={14}/>恢复参数
            </button>
          {:else if unavailable}
            <SettingAccess locked label={neural ? '模型不可用 · 只读' : editable ? '请先选择策略' : '策略不可用 · 只读'}/>
          {/if}
        </div>
        {#if canEditParams}
          <PresetPicker group={'ai:' + factory.id} label="思考预设" {builtin} draft={search}
            accepts={valueOnly ? settings => settings['mode'] !== 'policy' : undefined}
            {disabled} describe={describeAi} onapply={commit}/>
          {#if level?.name === '极致'}
            <p class="tone-warning">极致档可能需要较长时间，可在搜索上限中增加限时。</p>
          {/if}
        {:else}
          <span class="section-note">思考预设 · {level?.name ?? '自定义'}</span>
        {/if}
        {#snippet edit(group: string, list: SettingDef[])}
          {#if list.some(def => def.visibleWhen?.(values) !== false)}
            <SettingsForm {group} defs={list} {values} {defaults} reading={!canEditParams} {disabled} {validate}
              onapply={commit} extraFor={mctsExtra}
              icons={{ mode: 'hint', budget: 'adjust', timeLimitMs: 'clock', iterations: 'chart', visits: 'chart',
                depth: 'search', nodeLimit: 'branch', exploration: 'trial', temperature: 'adjust' }}>
              {#snippet help()}<SettingHelp title={group} items={groupHelp(list)}/>{/snippet}
            </SettingsForm>
          {/if}
        {/snippet}
        {@render edit('计算量', basic)}
        {#key values['mode']}
          {@render edit('选点偏好', advanced)}
        {/key}
      </section>
    {/key}
  {/if}
</PanelBody>
{#if !pending && factory}<CopySettings source={target}/>{/if}
