import type { WeaponId } from '@shared/types';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxVol = 0.8;
  private musicVol = 0.35;
  private musicEnabled = true;
  private musicTimer: number | null = null;
  private ambientStop: (() => void) | null = null;
  private stepIdx = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVol;
      this.sfxGain.connect(this.ctx.destination);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicEnabled ? this.musicVol : 0;
      this.musicGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public unlock() {
    this.ensureContext();
  }

  public setVolumes(sfxPercent: number, musicPercent: number) {
    this.sfxVol = Math.max(0, Math.min(1, sfxPercent / 100));
    this.musicVol = Math.max(0, Math.min(1, musicPercent / 100));
    if (this.sfxGain) this.sfxGain.gain.value = this.sfxVol;
    if (this.musicGain) this.musicGain.gain.value = this.musicEnabled ? this.musicVol : 0;
  }

  public toggleMusic(): boolean {
    this.musicEnabled = !this.musicEnabled;
    if (this.musicGain) this.musicGain.gain.value = this.musicEnabled ? this.musicVol : 0;
    return this.musicEnabled;
  }

  public isMusicEnabled(): boolean {
    return this.musicEnabled;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const len = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, len, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public playGunshot(weaponId: WeaponId, distanceAttenuation = 1) {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || distanceAttenuation <= 0.05) return;
    const now = ctx.currentTime;
    const vol = Math.min(1, distanceAttenuation);

    const master = ctx.createGain();
    master.gain.value = vol;
    master.connect(this.sfxGain);

    // Punchy low-end transient
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = weaponId === 'sniper' ? 'sawtooth' : 'triangle';

    const startFreq =
      weaponId === 'shotgun' ? 140 : weaponId === 'sniper' ? 210 : weaponId === 'smg' ? 240 : weaponId === 'pistol' ? 260 : 185;
    const dur = weaponId === 'sniper' ? 0.28 : weaponId === 'shotgun' ? 0.24 : weaponId === 'smg' ? 0.09 : 0.14;

    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + dur);

    oscGain.gain.setValueAtTime(0.55, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(oscGain);
    oscGain.connect(master);
    osc.start(now);
    osc.stop(now + dur);

    // Filtered noise crack
    const noise = ctx.createBufferSource();
    noise.buffer = this.createNoiseBuffer(ctx, dur + 0.08);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(weaponId === 'sniper' ? 1600 : weaponId === 'shotgun' ? 950 : 2100, now);
    filter.Q.value = weaponId === 'sniper' ? 1.1 : 0.8;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(weaponId === 'shotgun' ? 0.75 : 0.5, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.06);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(master);
    noise.start(now);
    noise.stop(now + dur + 0.07);
  }

  public playReload() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    const clickAt = (offset: number, freq: number) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.45, now + offset + 0.045);
      g.gain.setValueAtTime(0.22, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.05);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now + offset);
      osc.stop(now + offset + 0.055);
    };

    clickAt(0.02, 520);
    clickAt(0.45, 760);
    clickAt(0.85, 980);
  }

  public playFootstep(sprinting: boolean) {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const noise = ctx.createBufferSource();
    noise.buffer = this.createNoiseBuffer(ctx, 0.07);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = sprinting ? 480 : 320;
    const g = ctx.createGain();
    g.gain.setValueAtTime(sprinting ? 0.16 : 0.1, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    noise.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.075);
  }

  public playJump() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.11);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playHitmarker(headshot: boolean) {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = headshot ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(headshot ? 1650 : 950, now);
    osc.frequency.exponentialRampToValueAtTime(headshot ? 2300 : 620, now + 0.065);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playElimination() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.16, now + i * 0.045);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.045 + 0.22);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.24);
    });
  }

  public startMenuMusic() {
    if (this.musicTimer !== null) return;
    const notes = [110, 110, 130.81, 146.83, 98, 98, 123.47, 130.81];
    this.musicTimer = window.setInterval(() => {
      if (!this.musicEnabled || this.musicVol <= 0) return;
      const ctx = this.ensureContext();
      if (!ctx || !this.musicGain || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const freq = notes[this.stepIdx % notes.length];
      this.stepIdx++;

      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(420, now);
      filter.frequency.exponentialRampToValueAtTime(180, now + 0.42);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.musicGain);
      osc.start(now);
      osc.stop(now + 0.46);
    }, 500);
  }

  public stopMenuMusic() {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  public startMapAmbience() {
    this.stopMapAmbience();
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const src = ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(ctx, 2.0);
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 260;
    const g = ctx.createGain();
    g.gain.value = 0.035;
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    src.start();
    this.ambientStop = () => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    };
  }

  public stopMapAmbience() {
    if (this.ambientStop) {
      this.ambientStop();
      this.ambientStop = null;
    }
  }
}

export const soundEngine = new SoundEngine();
