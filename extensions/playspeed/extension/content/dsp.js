// PlaySpeed audio processing: pitch shifting and vocal reduction.
//
// This one file is loaded three ways:
//   • as an AudioWorklet module (registers the "playspeed" processor);
//   • as a content script, before agent.js, which uses PSDsp directly in a ScriptProcessor
//     where a page can't load the worklet (Firefox content scripts, strict page CSPs);
//   • by the offscreen document (Chrome's Tab audio mode), as a worklet.
//
// Pitch shifting is a phase vocoder: each 2048-sample frame (75 % overlap) is analysed with
// an FFT, every bin's true frequency is estimated from its phase advance, the spectrum is
// scaled by the pitch ratio and resynthesised. Duration is unchanged, so it runs in real time
// on a playing stream; the browser's own time-stretch (preservesPitch) handles speed.
(() => {
  const TAU = Math.PI * 2;

  class FFT {
    constructor(n) {
      this.n = n;
      this.rev = new Uint32Array(n);
      const bits = Math.log2(n);
      for (let i = 0; i < n; i++) {
        let r = 0;
        for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
        this.rev[i] = r;
      }
      this.cos = new Float64Array(n / 2);
      this.sin = new Float64Array(n / 2);
      for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(TAU * i / n); this.sin[i] = Math.sin(TAU * i / n); }
    }
    // In-place complex FFT. sign = -1 forward, +1 inverse (unnormalised).
    run(re, im, sign) {
      const n = this.n, rev = this.rev;
      for (let i = 0; i < n; i++) {
        const j = rev[i];
        if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
      }
      for (let size = 2; size <= n; size <<= 1) {
        const half = size >> 1, step = n / size;
        for (let start = 0; start < n; start += size) {
          for (let k = 0; k < half; k++) {
            const wr = this.cos[k * step], wi = sign * this.sin[k * step];
            const a = start + k, b = a + half;
            const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
            re[b] = re[a] - xr; im[b] = im[a] - xi;
            re[a] += xr; im[a] += xi;
          }
        }
      }
    }
  }

  // One channel of streaming pitch shift.
  class PitchChannel {
    constructor(fft, n, osamp) {
      this.fft = fft; this.n = n; this.osamp = osamp; this.step = n / osamp;
      this.latency = n - this.step;
      this.inFifo = new Float32Array(n);
      this.outFifo = new Float32Array(n);
      this.accum = new Float64Array(2 * n);
      this.lastPhase = new Float64Array(n / 2 + 1);
      this.sumPhase = new Float64Array(n / 2 + 1);
      this.re = new Float64Array(n); this.im = new Float64Array(n);
      this.mag = new Float64Array(n / 2 + 1); this.freq = new Float64Array(n / 2 + 1);
      this.sMag = new Float64Array(n / 2 + 1);
      this.rover = this.latency;
      this.win = new Float64Array(n);
      for (let i = 0; i < n; i++) this.win[i] = 0.5 - 0.5 * Math.cos(TAU * i / n);
      // Hann analysis × Hann synthesis at this overlap sums to 3/8 · osamp.
      this.gain = 1 / (0.375 * osamp * n);
    }
    reset() {
      this.inFifo.fill(0); this.outFifo.fill(0); this.accum.fill(0);
      this.lastPhase.fill(0); this.sumPhase.fill(0); this.rover = this.latency;
    }
    process(input, output, ratio) {
      const { n, step, latency, inFifo, outFifo } = this;
      for (let i = 0; i < input.length; i++) {
        inFifo[this.rover] = input[i];
        output[i] = outFifo[this.rover - latency];
        if (++this.rover >= n) {
          this.rover = latency;
          this.frame(ratio);
        }
      }
    }
    // Pitch shift with identity phase locking (Laroche & Dolson): every spectral peak is moved
    // to its new frequency together with the bins around it, keeping their phase relationship,
    // which avoids the "phasey" sound and level jumps of a plain bin-by-bin vocoder.
    frame(ratio) {
      const { n, step, re, im, win, mag, freq, sMag, lastPhase, sumPhase, accum } = this;
      const half = n / 2, expct = TAU * step / n;
      const phase = this.phase || (this.phase = new Float64Array(half + 1));
      const sPhase = this.sPhase || (this.sPhase = new Float64Array(half + 1));
      const peaks = this.peaks || (this.peaks = new Int32Array(half + 1));
      for (let i = 0; i < n; i++) { re[i] = this.inFifo[i] * win[i]; im[i] = 0; }
      this.fft.run(re, im, -1);
      let max = 0;
      for (let k = 0; k <= half; k++) {
        const r = re[k], m = im[k];
        mag[k] = Math.sqrt(r * r + m * m);
        if (mag[k] > max) max = mag[k];
        const ph = Math.atan2(m, r);
        let d = ph - lastPhase[k] - k * expct;
        lastPhase[k] = ph; phase[k] = ph;
        d -= TAU * Math.round(d / TAU);
        freq[k] = k + d / expct; // true frequency, in bins
      }
      // Peaks, and region boundaries halfway between neighbouring peaks.
      let np = 0;
      const floor = max * 1e-5;
      for (let k = 1; k < half; k++) if (mag[k] > floor && mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]) peaks[np++] = k;
      sMag.fill(0);
      for (let k = 0; k <= half; k++) sPhase[k] = sumPhase[k] + k * expct; // default advance
      for (let i = 0; i < np; i++) {
        const p = peaks[i];
        const lo = i === 0 ? 0 : ((peaks[i - 1] + p) >> 1) + 1;
        const hi = i === np - 1 ? half : (p + peaks[i + 1]) >> 1;
        const f = freq[p] * ratio;
        const j = Math.round(p * ratio);
        if (j > half) break;
        const shift = j - p;
        const phi = sumPhase[j] + f * expct;
        for (let k = lo; k <= hi; k++) {
          const t = k + shift;
          if (t < 0 || t > half) continue;
          sMag[t] += mag[k];
          sPhase[t] = phi + (phase[k] - phase[p]);
        }
      }
      for (let k = 0; k <= half; k++) {
        const ph = sPhase[k] % TAU;
        sumPhase[k] = ph;
        re[k] = sMag[k] * Math.cos(ph);
        im[k] = sMag[k] * Math.sin(ph);
      }
      for (let k = 1; k < half; k++) { re[n - k] = re[k]; im[n - k] = -im[k]; } // real signal
      this.fft.run(re, im, 1);
      for (let i = 0; i < n; i++) accum[i] += win[i] * re[i] * this.gain;
      for (let i = 0; i < step; i++) this.outFifo[i] = accum[i];
      accum.copyWithin(0, step, step + n);
      accum.fill(0, n);
      this.inFifo.copyWithin(0, step, n);
    }
  }

  // Biquad filter (RBJ cookbook), direct form I, one per channel.
  class Biquad {
    constructor(type, f, sr, q = Math.SQRT1_2) {
      const w = TAU * f / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
      let b0, b1, b2;
      if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; } else { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; }
      const a0 = 1 + al;
      this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = -2 * cs / a0; this.a2 = (1 - al) / a0;
      this.x1 = this.x2 = this.y1 = this.y2 = 0;
    }
    run(x) {
      const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
      this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
      return y;
    }
  }

  // The whole effect: vocal reduction (stereo only), then pitch shift per channel.
  class PSDsp {
    constructor(sampleRate, n = 2048, osamp = 4) {
      this.sr = sampleRate;
      this.fft = new FFT(n);
      this.n = n; this.osamp = osamp;
      this.ch = [];
      this.ratio = 1; this.vocal = 0; this.active = false;
      // Vocal band: centre-panned content between ~150 Hz and ~8 kHz (keeps kick and bass).
      this.hp = new Biquad('hp', 150, sampleRate); this.lp = new Biquad('lp', 8000, sampleRate);
    }
    set({ ratio, vocal }) {
      if (ratio != null) this.ratio = ratio;
      if (vocal != null) this.vocal = vocal;
      const active = Math.abs(this.ratio - 1) > 1e-4;
      if (active && !this.active) for (const c of this.ch) c.reset();
      this.active = active;
    }
    // inputs/outputs: arrays of Float32Array channels of equal length.
    process(inputs, outputs) {
      const nch = Math.min(inputs.length, outputs.length);
      if (!nch) return;
      const len = inputs[0].length;
      if (this.vocal > 0 && nch >= 2) {
        const L = inputs[0], R = inputs[1], a = this.vocal, oL = outputs[0], oR = outputs[1];
        for (let i = 0; i < len; i++) {
          const mid = this.lp.run(this.hp.run((L[i] + R[i]) * 0.5)) * a;
          oL[i] = L[i] - mid; oR[i] = R[i] - mid;
        }
        for (let c = 2; c < nch; c++) outputs[c].set(inputs[c]);
      } else {
        for (let c = 0; c < nch; c++) outputs[c].set(inputs[c]);
      }
      if (!this.active) return;
      while (this.ch.length < nch) this.ch.push(new PitchChannel(this.fft, this.n, this.osamp));
      for (let c = 0; c < nch; c++) this.ch[c].process(outputs[c], outputs[c], this.ratio);
    }
  }
  globalThis.PSDsp = PSDsp;

  if (typeof registerProcessor === 'function' && typeof AudioWorkletProcessor === 'function') {
    registerProcessor('playspeed', class extends AudioWorkletProcessor {
      constructor() {
        super();
        this.dsp = new PSDsp(sampleRate);
        this.port.onmessage = e => this.dsp.set(e.data);
      }
      process(inputs, outputs) {
        const inp = inputs[0], out = outputs[0];
        if (!inp || !inp.length) return true;
        this.dsp.process(inp, out);
        return true;
      }
    });
  }
})();
