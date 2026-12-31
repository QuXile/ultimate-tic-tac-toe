import {
  Session, activeOf, asBoardId, asCellId, isTrial, nextRound, ruleById,
  type ActionResult, type AIHost, type Archive, type MatchConfig, type RoomOptions,
} from '@uttt/core';
import type { GameCommand } from './protocol';
import { matchIssue, modelsFor } from '../models/catalog';

export class PrivateRoom {
  session: Session<unknown>;
  get models() { return this.session.models!; }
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
  }

  #create(config: MatchConfig, archive?: Archive, started = !!archive) {
    const rule = ruleById(config.ruleId);
    const game = new Session(rule, this.createHost(config.ruleId), config, this.options);
    game.setModels(modelsFor(config.settings));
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
    this.round++;
    this.changed();
  }

  act(command: GameCommand): ActionResult {
    const game = this.session;
    const { archive } = game.state;
    if (command.action === 'again' && !isTrial(archive)) {
      const issue = matchIssue(archive.config.seats, this.models);
      if (issue) return { ok: false, error: issue.message };
    }
    switch (command.action) {
      case 'start': return game.start();
      case 'pause': return game.pause();
      case 'move':
      case 'forkMove':
      case 'trialMove':
      case 'substitute': {
        const move = { board: asBoardId(command.board), cell: asCellId(command.cell) };
        if (command.action === 'forkMove' || command.action === 'trialMove')
          return game.forkMove(move, command.branch, command.at, command.action === 'trialMove');
        return command.action === 'move' ? game.play(move, command.from) : game.substitute(move, command.fork);
      }
      case 'note': return game.setNote(command.step - 1, command.text, command.branch);
      case 'seat': return game.setSeat(command.player, command.seat);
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
