<script lang="ts">
  import { ratings } from './ratings.svelte';
  import { checkSettings, seatIssue, resourcesFor, resolveAiSettings, type Player, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { playerName, settingsEqual } from '../settings/format';
  import { mctsCost } from './mctsCost';
  import { activeSettings, aiPresets, currentPreset, describeAi } from '../settings/presets';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import { ratingIssue, ratingEngines } from './ratingSettings';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import SettingRow from '../settings/SettingRow.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import Mark from '../Mark.svelte';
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
  const defaults = $derived.by(() => {
    if (!factory) return {};
    const keys = Object.fromEntries(resourcesFor(factory.id).map(f => [f.key, values[f.key] ?? 'auto']));
    const base = resolveAiSettings(factory, { noteInfo: values['noteInfo'] ?? false, ...keys });
    return neural ? selectSeatModel(base, models, values['model']) : base;
  });

  const validate = (input: Settings) => checkSettings(defs, input);
  const valueOnly = $derived(neural && modelEntry(models, values['model'])?.heads === 'value');
  const fields = $derived(defs.filter(def => !(factory && resourcesFor(factory.id).some(f => f.key === def.key))
    && (!valueOnly || def.key !== 'mode')));
  const advanced = $derived(fields.filter(d => ['temperature', 'exploration'].includes(d.key)));
  const basic = $derived(fields.filter(d => !advanced.includes(d) && d.key !== 'noteInfo'));
  const logging = $derived(fields.filter(d => d.key === 'noteInfo'));
  const tuning = $derived(activeSettings(advanced, values));
  const unavailable = $derived(seat.kind === 'ai' && seatIssue({ ...seat, settings: values }, models));
  const choices = $derived([
    { id: 'human', name: '人类' },
    ...game.rule.ais.map(ai => ({ id: ai.id, name: game.seatLabel(target, ai.id), description: ai.description })),
  ]);
  const { editable, disabled } = $derived(game.seatAccess);
  const canEditParams = $derived(editable && !unavailable);
  const scope = $derived(canEditParams ? (game.shared ? '全房间生效' : '当前座位') :
    game.room.guest ? '只读 · 房主设置' : game.reviewing ? '回看中只读' : game.speculating ? '推演中只读' : '参数只读');
  const copy = $derived.by(() => {
    if (!factory || !editable) return;
    const to = target === 0 ? 1 : 0;
    const current = game.seats[to]!.seat;
    const matching = current.kind === 'ai' && current.aiId === factory.id;
    const settings = { ...values };
    if ('noteInfo' in settings) {
      const previous = matching ? current : prefs.aiSeat(to, factory);
      settings['noteInfo'] = previous.settings['noteInfo'] ?? false;
    }
    const same = matching && settingsEqual(current.settings, settings);
    return { to, name: playerName(to), same, settings } as const;
  });
  const forAnalysis = $derived.by(() => {
    if (!factory) return;
    const engine = factory.id === 'dual' ? 'mcts' : ratingEngines.find(item => item.id === factory.id)?.id;
    if (!engine) return;
    const key = values[engine === 'gnn' ? 'model' : 'strategy'] ?? 'auto';
    const patch = { engine, [engine]: key };
    const issue = ratingIssue({ ...prefs.rating, ...patch }, game.analysisModels);
    return { patch, issue, hybrid: factory.id === 'dual', same: prefs.rating['engine'] === engine && prefs.rating[engine] === key };
  });
  const builtin = $derived(aiPresets(defs, defaults, models.profile, !!valueOnly));
  const search = $derived(activeSettings(defs, values));
  const parameterHelp = $derived.by(() => {
    const items: [string, string][] = [];
    if ('budget' in search) {
      items.push(['怎么选搜索上限', '四档预设固定每步的搜索量，设备影响耗时。达到任何一项上限就停止，能确定结果时可提前结束。想限制每步用时可选「按时间自动」。']);
      items.push(['沿用上一步的分析', '同一棋手在原对局继续时，可以复用走过的分支。模拟和访问次数包含沿用的部分。局面分析与棋手各自计算。']);
    }
    if (valueOnly) {
      items.push(['纯价值模型怎么选点', '模型只判断局势。首步之后，引擎先检查一步胜负，再按连线机会和对手可用的应手分配搜索次数。']);
    } else if (neural && search['mode'] !== 'policy') {
      items.push(['初级怎么选点', '双头模型本身已学到走法偏好。初级只访问 4 次，并提高温度，给次优走法更多机会。']);
    }
    if ('exploration' in search) {
      items.push(['探索和温度有什么区别', '加强探索，搜索时会更常尝试尚未充分分析的走法。调高温度，最终选点时更可能选到排名靠后的走法。']);
    } else if ('depth' in values) {
      items.push(['一层有多深', '每落一子算一层。搜索两层会考虑自己的走法和对方的应对。层数越高，用时通常越长。']);
      items.push(['如何分配节点', '深搜时会优先检查有希望的应手。需要严格按深度搜索时，选择固定搜索量并把节点上限设为 0。']);
    } else if (search['mode'] === 'policy') {
      items.push(['直接选点', '双头模型只看当前局面，按策略给出的偏好选择落点。如果希望比较后续变化，可改用引导搜索。']);
    }
    if (factory && factory.id === 'dual') {
      items.push(['两种建议不一致时', '两种算法同时思考，各选出一个落点。程序会按对局进度随机选用其中一个。越接近收官，采纳 Minimax 的机会越大。复制到局面分析时只沿用 MCTS 模拟策略。']);
    }
    items.push(['和评估的关系', '棋手自行选点。建议、胜率和评级共用局面分析。概率校准不会改变棋手的选点。']);
    if (copy && !unavailable) items.push(['复制设置', '另一席会采用当前算法和参数，保留原来的备注开关。局面分析按每个落点分配用量，只复制算法和策略或模型。']);
    return items;
  });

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
    if (seat.kind !== 'ai') return;
    const settings = { ...values, ...changes };
    if (!settingsEqual(values, settings)) game.setSeat(target, { ...seat, settings });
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
      <p class="section-note">{valueOnly ? '纯价值模型通过搜索比较走法。' : factory.description}{factory.id !== 'random' ? (!game.shared ? '在本机计算。' : '在房间服务器计算。') : ''}</p>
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
  {#if !pending && factory && fields.length}
    <section class="block">
      <div class="section-head">
        <h3 class="block-title"><Icon name="adjust" size={18}/>{factory.name}{neural ? '' : ' '}参数</h3>
        <SettingHelp title="AI 参数" items={parameterHelp}/>
        {#if canEditParams}
          <button class="minor" title="恢复 {factory.name} 的默认参数" disabled={disabled || settingsEqual(defaults, values)}
            onclick={() => commit(defaults)}>
            <Icon name="reset" size={14}/>恢复全部参数
          </button>
        {:else if unavailable}<SettingAccess locked label={neural ? '模型不可用 · 只读' : editable ? '请先选择策略' : '策略不可用 · 只读'}/>{/if}
      </div>
      {#if canEditParams}
        {#key factory.id}
          <PresetPicker group={'ai:' + factory.id} label="思考预设" {builtin} draft={search}
            accepts={valueOnly ? settings => settings['mode'] !== 'policy' : undefined}
            {disabled} describe={describeAi} onapply={commit}/>
        {/key}
        <p class="tone-note">预设固定搜索量，用时随设备和局面变化。极致档可能需要较长时间。</p>
      {:else}
        <strong>{currentPreset(builtin, search)?.name ?? '自定义'}{#if search['mode'] !== 'policy'} · {describeAi(search)}{/if}</strong>
      {/if}
      {#snippet edit(list: SettingDef[])}
        <SettingsForm defs={list} {values} {defaults} {scope} reading={!canEditParams} {disabled} {validate} onapply={commit} extraFor={mctsExtra}/>
      {/snippet}
      {#if basic.length}
        <SettingRow name="search" title="搜索上限" icon="clock"
          summary={describeAi(activeSettings(basic, values)) || '按局面自动调整'}>
          {@render edit(basic)}
          <p class="tone-note">限时表示上限。搜索提前结束时，AI 会等待设置的落子间隔。</p>
        </SettingRow>
      {/if}
      {#if Object.keys(tuning).length}
        <SettingRow name="parameters" title="选点偏好" icon="adjust" summary={describeAi(tuning)}>
          {@render edit(advanced)}
          <p class="tone-note">温度越高，越可能选择次优走法。探索系数决定搜索时分给其他候选的机会。</p>
        </SettingRow>
      {/if}
      {#if logging.length}
        <SettingsForm defs={logging} {values} reading={!canEditParams} {disabled} compact onchange={(key, value) => commit({ [key]: value })}/>
      {/if}
    </section>
  {/if}
</PanelBody>
{#if !pending && factory && copy && !unavailable}
  {const aiId = $derived(factory.id)}
  <footer class="page-actions copies" aria-label="复制 AI 设置">
    <span><Icon name="copy" size={16}/>复制到</span>
    <button disabled={disabled || copy.same} class={{ matched: copy.same }}
      aria-label={copy.same ? copy.name + '设置已相同' : '复制到' + copy.name}
      title={copy.same ? '算法和参数已相同' : `将 ${copy.name} 切换为 ${factory.name} 并复制参数`}
      onclick={() => game.setSeat(copy.to, { kind: 'ai', aiId, settings: copy.settings })}>
      <span class="mark"><Mark player={copy.to}/></span>方
      {#if copy.same}<span class="done"><Icon name="check" size={14}/></span>{/if}
    </button>
    {#if forAnalysis}
      <button disabled={!!forAnalysis.issue || forAnalysis.same} class={{ matched: forAnalysis.same }}
        title={forAnalysis.issue || (forAnalysis.hybrid ? '复制 MCTS 模拟策略，保留局面分析的计算量' : '局面分析沿用此算法和策略或模型，保留独立的计算量')}
        onclick={() => {
          prefs.setRating(forAnalysis.patch);
          params.notice(forAnalysis.hybrid ? '局面分析已采用 MCTS 模拟策略，计算量保持不变。' : '局面分析已采用该算法，计算量保持不变。');
        }}>
        <Icon name="rating" size={15}/>局面分析{forAnalysis.hybrid ? ' · MCTS' : ''}
        {#if forAnalysis.same}<span class="done"><Icon name="check" size={14}/></span>{/if}
      </button>
    {/if}
  </footer>
{/if}
