<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import { CANDIDATE_MARKS, describeSetting, withDefaults, type SettingDef, type Settings } from '@uttt/core';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import { stamp } from '../motion';
  import { ratings } from '../ai/ratings.svelte';
  import {
    banStyle, board, boardCurrent, boardHover, bothMarks, candidateStyle, exact,
    odds, oddsMode, oddsPatch, showBlindSpots, visibility,
  } from '../ai/ratingSettings';
  import RatingMark from '../match/RatingMark.svelte';
  import ResultMark from '../match/ResultMark.svelte';
  import InlineSetting from './InlineSetting.svelte';
  import SettingBar from './SettingBar.svelte';
  import SettingHelp from './SettingHelp.svelte';
  import { locate } from './locate';

  let { general = false }: { general?: boolean } = $props();
  type Row = readonly [SettingDef, ComponentProps<typeof InlineSetting>['icon']];
  const candidates: Row[] = [[CANDIDATE_MARKS, 'board'], [candidateStyle, 'chart'], [exact, 'check'], [bothMarks, 'rating']];
  const readings: Row[] = [
    [odds, 'chart'], [visibility, 'eye'], [showBlindSpots, 'eye'],
    [board, 'history'], [boardCurrent, 'hint'], [boardHover, 'eye'],
  ];
  const values = $derived<Settings>({
    ...prefs.rating, odds: oddsMode(prefs.rating), hintMarks: prefs.appSettings['hintMarks']!,
  });
  const temporary = $derived(ratings.liveVisible && values['visibility'] !== 'always');

  function apply({ hintMarks, odds: mode, ...changes }: Settings) {
    if (hintMarks !== undefined) prefs.setAppSettings({ hintMarks });
    if ('visibility' in changes) ratings.hideForGame();
    if (mode !== undefined) Object.assign(changes, oddsPatch(String(mode)));
    if (Object.keys(changes).length) prefs.setRating(changes);
  }
</script>

{#snippet group(title: string, rows: Row[])}
  {const fields = $derived(rows.map(([field]) => field))}
  <section class="block">
    <SettingBar group={title} scope={game.shared ? '仅本机' : undefined}
      disabled={fields.every(field => field.default === values[field.key])}
      onreset={() => apply(withDefaults(fields, {}))}>
      {#snippet help()}
        <SettingHelp {title} items={fields.map(f => [f.label, describeSetting(f, values)] as const)}/>
      {/snippet}
    </SettingBar>
    {#each rows as [field, icon] (field.key)}
      <InlineSetting {field} {values} {icon} locate={field === odds ? locate('odds') : undefined}
        onchange={value => apply({ [field.key]: value })}>
        {#if field === bothMarks || field === showBlindSpots}
          {#key values[field.key]}
            <span class="sample" in:stamp aria-hidden="true">
              {#if field === showBlindSpots}
                <RatingMark grade={values[field.key] ? 'blind' : 'best'} size={18}/>
              {:else}
                {#if values[field.key] || !values['exactRates']}<RatingMark grade="best" size={18}/>{/if}
                {#if values[field.key] || values['exactRates']}<ResultMark result="draw" size={18}/>{/if}
              {/if}
            </span>
          {/key}
        {/if}
      </InlineSetting>
      {#if field === visibility && !game.notStarted && game.room.ratesAllowed}
        {#if ratings.permission}
          <p class="tone-warning">{ratings.permission}</p>
        {:else if temporary || ratings.hidden}
          <button class="minor temporary" onclick={() => temporary ? ratings.hideForGame() : ratings.revealForGame()}>
            {temporary ? '结束本局临时查看' : '仅本局显示'}
          </button>
        {/if}
      {/if}
    {/each}
  </section>
{/snippet}

{#if general}
  {@render group('棋盘', [[banStyle, 'ban']])}
{:else}
  {@render group('候选与读数', candidates)}
  {@render group('胜率与评级', readings)}
{/if}

<style>
  .block { display: grid; min-width: 0; gap: 3px; }
  .sample { display: flex; align-items: center; gap: 2px; transform-origin: left center; }
  .temporary { justify-self: end; padding: 3px 0 5px; font-size: var(--fs-sm); }
</style>
