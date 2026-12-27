class Microphone extends AudioWorkletProcessor {
  constructor({ processorOptions: { rate, samples } }) {
    super();
    this.ratio = sampleRate / rate;
    this.left = this.ratio;
    this.sum = 0;
    this.pcm = new Int16Array(samples + 2);
    this.offset = 2;
    this.peak = 0;
    this.hold = 0;
  }

  process(inputs) {
    const channel = inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      const sample = channel[i];
      const used = Math.min(1, this.left);
      this.sum += sample * used;
      this.left -= used;
      if (this.left > 0) continue;
      const value = Math.max(-1, Math.min(1, this.sum / this.ratio));
      this.peak = Math.max(this.peak, Math.abs(value));
      this.pcm[this.offset++] = Math.round(value * 32767);
      this.sum = sample * (1 - used);
      this.left = this.ratio - (1 - used);
      if (this.offset === this.pcm.length) {
        if (this.peak > 0.003) this.hold = 8;
        if (this.hold > 0) {
          this.hold--;
          this.port.postMessage(this.pcm.buffer);
        }
        this.offset = 2;
        this.peak = 0;
      }
    }
    return true;
  }
}

registerProcessor('uttt-mic', Microphone);
