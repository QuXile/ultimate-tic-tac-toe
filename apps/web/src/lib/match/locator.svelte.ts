import type { Player } from '@uttt/core';
import { ratings } from '../ai/ratings.svelte';
import { hasSteps } from '../ai/ratingSettings';
import { game } from '../game.svelte';
import { params } from '../params.svelte';
import { prefs } from '../prefs.svelte';
import { playerName } from '../settings/format';
import { adjacent, reviewGroups, type ReviewGroup, type ReviewKey } from './reviewList';

type Side = Player | 'both';

// 定位只移动当前页面的棋谱光标。筛选改变时保留棋谱上下文，不跟着后台结果跳步。
class MoveLocator {
  key = $state<ReviewKey | ''>('');
  side = $state<Side>('both');
  origin = $state(0);
  through = $state<number | null>(null);
  readonly groups = $derived.by(() => {
    const notes = game.rows.filter(row => row.note).map(row => row.step);
    const distances = hasSteps(prefs.rating);
    return reviewGroups(ratings.entries, prefs.rating, notes).filter(group => {
      if (group.key === 'note') return true;
      if (!ratings.limit) return false;
      return distances || group.key !== 'fastest' && group.key !== 'longest';
    });
  });
  // 统计入口记录的是点击时的截止步。房间权限始终以当前可见的评级为限。
  readonly end = $derived(Math.min(game.track.max, this.through ?? Infinity));
  readonly filters = $derived(this.groups.map(group => ({
    ...group, steps: group.steps.filter(n => n <= this.end && (this.side === 'both' || game.rows[n - 1]?.player === this.side)),
  })));
  readonly active = $derived(this.key ? this.filters.find(group => group.key === this.key) : undefined);
  readonly matches = $derived(this.active?.steps ?? []);
  readonly index = $derived(this.matches.indexOf(game.track.cursor) + 1);
  readonly label = $derived((this.side === 'both' ? '' : playerName(this.side) + ' · ') +
    (this.active?.section === 'ai' ? 'AI ' : '') + (this.active?.title ?? ''));

  choose(group: ReviewGroup) {
    if (!this.key) this.origin = game.track.cursor;
    this.key = group.key;
  }

  fromStats(key: ReviewKey, side: Side, first: number) {
    this.origin = game.track.cursor;
    this.through = this.origin;
    this.side = side;
    this.key = key;
    params.forgetDetail('analysisStats');
    game.setPosition(first);
  }

  jump(backwards = false) {
    const next = adjacent(this.matches, game.track.cursor, backwards);
    if (next !== undefined && next !== game.track.cursor) game.setPosition(next);
    return next;
  }

  // 切换分支保留分类和棋手，原分支的范围与返回位置不再适用。
  rebase() {
    this.through = null;
    this.origin = game.track.cursor;
    game.previewMatch(null);
  }

  clear(restore = false) {
    if (restore && this.key && this.origin <= game.track.max) game.setPosition(this.origin);
    this.key = '';
    this.side = 'both';
    this.through = null;
    game.previewMatch(null);
    params.forgetDetail('locator');
  }
}

export const locator = new MoveLocator();
