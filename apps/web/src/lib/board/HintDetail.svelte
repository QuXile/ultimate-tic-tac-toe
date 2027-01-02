<script lang="ts">
  import { asBoardId, asCellId, describeMove, type Assessment } from '@uttt/core';
  import { ratings } from '../ai/ratings.svelte';
  import { hasSteps } from '../ai/ratingSettings';
  import { candidateRate, pickLabel, ratePct, sharesPick } from '../decide/rate';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import { gradeText, points, resultReading, resultText } from '../match/ratingText';
  import Mark from '../Mark.svelte';
  import MoveMarks from '../match/MoveMarks.svelte';
  import SpecialEvidence from '../match/SpecialEvidence.svelte';
  import RateBar from '../RateBar.svelte';
  import { previewMove } from './preview';

  let { choices, pick }: { choices: readonly Assessment[]; pick: Assessment } = $props();
  const player = $derived(game.projection.current);
  const cells = $derived(game.projection.grid.cells);
  const showRates = $derived(ratings.showRates);
  let selected = $state<number>();
  let hover = $state<number>();
  const chosen = $derived(selected ?? pick.actual.id);
  const focus = $derived(choices.find(row => row.actual.id === (hover ?? chosen)) ?? pick);
  const rate = $derived(showRates && candidateRate(focus.actual, player, prefs.rating));
  const route = $derived(previewMove(game.position, move(focus.actual.id)));
  const proof = $derived(resultReading(focus.actual, true, hasSteps(prefs.rating)));
  const label = $derived(sharesPick(focus, pick) ? pickLabel(pick, prefs.rating) : '候选');

  function move(id: number) {
    return { board: asBoardId(Math.floor(id / cells)), cell: asCellId(id % cells) };
  }
</script>

<div class="summary">
  <span>{label}</span>
  <strong><Mark {player} inline/>{route.move}</strong>
  {#if proof.result}
    {const description = $derived(resultText(focus.actual, false, hasSteps(prefs.rating)))}
    <b title={description}><span aria-hidden="true">{proof.text}</span><span class="sr-only">{description}</span></b>
  {/if}
  <strong class="score">{points(focus.actual.estimate)}</strong>
</div>
<div class="route truncate" title={route.effects}>{route.reply}{route.effects ? ' · ' + route.effects : ''}</div>
{#if showRates}
  <RateBar rate={rate && rate.ready ? rate : null} empty="暂无胜率"/>
{/if}
<SpecialEvidence entry={focus} {choices} label={id => describeMove(move(id))}/>

<div class={['choices scroll-y', { probability: showRates }]}>
  <div class="line heading">
    <span>候选落点 · {choices.length}</span><span>AI 估分</span>
    {#if showRates}<span>{player ? '后手' : '先手'}胜率</span>{/if}
  </div>
  {#each choices as entry (entry.actual.id)}
    {const id = $derived(entry.actual.id)}
    {const name = $derived(describeMove(move(id)))}
    {const value = $derived(showRates ? ratePct(candidateRate(entry.actual, player, prefs.rating), player) : null)}
    {const description = $derived(gradeText(entry, prefs.rating))}
    <button class={['line', { active: focus.actual.id === id }]} aria-pressed={chosen === id}
      title={name + ' · ' + description} aria-label={'查看' + name + '，' + description}
      onpointermove={event => { if (event.pointerType === 'mouse') hover = id; }}
      onpointerleave={() => hover = undefined}
      onclick={() => selected = id}>
      <span class="move">
        <MoveMarks {entry} step={game.track.cursor + 1} available={36}/>
        <span class="truncate">{name}</span>
      </span>
      <span>{points(entry.actual.estimate)}</span>
      {#if showRates}<span>{value === null ? '—' : value.toFixed(1) + '%'}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .summary, .summary strong, .move { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .summary { color: var(--fg-2); }
  .summary strong { font-size: 17px; color: var(--fg); }
  .summary .score { margin-left: auto; color: var(--accent-strong); }
  .route { margin: 4px 0 10px; color: var(--fg-2); }
  .choices { margin-top: 12px; max-height: min(360px, 42dvh); }
  .line {
    display: grid; grid-template-columns: minmax(0, 1fr) 64px; align-items: center;
    text-align: right; gap: 4px; padding: 0 8px; width: 100%; height: 36px;
    white-space: nowrap; border: 0; background: transparent; font-size: var(--fs-sm);
  }
  .probability .line { grid-template-columns: minmax(0, 1fr) 56px 66px; }
  .line > :first-child { text-align: left; }
  .heading { position: sticky; top: 0; z-index: 1; height: 28px; background: var(--surface-2); color: var(--fg-2); font-size: var(--fs-xs); }
  button[aria-pressed=true] { font-weight: 650; color: var(--accent-strong); }
  button.active { background: var(--accent-soft); }
</style>
