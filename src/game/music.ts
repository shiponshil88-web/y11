import type { AudioRig } from './audio';

/**
 * Custom car music player.
 * Players import their own songs (<input type="file" accept="audio/*" multiple>); tracks play through an
 * HTMLAudioElement that is routed into the shared Web Audio graph (analyser -> rig.music -> master), so the
 * game's mute switch applies and the cockpit infotainment screen can draw a live spectrum.
 */

export interface Track { name: string; url: string }

/** live, in-place-updated snapshot for the 3D dashboard screen and the HUD */
export interface MusicView {
  title: string; ext: string; index: number; count: number; playing: boolean; pos: number; dur: number;
}

const AUDIO_EXT = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|webm|weba)$/i;

class MusicPlayer {
  tracks: Track[] = [];
  index = -1;
  playing = false;
  readonly view: MusicView = { title: '', ext: '', index: 0, count: 0, playing: false, pos: 0, dur: 0 };
  /** toast hook, set by the game engine */
  onNotice: ((msg: string) => void) | null = null;

  private el: HTMLAudioElement;
  private rig: AudioRig | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceUsed = false;
  private bins = new Uint8Array(128);
  private input: HTMLInputElement | null = null;
  private listeners = new Set<() => void>();
  private errorStreak = 0;

  constructor() {
    this.el = this.makeEl();
  }

  get hasTracks() { return this.tracks.length > 0; }
  get current(): Track | null { return this.tracks[this.index] ?? null; }

  /* ---------------------------------------------------------------- subscription (React HUD) */
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit() { this.syncView(); this.listeners.forEach((f) => f()); }

  /** refresh the live fields (call once per frame while something is drawing the view) */
  syncView() {
    const v = this.view, t = this.current;
    v.title = t ? t.name : '';
    v.ext = t ? (t.name.split('.').pop() || '').toUpperCase().slice(0, 5) : '';
    v.index = this.index + 1; v.count = this.tracks.length; v.playing = this.playing;
    v.pos = this.el.currentTime || 0;
    v.dur = Number.isFinite(this.el.duration) ? this.el.duration : 0;
    return v;
  }

  /* ---------------------------------------------------------------- element + audio graph */
  private makeEl() {
    const el = new Audio();
    el.preload = 'auto';
    el.addEventListener('play', () => { this.playing = true; this.emit(); });
    el.addEventListener('pause', () => { this.playing = false; this.emit(); });
    el.addEventListener('playing', () => { this.errorStreak = 0; });
    el.addEventListener('ended', () => this.next(true));
    el.addEventListener('loadedmetadata', () => this.emit());
    el.addEventListener('error', () => {
      if (!this.current) return;
      this.onNotice?.('CANNOT PLAY: ' + this.current.name.toUpperCase().slice(0, 28));
      if (++this.errorStreak < this.tracks.length) this.next(true);
      else { this.playing = false; this.emit(); }
    });
    return el;
  }

  /** hook the player into the game's audio rig (created on the first key press) */
  connect(rig: AudioRig | null) {
    if (!rig || this.rig === rig) return;
    if (this.sourceUsed) this.swapElement(); // an <audio> element can only feed one AudioContext, ever
    this.rig = rig;
    const src = rig.ctx.createMediaElementSource(this.el);
    this.sourceUsed = true;
    const an = rig.ctx.createAnalyser();
    an.fftSize = 256;
    an.smoothingTimeConstant = 0.72;
    src.connect(an);
    an.connect(rig.music);
    this.analyser = an;
    if (rig.ctx.state === 'suspended') rig.ctx.resume().catch(() => null);
  }

  /** the game stopped (React unmount / hot reload): pause and free the element for the next AudioContext */
  detach() {
    const was = this.playing;
    this.rig = null; this.analyser = null;
    if (this.sourceUsed) this.swapElement();
    if (was) this.emit();
  }

  private swapElement() {
    const old = this.el, t = old.currentTime, cur = this.current;
    old.pause();
    this.el = this.makeEl();
    this.sourceUsed = false;
    this.analyser = null;
    this.playing = false;
    if (cur) { this.el.src = cur.url; this.el.currentTime = t || 0; }
    old.removeAttribute('src'); old.load();
  }

  /* ---------------------------------------------------------------- importing */
  openPicker() {
    if (!this.input) {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'audio/*';
      inp.multiple = true;
      inp.style.display = 'none';
      inp.addEventListener('change', () => {
        if (inp.files && inp.files.length) this.addFiles(Array.from(inp.files));
        inp.value = '';
      });
      document.body.appendChild(inp);
      this.input = inp;
    }
    this.input.click();
  }

  addFiles(files: File[]) {
    const ok = files.filter((f) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name));
    if (!ok.length) { this.onNotice?.('NO AUDIO FILES FOUND'); return; }
    const first = this.tracks.length;
    for (const f of ok) this.tracks.push({ name: f.name, url: URL.createObjectURL(f) });
    this.onNotice?.(`${ok.length} TRACK${ok.length > 1 ? 'S' : ''} IMPORTED`);
    if (this.index < 0 || !this.playing) this.select(first, true);
    else this.emit();
  }

  /* ---------------------------------------------------------------- transport */
  select(i: number, autoplay: boolean) {
    if (!this.tracks.length) return;
    this.index = (i + this.tracks.length) % this.tracks.length;
    this.el.src = this.tracks[this.index].url;
    this.syncView();
    if (autoplay) this.play(); else this.emit();
  }

  play() {
    if (!this.current) { this.openPicker(); return; }
    if (this.rig && this.rig.ctx.state === 'suspended') this.rig.ctx.resume().catch(() => null);
    this.el.play().catch(() => { this.playing = false; this.emit(); });
  }
  pause() { this.el.pause(); }
  toggle() {
    if (!this.hasTracks) { this.onNotice?.('NO MUSIC · PRESS U TO IMPORT'); return; }
    if (this.el.paused) this.play(); else this.pause();
  }
  next(auto = false) {
    if (!this.hasTracks) return;
    if (this.tracks.length === 1) { this.el.currentTime = 0; if (auto || this.playing) this.play(); return; }
    this.select(this.index + 1, true); // skipping always starts playback, like a car radio
    if (!auto && this.current) this.onNotice?.('♪ ' + this.current.name.toUpperCase().slice(0, 34));
  }

  /* ---------------------------------------------------------------- spectrum for the dashboard visualizer */
  /** fills `out` with n values 0..1 (log-spaced bands); all zeros while nothing is playing */
  bars(n: number, out: Float32Array) {
    if (!this.analyser || !this.playing) { out.fill(0, 0, n); return; }
    this.analyser.getByteFrequencyData(this.bins);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(Math.pow(i / n, 1.7) * 92) + 1, b = Math.max(a + 1, Math.floor(Math.pow((i + 1) / n, 1.7) * 92) + 2);
      let m = 0;
      for (let k = a; k < b; k++) m = Math.max(m, this.bins[k]);
      out[i] = Math.min(1, Math.pow(m / 255, 1.15) * (1 + i / n * 0.45));
    }
  }

  dispose() {
    this.detach();
    this.el.pause();
  }
}

export const musicPlayer = new MusicPlayer();
