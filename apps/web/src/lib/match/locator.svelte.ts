import type { Player } from '@uttt/core';
import { ratings } from '../ai/ratings.svelte';
import { hasSteps } from '../ai/ratingSettings';
import { game } from '../game.svelte';
import { params } from '../params.svelte';
import { prefs } from '../prefs.svelte';
import { playerName } from '../settings/format';
import { analysis } from './analysisView.svelte';
import { adjacent, reviewGroups, type ReviewGroup, type ReviewHit, type ReviewKey } from './reviewList';

type Side = Player | 'both';

// 筛选改变时保留棋谱上下文，不跟着后台结果跳步。
class MoveLocator {
  key = $state<ReviewKey | ''>('');
  side = $state<Side>('both');
  all = $state(false);
  origin = $state(0);
  through = $state<number | null>(null);
  #groups(all: boolean) {
    const notes = game.rows.filter(row => row.note).map(row => row.step);
    const distances = hasSteps(prefs.rating);
    return reviewGroups(ratings.entries, prefs.rating, notes, all).filter(group => {
      if (group.key === 'note') return true;
      if (!ratings.limit) return false;
      return distances || group.key !== 'fastest' && group.key !== 'longest';
    });
  }
  // 分支统计始终基于实战，按需展开全部候选。
  readonly groups = $derived(this.#groups(false));
  readonly #source = $derived(this.all && ratings.limit ? this.#groups(true) : this.groups);
  // 统计入口记录的是点击时的截止步。房间权限始终以当前可见的评级为限。
  readonly end = $derived(Math.min(game.track.max, this.through ?? Infinity));
  readonly filters = $derived(this.#source.map(group => ({
    ...group, hits: group.hits.filter(({ step }) => step <= this.end && (this.side === 'both' || game.rows[step - 1]?.player === this.side)),
  })));
  readonly active = $derived(this.key ? this.filters.find(group => group.key === this.key) : undefined);
  readonly hits = $derived(this.active?.hits ?? []);
  readonly matches = $derived([...new Set(this.hits.map(hit => hit.step))]);
  readonly candidates = $derived(this.all && this.active?.section !== 'other');
  readonly #current = $derived({
    step: game.track.cursor,
    id: this.candidates && params.analyzing && analysis.chosen !== analysis.played ? analysis.chosen : undefined,
  });
  readonly index = $derived(this.hits.findIndex(hit => hit.step === this.#current.step && hit.id === this.#current.id) + 1);
  readonly label = $derived((this.candidates ? '全部着法 · ' : '') + (this.side === 'both' ? '' : playerName(this.side) + ' · ') +
    (this.active?.section === 'ai' ? 'AI ' : '') + (this.active?.title ?? ''));

  choose(group: ReviewGroup) {
    if (!this.key) this.origin = game.track.cursor;
    this.key = group.key;
  }

  fromStats(key: ReviewKey, side: Side, first: number) {
    this.origin = game.track.cursor;
    this.through = this.origin;
    this.all = false;
    this.side = side;
    this.key = key;
    params.forgetDetail('analysisStats');
    game.setPosition(first);
  }

  // 分析页可能仍在异步载入。只让本次选步接收对应的候选，不在换步或切分支后沿用。
  #pending?: { location: string; reselected: number; id: number };
  select({ step, id }: ReviewHit) {
    this.#pending = undefined;
    if (id === undefined) return game.setPosition(step);
    if (!this.hits.some(hit => hit.step === step && hit.id === id)) return;
    ratings.inspect(step);
    this.#pending = { location: analysis.location, reselected: game.reselected, id };
  }

  takeCandidate() {
    const pending = this.#pending;
    this.#pending = undefined;
    if (pending && pending.location === analysis.location && pending.reselected === game.reselected &&
        analysis.byId.has(pending.id)) return pending.id;
  }

  jump(backwards = false) {
    const next = adjacent(this.hits, this.#current, backwards);
    if (next && (this.hits.length > 1 || !this.index)) this.select(next);
    return next?.step;
  }

  // 切换分支保留分类和棋手，原分支的范围与返回位置不再适用。
  rebase() {
    this.#pending = undefined;
    this.through = null;
    this.origin = game.track.cursor;
    game.previewMatch(null);
  }

  clear(restore = false) {
    if (restore && this.key && this.origin <= game.track.max) game.setPosition(this.origin);
    this.key = '';
    this.#pending = undefined;
    this.all = false;
    this.side = 'both';
    this.through = null;
    game.previewMatch(null);
    params.forgetDetail('locator');
  }
}

export const locator = new MoveLocator();
