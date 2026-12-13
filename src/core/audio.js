// Procedural WebAudio: original noir-jazz score, SFX, engine, ambience.
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

export class Audio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.musicLevel = 0.5;
    this.intensity = 0; // 0 calm .. 1 combat
    this.targetIntensity = 0;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.music = ctx.createGain(); this.music.gain.value = 0.32; this.music.connect(this.master);
    this.sfx = ctx.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
    this.amb = ctx.createGain(); this.amb.gain.value = 0.5; this.amb.connect(this.master);
    // reverb
    this.verb = ctx.createConvolver();
    this.verb.buffer = this.impulse(2.4, 2.2);
    this.verbIn = ctx.createGain(); this.verbIn.gain.value = 0.35;
    this.verbIn.connect(this.verb).connect(this.master);
    // noise
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = nb;
    const bb = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const bd = bb.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bd.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; bd[i] = last * 3.5; }
    this.brownBuf = bb;
    this.setupAmbience();
    this.setupEngine();
    this.startMusic();
    this.enabled = true;
  }

  impulse(sec, decay) {
    const ctx = this.ctx;
    const len = ctx.sampleRate * sec;
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return b;
  }

  noise(loop = true, brown = false) {
    const s = this.ctx.createBufferSource();
    s.buffer = brown ? this.brownBuf : this.noiseBuf;
    s.loop = loop;
    return s;
  }

  setupAmbience() {
    const ctx = this.ctx;
    // ocean surf
    const n = this.noise(true, true);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
    this.seaGain = ctx.createGain(); this.seaGain.gain.value = 0;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.09;
    const lfoG = ctx.createGain(); lfoG.gain.value = 0.25;
    lfo.connect(lfoG).connect(this.seaGain.gain);
    n.connect(lp).connect(this.seaGain).connect(this.amb);
    n.start(); lfo.start();
    // wind
    const w = this.noise(true);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = 0.6;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0.02;
    w.connect(bp).connect(this.windGain).connect(this.amb);
    w.start();
    this.windFilter = bp;
    // city
    const c = this.noise(true, true);
    const clp = ctx.createBiquadFilter(); clp.type = 'lowpass'; clp.frequency.value = 260;
    this.cityGain = ctx.createGain(); this.cityGain.gain.value = 0;
    c.connect(clp).connect(this.cityGain).connect(this.amb);
    c.start();
  }

  setupEngine() {
    const ctx = this.ctx;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 400; this.engFilter.Q.value = 2;
    this.eo1 = ctx.createOscillator(); this.eo1.type = 'sawtooth';
    this.eo2 = ctx.createOscillator(); this.eo2.type = 'square';
    this.eo3 = ctx.createOscillator(); this.eo3.type = 'sawtooth';
    const g2 = ctx.createGain(); g2.gain.value = 0.5;
    const g3 = ctx.createGain(); g3.gain.value = 0.3;
    this.eo1.connect(this.engFilter); this.eo2.connect(g2).connect(this.engFilter); this.eo3.connect(g3).connect(this.engFilter);
    this.engFilter.connect(this.engGain).connect(this.sfx);
    this.eo1.start(); this.eo2.start(); this.eo3.start();
    // tyre screech
    const s = this.noise(true);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1900; bp.Q.value = 4;
    this.screech = ctx.createGain(); this.screech.gain.value = 0;
    s.connect(bp).connect(this.screech).connect(this.sfx);
    s.start();
  }

  updateEngine(on, rpm, throttle, slip) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 38 + rpm * 150;
    this.eo1.frequency.setTargetAtTime(f, t, 0.05);
    this.eo2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    this.eo3.frequency.setTargetAtTime(f * 1.505, t, 0.05);
    this.engFilter.frequency.setTargetAtTime(250 + rpm * 1800 + throttle * 900, t, 0.05);
    this.engGain.gain.setTargetAtTime(on ? 0.07 + throttle * 0.07 + rpm * 0.04 : 0, t, 0.1);
    this.screech.gain.setTargetAtTime(on ? Math.max(0, slip - 0.25) * 0.25 : 0, t, 0.05);
  }

  updateAmbience(seaProx, cityProx, height) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.seaGain.gain.setTargetAtTime(0.25 + seaProx * 0.6, t, 0.5);
    this.cityGain.gain.setTargetAtTime(cityProx * 0.35, t, 0.5);
    this.windGain.gain.setTargetAtTime(0.02 + Math.min(1, Math.max(0, height - 20) / 120) * 0.12, t, 0.5);
  }

  env(g, t, a, d, peak) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  shot(kind = 'suppressed', dist = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const vol = 1 / (1 + dist * 0.04);
    const n = this.noise(false);
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    if (kind === 'suppressed') {
      f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 0.8;
      this.env(g, t, 0.002, 0.07, 0.6 * vol);
      // slide click
      const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = 2400;
      const og = ctx.createGain(); this.env(og, t + 0.01, 0.001, 0.02, 0.05 * vol);
      o.connect(og).connect(this.sfx); o.start(t); o.stop(t + 0.06);
    } else {
      f.type = 'lowpass'; f.frequency.setValueAtTime(5000, t); f.frequency.exponentialRampToValueAtTime(300, t + 0.25);
      this.env(g, t, 0.002, 0.3, 0.9 * vol);
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
      const og = ctx.createGain(); this.env(og, t, 0.002, 0.25, 0.6 * vol);
      o.connect(og).connect(this.sfx); og.connect(this.verbIn); o.start(t); o.stop(t + 0.3);
    }
    n.connect(f).connect(g).connect(this.sfx);
    g.connect(this.verbIn);
    n.start(t, Math.random()); n.stop(t + 0.4);
  }

  ricochet() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(2800 + Math.random() * 1500, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.18);
    const g = ctx.createGain(); this.env(g, t, 0.003, 0.18, 0.06);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + 0.25);
  }

  thud(vol = 0.5) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = this.noise(false);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
    const g = ctx.createGain(); this.env(g, t, 0.002, 0.15, vol);
    n.connect(f).connect(g).connect(this.sfx); n.start(t, Math.random()); n.stop(t + 0.2);
  }

  crash(strength) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = this.noise(false);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900 + strength * 80;
    const g = ctx.createGain(); this.env(g, t, 0.003, 0.5, Math.min(1, strength * 0.06));
    n.connect(f).connect(g).connect(this.sfx); g.connect(this.verbIn); n.start(t, Math.random()); n.stop(t + 0.7);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.3);
    const og = ctx.createGain(); this.env(og, t, 0.002, 0.3, Math.min(0.8, strength * 0.05));
    o.connect(og).connect(this.sfx); o.start(t); o.stop(t + 0.4);
  }

  step(surface = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = this.noise(false);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = surface ? 500 : 1400 + Math.random() * 400; f.Q.value = 1.2;
    const g = ctx.createGain(); this.env(g, t, 0.002, 0.06, 0.05);
    n.connect(f).connect(g).connect(this.sfx); n.start(t, Math.random()); n.stop(t + 0.1);
  }

  click() { this.tone(2200, 0.015, 0.05, 'square'); }
  reload() { this.tone(1800, 0.02, 0.06, 'square'); setTimeout(() => this.tone(1300, 0.02, 0.07, 'square'), 450); setTimeout(() => this.tone(2000, 0.02, 0.07, 'square'), 1050); }
  blip() { this.tone(1320, 0.05, 0.06); }
  chime() { this.tone(660, 0.4, 0.08); setTimeout(() => this.tone(990, 0.6, 0.08), 160); }
  hackBeep(p) { this.tone(500 + p * 900, 0.05, 0.05, 'triangle'); }

  tone(freq, dur, vol, type = 'sine') {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain(); this.env(g, t, 0.005, dur, vol);
    o.connect(g).connect(this.sfx); g.connect(this.verbIn); o.start(t); o.stop(t + dur + 0.05);
  }

  alarm(on) {
    if (!this.ctx) return;
    if (on && !this.alarmOsc) {
      const ctx = this.ctx;
      this.alarmOsc = ctx.createOscillator(); this.alarmOsc.type = 'square';
      const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 1.6;
      const lg = ctx.createGain(); lg.gain.value = 140;
      this.alarmOsc.frequency.value = 680;
      lfo.connect(lg).connect(this.alarmOsc.frequency);
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400;
      this.alarmGain = ctx.createGain(); this.alarmGain.gain.value = 0.025;
      this.alarmOsc.connect(f).connect(this.alarmGain).connect(this.sfx);
      this.alarmGain.connect(this.verbIn);
      this.alarmOsc.start(); lfo.start();
      this.alarmLfo = lfo;
    } else if (!on && this.alarmOsc) {
      this.alarmOsc.stop(); this.alarmLfo.stop(); this.alarmOsc = null;
    }
  }

  // ------------------------------------------------------------------ music
  startMusic() {
    const ctx = this.ctx;
    this.bpm = 88;
    this.beat = 0;
    this.nextTime = ctx.currentTime + 0.2;
    // Original progression in A minor: Am9 | Fmaj7#11 | Dm9 | E7(#9)
    this.chords = [
      { root: 45, tones: [57, 60, 64, 67, 71] },
      { root: 41, tones: [57, 60, 64, 65, 71] },
      { root: 38, tones: [53, 57, 60, 64, 65] },
      { root: 40, tones: [56, 59, 62, 67, 68] },
    ];
    // original vibraphone motif (two-bar phrases, beat offsets, midi)
    this.motif = [
      [0, 76], [1.5, 79], [2, 77], [3, 76], [4.5, 72], [5, 74], [6, 71],
      [8, 76], [9.5, 81], [10, 79], [11, 77], [12.5, 76], [13, 74], [14, 72], [15, 71],
    ];
    this.musicFilter = ctx.createBiquadFilter(); this.musicFilter.type = 'lowpass'; this.musicFilter.frequency.value = 2400;
    this.musicFilter.connect(this.music);
    this.scheduler = setInterval(() => this.schedule(), 30);
  }

  schedule() {
    const ctx = this.ctx;
    const spb = 60 / this.bpm;
    this.intensity += (this.targetIntensity - this.intensity) * 0.02;
    while (this.nextTime < ctx.currentTime + 0.15) {
      const b = this.beat;
      const t = this.nextTime;
      const bar = Math.floor(b / 4) % 4;
      const beatInBar = b % 4;
      const ch = this.chords[bar];
      if (beatInBar === 0) this.pad(ch.tones, t, spb * 4);
      // walking bass
      const bassNotes = [ch.root, ch.root + 7, ch.root + 12, ch.root + (bar === 3 ? 4 : 10)];
      this.bass(bassNotes[beatInBar], t, spb * 0.9);
      // brushed hats (swing)
      this.hat(t, 0.02 + this.intensity * 0.03);
      this.hat(t + spb * 0.66, 0.012 + this.intensity * 0.02);
      // motif on every other cycle
      const cyc = Math.floor(b / 16) % 2;
      const pos = b % 16;
      for (const [off, note] of this.motif) {
        if (Math.floor(off) === pos && (cyc === 0 || this.intensity > 0.4)) this.vibe(note, t + (off - Math.floor(off)) * spb, spb * 1.6);
      }
      if (this.intensity > 0.3) {
        if (beatInBar === 0 || beatInBar === 2) this.kick(t, this.intensity);
        if (beatInBar === 1 || beatInBar === 3) this.snare(t, this.intensity);
        this.stab(ch.tones, t + spb * 0.5, this.intensity);
      }
      this.nextTime += spb;
      this.beat++;
    }
  }

  pad(tones, t, dur) {
    const ctx = this.ctx;
    for (const n of tones.slice(0, 4)) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = midi(n); o.detune.value = det;
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700 + this.intensity * 600;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.012, t + dur * 0.3); g.gain.linearRampToValueAtTime(0.0001, t + dur * 1.05);
        o.connect(f).connect(g).connect(this.musicFilter); g.connect(this.verbIn);
        o.start(t); o.stop(t + dur * 1.1);
      }
    }
  }

  bass(n, t, dur) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = midi(n);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 600;
    o.connect(f).connect(g).connect(this.musicFilter);
    o.start(t); o.stop(t + dur + 0.05);
  }

  vibe(n, t, dur) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = midi(n);
    const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = midi(n) * 4.0;
    const trem = ctx.createOscillator(); trem.frequency.value = 5.5;
    const tg = ctx.createGain(); tg.gain.value = 0.02;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(0.012, t + 0.005); g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    trem.connect(tg).connect(g.gain);
    o.connect(g).connect(this.musicFilter); g.connect(this.verbIn);
    o2.connect(g2).connect(this.musicFilter);
    o.start(t); o2.start(t); trem.start(t);
    o.stop(t + dur + 0.1); o2.stop(t + 0.4); trem.stop(t + dur + 0.1);
  }

  hat(t, vol) {
    const ctx = this.ctx;
    const n = this.noise(false);
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    n.connect(f).connect(g).connect(this.musicFilter);
    n.start(t, Math.random()); n.stop(t + 0.12);
  }

  kick(t, k) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35 * k, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(this.musicFilter); o.start(t); o.stop(t + 0.35);
  }

  snare(t, k) {
    const ctx = this.ctx;
    const n = this.noise(false);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2200; f.Q.value = 0.7;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09 * k, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    n.connect(f).connect(g).connect(this.musicFilter); g.connect(this.verbIn);
    n.start(t, Math.random()); n.stop(t + 0.2);
  }

  stab(tones, t, k) {
    const ctx = this.ctx;
    for (const n of tones.slice(1, 4)) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = midi(n);
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1800;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.018 * k, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.connect(f).connect(g).connect(this.musicFilter);
      o.start(t); o.stop(t + 0.22);
    }
  }
}

export const audio = new Audio();
