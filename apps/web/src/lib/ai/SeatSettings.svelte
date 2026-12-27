<script lang="ts">
  import { checkSettings, seatIssue, strategyFamily, HINT_SETTINGS, resolveAiSettings, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import type { SeatTarget } from '../params.svelte';
  import { playerName, settingsEqual } from '../settings/format';
  import { mctsCost } from './mctsCost';
  import { activeSettings, aiPresets, currentPreset, describeAi } from '../settings/presets';
  import PresetPicker from '../settings/PresetPicker.svelte';
  import AppFields from '../settings/AppFields.svelte';
  import SettingsForm from '../settings/SettingsForm.svelte';
  import SettingAccess from '../settings/SettingAccess.svelte';
  import SettingHelp from '../settings/SettingHelp.svelte';
  import Mark from '../Mark.svelte';
  import PanelBody from '../PanelBody.svelte';
  import AiChoice from './AiChoice.svelte';
  import SeatMembers from '../match/SeatMembers.svelte';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import SwapSeats from '../match/SwapSeats.svelte';
  import { modelEntry, selectSeatModel } from '../../../models/catalog';

  let { target }: { target: SeatTarget } = $props();
  const hint = $derived(target === 'hint');
  let pending = $state<string | null>(null);
  const seat = $derived(game.seatFor(target));
  const factory = $derived(seat.kind === 'ai' && game.rule.ais.find(item => item.id === seat.aiId));
  const defs = $derived(factory ? factory.settings() : []);
  const values = $derived<Settings>(seat.kind === 'ai' ? seat.settings : {});
  const neural = $derived(factory && factory.id === 'gnn');
  const models = $derived(game.modelsFor(target));
  const defaults = $derived.by(() => {
    if (!factory) return {};
    const base = resolveAiSettings(factory, { noteInfo: values['noteInfo'] ?? false, strategy: values['strategy'] ?? 'auto' });
    return neural ? selectSeatModel(base, models, values['model']) : base;
  });

  let draft = $derived(values);
  const checked = $derived(checkSettings(defs, draft));
  const valueOnly = $derived(neural && modelEntry(models, draft['model'])?.heads === 'value');
  const fields = $derived(defs.filter(def => def.key !== 'model' && def.key !== 'strategy' && (!hint || def.key !== 'noteInfo')
    && (!valueOnly || def.key !== 'mode')));
  let expanded = $state(false);
  const advanced = $derived(fields.filter(d => ['temperature', 'exploration'].includes(d.key)));
  const basic = $derived(fields.filter(d => !advanced.includes(d)));
  const tuning = $derived(activeSettings(advanced, draft));
  const unavailable = $derived(seat.kind === 'ai' && seatIssue({ ...seat, settings: draft }, models));
  const choices = $derived([
    ...hint ? [] : [{ id: 'human', name: '人类' }],
    ...game.rule.ais.map(ai => ({ id: ai.id, name: game.seatLabel(target, ai.id), description: ai.description })),
  ]);
  const { editable, disabled } = $derived(game.seatAccess(target));
  const canEditParams = $derived(editable && !unavailable);
  const copies = $derived.by(() => {
    if (!factory) return [];
    const ai = factory;
    return ([0, 1, 'hint'] as const).filter(to => to !== target && game.seatAccess(to).editable).map(to => {
      const current = game.seatFor(to);
      const matching = current.kind === 'ai' && current.aiId === ai.id;
      const settings = { ...checked.values };
      if ('noteInfo' in settings) {
        const previous = matching ? current : prefs.aiSeat(to, ai);
        settings['noteInfo'] = previous.settings['noteInfo'] ?? false;
      }
      const same = checked.ok && matching && settingsEqual(current.settings, settings);
      const name = to === 'hint' ? '落子建议' : playerName(to);
      const issue = seatIssue({ kind: 'ai', aiId: ai.id, settings }, game.modelsFor(to));
      return { to, name, same, settings, issue };
    });
  });
  const builtin = $derived(aiPresets(defs, defaults, models.profile, !!valueOnly));
  const search = $derived(activeSettings(defs, checked.values));
  const parameterHelp = $derived.by(() => {
    const items: [string, string][] = [];
    if ('budget' in search) {
      items.push(['怎么选搜索上限', '四档预设固定每步的搜索量，设备影响耗时。达到任何一项上限就停止，能确定结果时可提前结束。想限制每步用时可选「按时间自动」。']);
      items.push(['沿用上一步的分析', '同一棋手在原对局继续时，可以复用走过的分支。模拟和访问次数包含沿用的部分。局面评估始终单独计算。']);
    }
    if (valueOnly) {
      items.push(['纯价值模型怎么选点', '模型只判断局势。首步之后，引擎先检查一步胜负，再按连线机会和对手可用的应手分配搜索次数。']);
    } else if (neural && search['mode'] !== 'policy') {
      items.push(['初级怎么选点', '双头模型本身已学到走法偏好。初级只访问 4 次，并提高温度，给次优走法更多机会。']);
    }
    if ('exploration' in search) {
      items.push(['探索和温度有什么区别', '加强探索，搜索时会更常尝试尚未充分分析的走法。调高温度，最终选点时更可能选到排名靠后的走法。']);
    } else if ('depth' in draft) {
      items.push(['一层有多深', '每落一子算一层。搜索两层会考虑自己的走法和对方的应对。层数越高，用时通常越长。']);
      items.push(['如何分配节点', '深搜时会优先检查有希望的应手。需要严格按深度搜索时，选择固定搜索量并把节点上限设为 0。']);
    } else if (search['mode'] === 'policy') {
      items.push(['直接选点', '双头模型只看当前局面，按策略给出的偏好选择落点。如果希望比较后续变化，可改用引导搜索。']);
    }
    if (factory && factory.id === 'dual') {
      items.push(['两种建议不一致时', '两种算法同时思考，各选出一个落点。程序会按对局进度随机选用其中一个。越接近收官，采纳 Minimax 的机会越大。']);
    }
    items.push(['和胜率评估的关系', '评估页单独计算胜率。MCTS 概率校准只修正显示的胜、和、负概率，不会改变棋手选点。']);
    if (copies.length && !unavailable) items.push(['复制到其他位置', '会将目标切换为当前算法并复制参数。之后两处可以独立修改。备注开关和自动提示时间保留各自的设置。']);
    return items;
  });

  function saved(id: string) {
    return prefs.aiSeat(target, game.rule.ais.find(ai => ai.id === id)!);
  }

  function choose(id: string, key?: string) {
    if (id === 'human') return game.setSeat(target, { kind: 'human' });
    const current = seat.kind === 'ai' && seat.aiId === id;
    const next = current ? seat : saved(id);
    const settings = current ? draft : next.settings;
    const updated = id === 'gnn' ? selectSeatModel(settings, models, key)
      : strategyFamily(id) ? { ...settings, strategy: key! } : settings;
    if (current) {
      draft = updated;
      commit();
    } else game.setSeat(target, { ...next, settings: updated });
  }

  function commit() {
    if (seat.kind === 'ai' && checked.ok && !unavailable && !settingsEqual(values, checked.values)) {
      game.setSeat(target, { ...seat, settings: checked.values });
    }
  }

  function mctsExtra(def: SettingDef, settings: Settings): string {
    if (def.key !== 'iterations') return '';
    return mctsCost(settings, hint || !game.shared ? game.projection.rates[game.track.cursor] : undefined);
  }
</script>

<PanelBody topic={target}>
  <section class="block">
    <div class="section-head">
      <h3 class="block-title"><Icon name={hint ? 'hint' : 'person'} size={18}/>{hint ? '建议算法' : '落子方式'}</h3>
      <SettingHelp title={hint ? '建议算法' : '落子方式'} items={[
        ['MCTS 和 Minimax', 'MCTS 反复模拟后续对局，比较各个落点的表现。Minimax 逐层考虑对方的最佳应对，适合分析攻防。混合决策会同时运行两者。'],
        ['神经网络', '需要模型支持当前规则。纯价值模型判断局势，配合搜索选点。双头模型还会给出走法偏好，可以直接选点。'],
        hint ? ['建议只在本机显示', '可以给建议单独选择算法和参数。切换算法不会改变双方棋手，也不会替你落子。']
          : ['对局中更换棋手', '人类和 AI 之间切换时，对局暂停，已有棋谱保留。修改正在思考的 AI 参数后，它会重新搜索。'],
      ]}/>
      {#if hint && game.shared}<SettingAccess label="本机可改"/>
      {:else if !hint}<SwapSeats/>{/if}
    </div>
    {#if hint}
      <p class={['panel-note', { available: !game.hintUnavailable }]} role="status">
        <Icon name={game.hintUnavailable ? 'lock' : 'hint'} size={15}/>
        {game.hintUnavailable ?? '当前可查看落子建议'}
      </p>
    {/if}
    {#if !editable}
      <div class="section-head">
        <strong>{factory ? factory.name : '人类'}</strong>
        <SettingAccess locked label={game.room.guest ? '只读 · 房主设置' : game.speculating ? '推演中只读' : '回看中只读'}/>
      </div>
    {/if}
    <AiChoice label={target === 'hint' ? '建议算法' : playerName(target) + '由谁落子'}
      role={target === 'hint' ? '落子建议' : playerName(target)} {choices} active={factory ? factory.id : 'human'}
      {models} config={game.config} remote={game.shared && !hint} reading={!editable} {disabled} bind:pending
      value={draft[neural ? 'model' : 'strategy']} remember={id => saved(id).settings[id === 'gnn' ? 'model' : 'strategy']}
      onselect={choose}/>
    {#if !pending && factory}
      <p class="section-note">{valueOnly ? '纯价值模型通过搜索比较走法。' : factory.description}{factory.id !== 'random' ? (hint || !game.shared ? '在本机计算。' : '在房间服务器计算。') : ''}</p>
      {#if valueOnly && draft['mode'] === 'policy' && models.available.some(m => m.id === draft['model'])}
        <div class="section-head">
          <span class="tone-error">{unavailable}</span>
          {#if editable}<button {disabled} onclick={() => choose('gnn', String(draft['model']))}>改用引导搜索</button>{/if}
        </div>
      {/if}
    {:else if !pending && target !== 'hint' && game.room.host && game.room.occupant(target) && editable}
      <p class="section-note">切换到 AI 后，当前棋手会回到观战席，对局暂停。</p>
    {:else if !pending && !game.shared && editable}
      <p class="section-note">由玩家落子。切换到 AI 时，对局会暂停。</p>
    {/if}
    {#if !editable && !game.room.guest}
      <p class="section-note">{game.speculating ? '退出推演后可调整棋手。' : '回到实战最新一步后可调整棋手。'}</p>
    {/if}
  </section>
  {#if target !== 'hint' && game.shared && !game.reviewing && !game.speculating}
    <SeatMembers player={target} {seat}/>
  {/if}
  {#if hint}<AppFields title="提示时机" defs={HINT_SETTINGS}/>{/if}
  {#if !pending && factory && fields.length}
    <section class="block">
      <div class="section-head">
        <h3 class="block-title"><Icon name="adjust" size={18}/>{factory.name}{neural ? '' : ' '}参数</h3>
        <SettingHelp title="AI 参数" items={parameterHelp}/>
        {#if canEditParams}
          <button class="minor" title="恢复 {factory.name} 的默认参数" disabled={disabled || settingsEqual(defaults, draft)}
            onclick={() => { draft = defaults; commit(); }}>
            <Icon name="reset" size={14}/>恢复默认
          </button>
        {:else if unavailable}<SettingAccess locked label={neural ? '模型不可用 · 只读' : editable ? '请先选择策略' : '策略不可用 · 只读'}/>{/if}
      </div>
      {#if canEditParams}
        {#key factory.id}
          <PresetPicker group={'ai:' + factory.id} label="思考预设" {builtin} draft={search} invalid={!checked.ok}
            accepts={valueOnly ? settings => settings['mode'] !== 'policy' : undefined}
            {disabled} describe={describeAi} onapply={settings => { draft = { ...values, ...settings }; commit(); }}/>
        {/key}
        <p class="tone-note">预设固定搜索量，用时随设备和局面变化。极致档可能需要较长时间。</p>
      {:else}
        <strong>{currentPreset(builtin, search)?.name ?? '自定义'}{#if search['mode'] !== 'policy'} · {describeAi(search)}{/if}</strong>
      {/if}
      <div class="field-list">
        <SettingsForm defs={basic} values={draft} reading={!canEditParams} {disabled} errors={checked.errors}
          onchange={(key, value) => draft = { ...draft, [key]: value }}
          oncommit={commit} extraFor={mctsExtra}/>
        {#if Object.keys(tuning).length}
          <button class="minor advanced" aria-expanded={expanded} onclick={() => expanded = !expanded}>
            更多参数<span class="num">{describeAi(tuning)}</span><Icon name="down" size={15}/>
          </button>
          {#if expanded}
            <SettingsForm defs={advanced.filter(d => d.key in tuning)} values={draft} reading={!canEditParams}
              {disabled} errors={checked.errors} onchange={(key, value) => draft = { ...draft, [key]: value }} oncommit={commit}/>
          {/if}
        {/if}
      </div>
    </section>
  {/if}
</PanelBody>
{#if !pending && factory && copies.length && !unavailable}
  {const aiId = $derived(factory.id)}
  <footer class="page-actions copies" aria-label="复制 AI 设置">
    <span><Icon name="copy" size={16}/>复制到</span>
    {#each copies as copy (copy.to)}
      <button disabled={game.seatAccess(copy.to).disabled || !checked.ok || copy.same || !!copy.issue} class={{ matched: copy.same }}
        aria-label={copy.same ? copy.name + '设置已相同' : '复制到' + copy.name}
        title={copy.issue ?? (!checked.ok ? '请先修正参数' : copy.same ? '算法和参数已相同' : `将 ${copy.name} 切换为 ${factory.name} 并复制参数`)}
        onclick={() => game.setSeat(copy.to, { kind: 'ai', aiId, settings: copy.settings })}>
        {#if copy.to === 'hint'}
          <Icon name="hint" size={16}/>落子建议
        {:else}
          <span class="mark"><Mark player={copy.to}/></span>方
        {/if}
        {#if copy.same}<span class="done"><Icon name="check" size={14}/></span>{/if}
      </button>
    {/each}
  </footer>
{/if}

<style>
  .advanced { width: 100%; padding: 6px 0; }
  .advanced span { margin-left: auto; color: var(--fg-2); font-size: var(--fs-sm); }
  .copies, .copies > span, .copies button { display: flex; align-items: center; }
  .copies { font-size: 13px; color: var(--fg-2); animation: panel-in var(--dur) var(--ease); }
  .copies > span { gap: 6px; margin-right: 4px; }
  .copies button { position: relative; flex: 1; justify-content: center; gap: 4px; padding-inline: 3px; font-weight: 550; }
  .copies button:hover:not(:disabled) { color: var(--accent-strong); background: var(--accent-soft); border-color: var(--accent); }
  .copies button.matched { color: var(--accent-strong); opacity: 1; cursor: default; border-color: var(--line); background: var(--surface-2); }
  .copies .mark { width: 17px; height: 17px; }
  .done { display: flex; position: absolute; right: max(3px, 10% - 8px); }
  .available { color: var(--accent-strong); }
  @container (max-width: 366px) {
    .copies > span :global(svg) { display: none; }
    .copies { gap: 6px; }
    .copies button { font-size: 12px; gap: 2px; }
    .done { position: static; }
  }
</style>
