// AudioWorklet: forwards raw mono Float32 microphone frames to the main thread.
class PcmRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 4096;
    this.buffer = new Float32Array(this.size);
    this.length = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.buffer[this.length++] = channel[i];
        if (this.length === this.size) {
          const out = this.buffer;
          this.port.postMessage(out, [out.buffer]);
          this.buffer = new Float32Array(this.size);
          this.length = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("pcm-recorder", PcmRecorder);
