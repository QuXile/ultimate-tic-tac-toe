import { SvelteSet } from 'svelte/reactivity';
import { AUDIO_BYTES, AUDIO_RATE, AUDIO_SAMPLES } from '../../../lan/protocol';

export class Voice {
  readonly context = new AudioContext({ latencyHint: 'interactive' });
  readonly #volume = this.context.createGain();
  readonly #next = new Map<number, number>();
  readonly #activity = new Map<number, ReturnType<typeof setTimeout>>();
  #worklet?: Promise<void>;
  #capture?: AudioWorkletNode;
  #source?: MediaStreamAudioSourceNode;
  #stream?: MediaStream;
  #attempt = 0;
  mic = $state<'off' | 'asking' | 'on'>('off');
  muted = $state(false);
  readonly silenced = new SvelteSet<number>();
  speaking = $state.raw<number[]>([]);

  constructor(private readonly me: number) {
    this.#volume.connect(this.context.destination);
  }

  muteOutput() {
    this.muted = !this.muted;
    this.#volume.gain.value = this.muted ? 0 : 1;
  }

  toggleMember(id: number) {
    if (!this.silenced.delete(id)) this.silenced.add(id);
  }

  #active(id: number) {
    const timer = this.#activity.get(id);
    if (!timer) this.speaking = [...this.speaking, id];
    else clearTimeout(timer);
    this.#activity.set(id, setTimeout(() => {
      this.#activity.delete(id);
      this.#next.delete(id);
      this.speaking = this.speaking.filter(member => member !== id);
    }, 350));
  }

  play(data: ArrayBuffer) {
    if (data.byteLength !== AUDIO_BYTES || this.context.state !== 'running') return;
    const id = new DataView(data).getUint32(0, true);
    this.#active(id);
    if (this.muted || this.silenced.has(id)) return;
    const ctx = this.context;
    const next = this.#next.get(id) ?? 0;
    if (next > ctx.currentTime + 0.24) return;
    const samples = new Int16Array(data, 4);
    const buffer = ctx.createBuffer(1, AUDIO_SAMPLES, AUDIO_RATE);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i]! / 32768;
    const start = next > ctx.currentTime ? next : ctx.currentTime + 0.06;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#volume);
    source.start(start);
    this.#next.set(id, start + buffer.duration);
  }

  async startMic(send: (frame: ArrayBuffer) => void, ended: () => void) {
    const id = ++this.#attempt;
    this.mic = 'asking';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (id !== this.#attempt) {
        stream.getTracks().forEach(track => track.stop());
        return false;
      }
      this.#stream = stream;
      stream.getAudioTracks()[0]!.onended = ended;
      const ctx = this.context;
      this.#worklet ??= ctx.audioWorklet.addModule(new URL('./mic.js', import.meta.url)).catch(error => {
        this.#worklet = undefined;
        throw error;
      });
      await this.#worklet;
      if (id !== this.#attempt) return false;
      const capture = this.#capture = new AudioWorkletNode(ctx, 'uttt-mic', {
        channelCount: 1, channelCountMode: 'explicit',
        processorOptions: { rate: AUDIO_RATE, samples: AUDIO_SAMPLES },
      });
      capture.onprocessorerror = ended;
      capture.port.onmessage = ({ data }) => {
        if (this.mic !== 'on') return;
        this.#active(this.me);
        send(data);
      };
      this.#source = ctx.createMediaStreamSource(stream);
      this.#source.connect(capture).connect(ctx.destination);
      this.mic = 'on';
      return true;
    } catch (error) {
      if (id !== this.#attempt) return false;
      this.stopMic();
      throw error;
    }
  }

  stopMic() {
    this.#attempt++;
    this.mic = 'off';
    this.#stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    this.#stream = undefined;
    this.#source?.disconnect();
    this.#source = undefined;
    if (this.#capture) {
      this.#capture.onprocessorerror = null;
      this.#capture.port.close();
      this.#capture.disconnect();
      this.#capture = undefined;
    }
  }

  close() {
    this.stopMic();
    for (const timer of this.#activity.values()) clearTimeout(timer);
    this.#activity.clear();
    void this.context.close();
  }
}
