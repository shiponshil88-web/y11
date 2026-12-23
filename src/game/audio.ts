import { clamp } from './math';
import type { EngineVoice } from './garage';

export interface AudioRig {
  ctx: AudioContext;
  master: GainNode;
  o1: OscillatorNode;
  o2: OscillatorNode;
  lp: BiquadFilterNode;
  eg: GainNode;
  wind: { g: GainNode; fl: BiquadFilterNode };
  skid: { g: GainNode; fl: BiquadFilterNode };
  /** bus for the imported-music player (routes through `master`, so mute applies to it too) */
  music: GainNode;
}

export function initAudio(muted: boolean): AudioRig | null {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  const master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  master.connect(ctx.destination);
  const o1 = ctx.createOscillator(); o1.type = 'sawtooth';
  const o2 = ctx.createOscillator(); o2.type = 'square';
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
  const eg = ctx.createGain(); eg.gain.value = 0;
  o1.connect(lp); o2.connect(lp); lp.connect(eg); eg.connect(master);
  o1.start(); o2.start();
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const mk = (type: BiquadFilterType, f: number, q?: number) => {
    const s = ctx.createBufferSource();
    s.buffer = buf; s.loop = true;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; if (q) fl.Q.value = q;
    const g = ctx.createGain(); g.gain.value = 0;
    s.connect(fl); fl.connect(g); g.connect(master); s.start();
    return { g, fl };
  };
  const wind = mk('bandpass', 500, 0.6), skid = mk('bandpass', 1500, 4);
  const music = ctx.createGain();
  music.gain.value = 0.9;
  music.connect(master);
  return { ctx, master, o1, o2, lp, eg, wind, skid, music };
}

export function sfx(audio: AudioRig | null, kind: 'near' | 'crash' | 'bump' | 'pick' | 'clink' | 'coin') {
  if (!audio) return;
  const { ctx, master } = audio, t = ctx.currentTime;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.connect(g); g.connect(master);
  if (kind === 'near') {
    o.type = 'sine';
    o.frequency.setValueAtTime(600, t); o.frequency.exponentialRampToValueAtTime(1400, t + 0.15);
    g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.start(t); o.stop(t + 0.22);
  } else if (kind === 'pick') { // pickaxe biting into glowing rock: noisy thud + bright crystal ping
    o.type = 'triangle';
    o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.14);
    g.gain.setValueAtTime(0.3, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.start(t); o.stop(t + 0.2);
    const ping = ctx.createOscillator(), pg = ctx.createGain();
    ping.type = 'sine'; ping.connect(pg); pg.connect(master);
    ping.frequency.setValueAtTime(1320, t + 0.02); ping.frequency.exponentialRampToValueAtTime(1980, t + 0.12);
    pg.gain.setValueAtTime(0.0001, t); pg.gain.exponentialRampToValueAtTime(0.1, t + 0.03); pg.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    ping.start(t); ping.stop(t + 0.4);
  } else if (kind === 'clink') { // swing that hits nothing / a spent vein
    o.type = 'square';
    o.frequency.setValueAtTime(420, t); o.frequency.exponentialRampToValueAtTime(260, t + 0.07);
    g.gain.setValueAtTime(0.07, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.start(t); o.stop(t + 0.12);
  } else if (kind === 'coin') { // little two-note coin chime
    o.type = 'sine';
    o.frequency.setValueAtTime(988, t); o.frequency.setValueAtTime(1480, t + 0.08);
    g.gain.setValueAtTime(0.11, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    o.start(t); o.stop(t + 0.36);
  } else if (kind === 'bump') {
    o.type = 'triangle';
    o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.start(t); o.stop(t + 0.28);
  } else {
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.4);
    g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    o.start(t); o.stop(t + 0.5);
  }
}

/** swap the synthesised engine's waveforms (called when another car is equipped) */
export function setEngineVoice(audio: AudioRig | null, v: EngineVoice) {
  if (!audio) return;
  audio.o1.type = v.w1;
  audio.o2.type = v.w2;
}

export function updateAudio(
  audio: AudioRig | null,
  o: { throttle: number; gear: number; kmh: number; playing: boolean; speed: number; maxSpeed: number; skid: number; gearKmh: number; voice: EngineVoice }
) {
  if (!audio) return;
  const t = audio.ctx.currentTime;
  const v = o.voice;
  const frac = o.gear ? clamp((o.kmh - (o.gear - 1) * o.gearKmh) / o.gearKmh, 0, 1.2) : 0;
  const f = (46 + (0.2 + frac * 0.8) * 90 + o.gear * 4) * v.mult;
  audio.o1.frequency.setTargetAtTime(f, t, 0.05);
  audio.o2.frequency.setTargetAtTime(f * v.sub, t, 0.05);
  audio.lp.frequency.setTargetAtTime((380 + frac * 700 + o.throttle * 300) * v.lp, t, 0.08);
  audio.eg.gain.setTargetAtTime((o.playing ? 0.05 + o.throttle * 0.05 : 0.03) * v.vol, t, 0.1);
  audio.wind.fl.frequency.setTargetAtTime(300 + o.speed * 8, t, 0.2);
  audio.wind.g.gain.setTargetAtTime(clamp(o.speed / o.maxSpeed, 0, 1) * 0.05, t, 0.2);
  audio.skid.g.gain.setTargetAtTime(clamp(o.skid, 0, 1) * 0.05, t, 0.06);
  audio.skid.fl.frequency.setTargetAtTime(1200 + o.speed * 12, t, 0.1);
}
