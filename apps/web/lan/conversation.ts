import type { WebSocket } from 'ws';
import type { Player, RoomOptions } from '@uttt/core';
import {
  AUDIO_BYTES, HISTORY_LIMIT, MAX_MICS, MESSAGE_LIMIT,
  type ChatLine, type TalkAction, type TalkEvent, type VoiceMode,
} from './protocol';

interface Peer {
  id: number;
  socket: WebSocket;
  mode: VoiceMode;
  nextText: number;
  nextFrame: number;
}

export class Conversation {
  readonly #peers = new Map<number, Peer>();
  readonly #history: ChatLine[] = [];
  #line = 0;

  constructor(
    private readonly options: () => RoomOptions,
    private readonly author: (id: number) => { name: string; player: Player | null },
  ) {}

  connect(id: number, socket: WebSocket): void {
    this.remove(id, 4001);
    const peer: Peer = { id, socket, mode: 'off', nextText: 0, nextFrame: 0 };
    this.#peers.set(id, peer);
    this.#send({ type: 'history', lines: this.#history }, peer);
    this.#people(peer);
    socket.on('close', () => { if (this.#peers.get(id) === peer) this.remove(id); });
    socket.on('message', (data: Buffer, binary) => {
      if (this.#peers.get(id) !== peer) return;
      if (binary) return this.#relay(peer, data);
      let action: TalkAction;
      try { action = JSON.parse(data.toString()); }
      catch { return this.remove(id, 1007); }
      if (action?.type === 'say') this.#say(peer, action.text);
      else if (action?.type === 'voice') this.#voice(peer, action.mode);
      else this.remove(id, 1008);
    });
  }

  #send(event: TalkEvent, only?: Peer) {
    const data = JSON.stringify(event);
    if (only) only.socket.send(data);
    else for (const { socket } of this.#peers.values()) socket.send(data);
  }

  #say(peer: Peer, raw: string) {
    const text = typeof raw === 'string' ? raw.replace(/\s+/gu, ' ').trim() : '';
    const now = Date.now();
    const error = !this.options().allowChat ? '房主已关闭文字聊天。'
      : !text || text.length > MESSAGE_LIMIT || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(text)
        ? `请发送 1 至 ${MESSAGE_LIMIT} 个字的普通文字。`
      : peer.nextText > now + 2000 ? '发送太快，请稍后再试。' : '';
    if (error) return this.#send({ type: 'error', source: 'say', message: error }, peer);
    peer.nextText = Math.max(peer.nextText, now) + 500;
    const line = { id: ++this.#line, at: now, from: peer.id, ...this.author(peer.id), text };
    this.#history.push(line);
    if (this.#history.length > HISTORY_LIMIT) this.#history.shift();
    this.#send({ type: 'line', line });
  }

  #people(only?: Peer) {
    const peers = Array.from(this.#peers.values())
      .filter(p => p.mode !== 'off').map(p => ({ id: p.id, mic: p.mode === 'speak' }));
    this.#send({ type: 'people', peers }, only);
  }

  #voice(peer: Peer, mode: VoiceMode) {
    if (mode !== 'listen' && mode !== 'speak' && mode !== 'off') return this.remove(peer.id, 1008);
    if (mode === peer.mode) return;
    if (mode !== 'off' && !this.options().allowVoice) {
      return this.#send({ type: 'error', source: 'voice', message: '房主已关闭语音。' }, peer);
    }
    if (mode === 'speak' && Array.from(this.#peers.values()).filter(p => p.mode === 'speak').length >= MAX_MICS) {
      return this.#send({ type: 'error', source: 'voice', message: `已有 ${MAX_MICS} 人开麦，请稍后再试。` }, peer);
    }
    peer.mode = mode;
    this.#people();
  }

  #relay(peer: Peer, data: Buffer) {
    if (peer.mode !== 'speak' || data.length !== AUDIO_BYTES || !this.options().allowVoice) return;
    const now = Date.now();
    if (peer.nextFrame > now + 240) return;
    peer.nextFrame = Math.max(now - 80, peer.nextFrame) + 40;
    data.writeUInt32LE(peer.id);
    for (const listener of this.#peers.values()) {
      if (listener !== peer && listener.mode !== 'off' && listener.socket.bufferedAmount < AUDIO_BYTES * 8) {
        listener.socket.send(data);
      }
    }
  }

  silence() {
    for (const peer of this.#peers.values()) peer.mode = 'off';
    this.#send({ type: 'silenced' });
    this.#people();
  }

  remove(id: number, code = 1000) {
    const peer = this.#peers.get(id);
    if (!peer) return;
    this.#peers.delete(id);
    peer.socket.close(code);
    if (peer.mode !== 'off') this.#people();
  }

  close() {
    for (const { socket } of this.#peers.values()) socket.close(4003);
    this.#peers.clear();
    this.#history.length = 0;
  }
}
