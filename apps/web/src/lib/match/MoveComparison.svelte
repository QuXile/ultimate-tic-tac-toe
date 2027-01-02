<script lang="ts">
  import type { Assessment } from '@uttt/core';
  import { ratings } from '../ai/ratings.svelte';
  import { previewMove } from '../board/preview';
  import { probabilityText } from '../decide/rate';
  import { prefs } from '../prefs.svelte';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';
  import RateBar from '../RateBar.svelte';
  import { analysis as view } from './analysisView.svelte';
  import { resultNames, solved, tempoMark, visibleMarks } from './marks';
  import MissingMark from './MissingMark.svelte';
  import RatingMark from './RatingMark.svelte';
  import ResultMark from './ResultMark.svelte';
  import SpecialEvidence from './SpecialEvidence.svelte';
  import {
    aiReading, assessmentLoss, changeText, checkText, conflictChoice, explanation, lossText,
    points, resultText, stepEvidence, takeaway, tempoLabel,
  } from './ratingText';

  const entry = $derived(view.entry);
  const change = $derived(ratings.changes[view.step - 1]);
  const moves = $derived<Assessment[]>(!entry ? [] : view.alternate ? [entry, view.alternate] : [entry]);
  const summary = $derived(entry && takeaway(entry, entry.analysis, id => view.label(id), prefs.rating));
  const disagreement = $derived(entry && conflictChoice(entry));
</script>

{#if entry && view.row}
  {#if view.ranked.length > 1}
    <div class="summary">
      <strong><Mark player={view.row.player} hollow={view.row.hollow} inline/>{summary}</strong>
      <select aria-label="选择对照落点" value={view.chosen === view.played ? '' : String(view.chosen)}
        onchange={e => view.pin(e.currentTarget.value ? Number(e.currentTarget.value) : undefined)}>
        <option value="">{view.chosen !== view.played ? '恢复默认' : '选择对照'}</option>
        {#each view.ranked as row (row.actual.id)}
          {#if row.actual.id !== view.played}
            <option value={String(row.actual.id)}>{view.label(row.actual.id)}</option>
          {/if}
        {/each}
      </select>
    </div>
  {/if}
  {#if disagreement && !moves.some(move => move.actual.id === disagreement?.id)}
    <p class="tone-warning">
      AI 首选中的{view.label(disagreement.id)}已证有损失。
      <button class="minor" onclick={() => view.pin(disagreement?.id)}>查看对照</button>
    </p>
  {/if}
  {#if change}<p class="tone-warning">{changeText(change)}</p>{/if}

  <table class="num" aria-label="落子方的估分与求解结果">
    <thead>
      <tr>
        <th scope="col">落点</th>
        {#each moves as move, i}
          <th scope="col" class={{ comparing: !!i && view.comparing }}>
            <span class={{ actual: !i }}>{i ? view.alternateLabel : '实着'}</span> {view.label(move.actual.id)}
          </th>
        {/each}
      </tr>
    </thead>
    <tbody>
      <tr>
        <th scope="row">AI 评级</th>
        {#each moves as move}
          {const symbol = $derived(visibleMarks(move, prefs.rating).ai)}
          <td>
            <span class="badge">
              {#if symbol === 'missing'}<MissingMark size={17} active={ratings.estimating(view.step)}/>
              {:else if symbol}<RatingMark grade={symbol} size={17}/>{/if}
              {aiReading(move, prefs.rating)}
            </span>
          </td>
        {/each}
      </tr>
      <tr>
        <th scope="row">AI 估分</th>
        {#each moves as move}<td><b>{points(move.actual.estimate)}</b></td>{/each}
      </tr>
      {#if entry.ai}
        <tr>
          <th scope="row">AI 损失</th>
          {#each moves as move}<td>{move.ai ? lossText(move.ai.loss) : '—'}</td>{/each}
        </tr>
      {/if}
    </tbody>
    <tbody>
      <tr>
        <th scope="row">求解结果</th>
        {#each moves as move}
          {const result = $derived(solved(move.actual))}
          {const tempo = $derived(tempoMark(move, prefs.rating))}
          <td>
            {#if result}
              <span class={['badge', { win: result === 'win', loss: result === 'loss' }]} title={resultNames[result]}>
                <ResultMark {result} size={17} {tempo}/>
                <span aria-hidden="true">{resultText(move.actual, true, view.distances)}</span>
                <span class="sr-only">{resultText(move.actual, false, view.distances)}</span>
              </span>
              {#if tempo}<small>{tempoLabel(move)}</small>{/if}
            {:else}<span class="unknown">未确定</span>{/if}
          </td>
        {/each}
      </tr>
      {#if moves.some(move => move.loss !== null)}
        <tr>
          <th scope="row">求解损失</th>
          {#each moves as move}<td class={{ loss: !!move.loss }}>{assessmentLoss(move)}</td>{/each}
        </tr>
      {/if}
    </tbody>
  </table>

  {#each moves as move, i (move.actual.id)}
    {const c = $derived(move.actual)}
    {const route = $derived(previewMove(view.before, view.move(c.id)))}
    {const rate = $derived(ratings.showRates && view.rateAt(c.id))}
    {const checks = $derived(checkText(move))}
    <section>
      <h3>
        <span class={{ actual: !i }}>{i ? view.alternateLabel : '实着'}</span>{route.move}
        {#if rate && rate.ready}
          <small>{rate.source === 'end' ? '终局' : rate.source === 'proved' ? '已证' :
            rate.source === 'adjusted' ? '界限修正' : c.rawRates ? 'AI 已校准' : 'AI 预测'}{rate.split ? ' · 和棋平分' : ''}</small>
        {/if}
      </h3>
      {#if rate && rate.source !== 'hidden'}
        {#if rate.ready}<RateBar {rate} compact/>{/if}
        {#if c.rates && c.estimate !== undefined}
          {#if rate.source !== 'end' && (rate.source !== 'estimate' || rate.split)}
            <p class="raw">{c.rawRates ? '校准后' : 'AI 预测'} · {probabilityText(c.rates)}</p>
          {/if}
          {#if c.rawRates}<p class="raw">校准前 · {probabilityText(c.rawRates)}</p>{/if}
        {/if}
      {/if}
      <p class="route"><Icon name="route" size={14}/><span>{[route.reply, route.effects].filter(Boolean).join(' · ')}</span></p>
      <SpecialEvidence entry={move} choices={view.ranked} label={id => view.label(id)}/>
      {const reason = $derived(explanation(move))}
      {#if reason}<p>{reason}</p>{/if}
      {#if view.distances && (c.exact || c.steps) && !(rate && rate.source === 'end')}
        <p>{stepEvidence(c, view.solving)}{c.propagated ? ' 含反推证明。' : ''}</p>
      {:else if c.propagated}<p>含反推证明。</p>{/if}
      {#if checks || move.ai?.unstable}
        <p class="tone-warning">{checks || '两次复查的损失差较大。'}</p>
      {/if}
    </section>
  {/each}
{/if}

<style>
  .summary, .badge, h3, .route { display: flex; align-items: center; gap: 6px; }
  .summary { justify-content: space-between; gap: 10px; }
  strong { font-size: var(--fs-md); font-weight: 600; text-wrap: pretty; }
  strong :global(svg) { margin-right: 4px; }
  select { flex: none; padding: 4px; font-size: var(--fs-xs); min-height: 28px; color: var(--accent-strong); }
  table { width: 100%; table-layout: fixed; border-spacing: 0; }
  .summary + table, p + table { margin-top: 12px; }
  th, td { padding: 6px; vertical-align: middle; text-align: center; overflow-wrap: anywhere; }
  th:first-child { width: 76px; text-align: left; font-weight: 450; color: var(--fg-2); }
  thead th { background: var(--surface-2); font-weight: 600; transition: background-color var(--dur); }
  .comparing { background: var(--accent-soft); }
  thead th:first-child { border-radius: var(--r-sm) 0 0 var(--r-sm); }
  thead th:last-child { border-radius: 0 var(--r-sm) var(--r-sm) 0; }
  thead th span, h3 span { display: inline-block; font-size: var(--fs-xs); color: var(--accent-strong); }
  .actual { color: var(--warn); }
  tbody + tbody tr:first-child > * { border-top: 1px solid var(--line); }
  .badge { justify-content: center; font-weight: 550; line-height: 1.4; }
  .badge :global(svg), .route :global(svg) { flex: none; }
  .win, .route { color: var(--accent-strong); }
  .loss { color: var(--danger); }
  .unknown, small, p:not(.tone-warning) { color: var(--fg-2); }
  small, .raw { font-size: var(--fs-xs); font-weight: 450; }
  section { margin-top: 10px; padding-top: 12px; border-top: 1px solid var(--line); }
  h3 { font-weight: 600; font-size: var(--fs-md); margin: 0 0 6px; }
  h3 small { margin-left: auto; }
  p { margin: 6px 0 0; text-wrap: pretty; }
  .route { align-items: baseline; }
  .route :global(svg) { align-self: flex-start; margin-top: 3px; }
  @container (max-width: 370px) {
    strong, h3 { font-size: var(--fs-sm); }
    th, td { padding: 5px 2px; font-size: var(--fs-xs); }
    th:first-child { width: 57px; padding-left: 4px; }
    thead th span { display: block; }
    .badge { gap: 3px; }
    h3 { flex-wrap: wrap; gap: 4px; }
  }
</style>
