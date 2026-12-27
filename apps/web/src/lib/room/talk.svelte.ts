import { AUDIO_BYTES, HISTORY_LIMIT, MAX_MICS, type ChatLine, type TalkAction, type TalkEvent, type Ticket, type VoicePeer } from '../../../lan/protocol';
import { Voice } from './voice.svelte';

export const canSpeak = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && 'AudioWorkletNode' in window;

export class Talk {
  open = $state(false);
  status = $state<'connecting' | 'ready' | 'lost' | 'taken'>('connecting');
  lines = $state.raw<ChatLine[]>([]);
  peers = $state.raw<VoicePeer[]>([]);
  voice = $state.raw<Voice | null>(null);
  draft = $state('');
  sending = $state(false);
  notice = $state('');
  #me = 0;
  #seen = $state(-1);
  #socket?: WebSocket;
  #retry?: ReturnType<typeof setTimeout>;
  #pending = '';

  readonly unread = $derived(this.lines.filter(line => line.id > this.#seen && line.from !== this.#me).length);
  readonly micFull = $derived(this.voice?.mic === 'off' && this.peers.filter(peer => peer.mic).length >= MAX_MICS);

  read() {
    this.#seen = this.lines.at(-1)?.id ?? 0;
  }

  connect(ticket: Ticket, origin: string) {
    this.disconnect();
    this.#me = ticket.id;
    this.status = 'connecting';
    let socket: WebSocket;
    try { socket = this.#socket = new WebSocket((origin || location.origin).replace(/^http/, 'ws') + '/talk'); }
    catch {
      this.status = 'taken';
      return;
    }
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => socket.send(JSON.stringify({ code: ticket.code, token: ticket.token }));
    socket.onmessage = ({ data }) => {
      if (socket !== this.#socket) return;
      if (typeof data === 'string') this.#receive(JSON.parse(data) as TalkEvent);
      else this.voice?.play(data);
    };
    socket.onclose = ({ code }) => {
      if (socket !== this.#socket) return;
      this.disconnect();
      if (code === 4001 || code === 4003) this.status = 'taken';
      else this.#retry = setTimeout(() => this.connect(ticket, origin), 2500);
    };
  }

  #receive(event: TalkEvent) {
    switch (event.type) {
      case 'history':
        this.lines = event.lines;
        if (this.#seen < 0) this.read();
        this.status = 'ready';
        break;
      case 'line':
        this.lines = [...this.lines, event.line].slice(-HISTORY_LIMIT);
        if (event.line.from === this.#me) {
          if (this.draft === this.#pending) this.draft = '';
          this.sending = false;
        }
        break;
      case 'people':
        this.peers = event.peers;
        break;
      case 'silenced':
        this.endVoice('房主已关闭语音。');
        break;
      case 'error':
        if (event.source === 'say') this.sending = false;
        else this.voice?.stopMic();
        this.notice = event.message;
    }
  }

  #send(action: TalkAction) {
    if (this.#socket?.readyState !== WebSocket.OPEN || this.status !== 'ready') return false;
    this.#socket.send(JSON.stringify(action));
    return true;
  }

  say() {
    if (this.sending || !this.draft.trim()) return;
    if (this.#send({ type: 'say', text: this.draft.trim() })) {
      this.#pending = this.draft;
      this.sending = true;
      this.notice = '';
    }
  }

  async joinVoice() {
    if (this.voice || this.status !== 'ready') return;
    this.notice = '';
    try {
      const voice = this.voice = new Voice(this.#me);
      await voice.context.resume();
      if (this.voice === voice && !this.#send({ type: 'voice', mode: 'listen' })) this.endVoice();
    } catch {
      this.endVoice();
      this.notice = '无法播放语音，请检查浏览器的声音权限。';
    }
  }

  async toggleMic() {
    const { voice } = this;
    if (!voice || !canSpeak || this.micFull) return;
    this.notice = '';
    if (voice.mic !== 'off') {
      voice.stopMic();
      this.#send({ type: 'voice', mode: 'listen' });
      return;
    }
    try {
      const started = await voice.startMic(frame => {
        const socket = this.#socket;
        if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < AUDIO_BYTES * 4) socket.send(frame);
      }, () => {
        voice.stopMic();
        this.#send({ type: 'voice', mode: 'listen' });
        this.notice = '麦克风已断开，可以重新开麦。';
      });
      if (started && !this.#send({ type: 'voice', mode: 'speak' })) voice.stopMic();
    } catch (error) {
      this.notice = error instanceof DOMException && error.name === 'NotAllowedError'
        ? '未获麦克风权限，可在浏览器中允许后重试。' : '无法使用麦克风，请检查设备和浏览器权限。';
    }
  }

  endVoice(reason = '') {
    if (!this.voice) return;
    this.#send({ type: 'voice', mode: 'off' });
    this.voice.close();
    this.voice = null;
    this.notice = reason;
  }

  disconnect() {
    clearTimeout(this.#retry);
    this.endVoice('连接中断，已退出语音。');
    this.#socket?.close();
    this.#socket = undefined;
    this.status = 'lost';
    this.peers = [];
    this.sending = false;
  }

  reset() {
    this.disconnect();
    this.lines = [];
    this.#seen = -1;
    this.draft = this.#pending = this.notice = '';
    this.open = false;
  }
}
