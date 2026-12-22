import {
  Session, activeOf, asBoardId, asCellId, isTrial, nextRound, ruleById,
  type ActionResult, type AIHost, type Archive, type MatchConfig, type RoomOptions,
} from '@uttt/core';
import type { GameCommand } from './protocol';
import { matchIssue, modelsFor, seatIssue, type ModelSet } from '../models/catalog';

export class PrivateRoom {
  session: Session<unknown>;
  models: ModelSet;
  round = 1;

  constructor(
    config: MatchConfig,
    public options: RoomOptions,
    private readonly createHost: (ruleId: string) => AIHost,
    private readonly changed: (previous?: Archive) => void,
    archive?: Archive,
    started = !!archive,
  ) {
    this.session = this.#create(config, archive, started);
    this.models = modelsFor(config.ruleId, config.settings);
  }

  #create(config: MatchConfig, archive?: Archive, started = !!archive) {
    const rule = ruleById(config.ruleId);
    const game = new Session(rule, this.createHost(config.ruleId), config, this.options);
    if (archive) {
      const result = game.load(archive, started ? 'paused' : 'idle');
      if (!result.ok) {
        game.dispose();
        throw new Error(result.error);
      }
    }
    let previous = game.state.archive;
    game.subscribe(() => {
      const before = previous;
      previous = game.state.archive;
      this.changed(before);
    });
    return game;
  }

  replace(config: MatchConfig, archive?: Archive) {
    const next = this.#create(config, archive);
    this.session.dispose();
    this.session = next;
    this.models = modelsFor(config.ruleId, config.settings);
    this.round++;
    this.changed();
  }

  act(command: GameCommand): ActionResult {
    const game = this.session;
    const { archive } = game.state;
    if ((command.action === 'start' || command.action === 'again') && !isTrial(archive)) {
      const error = matchIssue(archive.config.seats, this.models);
      if (error) return { ok: false, error };
    }
    switch (command.action) {
      case 'start': return game.start();
      case 'pause': return game.pause();
      case 'move': return game.play({ board: asBoardId(command.board), cell: asCellId(command.cell) });
      case 'note': return game.setNote(command.step - 1, command.text, command.branch);
      case 'seat': {
        const error = seatIssue(command.seat, this.models);
        return error ? { ok: false, error } : game.setSeat(command.player, command.seat);
      }
      case 'swap': return game.swapSeats();
      case 'undo': return game.undoTo(command.to, command.branch);
      case 'fork':
      case 'switch':
      case 'delete': {
        const before = game.state.archive.branch;
        const result = command.action === 'fork' ? game.createBranch(command.at, command.trial, command.branch)
          : command.action === 'switch' ? game.switchBranch(command.branch) : game.deleteBranch(command.branch);
        const { archive } = game.state;
        if (archive.branch !== before) {
          if (archive.cursor !== activeOf(archive)) game.jumpTo(activeOf(archive));
          if (isTrial(archive) && !game.progress().outcome) game.start();
        }
        return result;
      }
      case 'options':
        this.options = command.options;
        game.setOptions(command.options);
        return { ok: true };
      case 'again': {
        if (isTrial(game.state.archive)) return { ok: false, error: '请先退出推演，再重新开始。' };
        const current = game.progress();
        if (!current.outcome && !current.error) return { ok: false, error: '本局还未结束。' };
        this.replace(nextRound(current));
        return this.session.start();
      }
    }
  }
}
