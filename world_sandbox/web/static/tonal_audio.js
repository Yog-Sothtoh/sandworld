/**
 * Domain-neutral procedural Web Audio synthesizer for planetary temporal fields,
 * lateral reality shift (W-axis), and high-dimensional harmonic resonance.
 * Zero external audio assets; muted by default until explicitly enabled by user gesture.
 */

export class TonalAudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.masterGain = null;
    this.droneFilter = null;
    this.oscBase = null;
    this.oscFifth = null;
    this.oscQuasiL = null;
    this.oscQuasiR = null;
    this.quasiGain = null;
    this.iceOsc = null;
    this.iceGain = null;
    this.subOsc = null;
    this.subGain = null;
    this._lastState = {
      regime: "linear_present",
      wPhase: 0,
      augurWeight: 0,
      towerCollapse: 0,
    };
  }

  _initGraph() {
    if (this.ctx) return true;
    const AudioCtx = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
    if (!AudioCtx) return false;
    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = 0.0;
      master.connect(ctx.destination);

      // Warm classical pure-fifth drone (D2 = 73.42 Hz, A2 = 110.13 Hz)
      const droneFilter = ctx.createBiquadFilter();
      droneFilter.type = "lowpass";
      droneFilter.frequency.value = 340;
      droneFilter.Q.value = 1.2;
      droneFilter.connect(master);

      const droneGain = ctx.createGain();
      droneGain.gain.value = 0.22;
      droneGain.connect(droneFilter);

      const oscBase = ctx.createOscillator();
      oscBase.type = "triangle";
      oscBase.frequency.value = 73.42;
      oscBase.connect(droneGain);

      const oscFifth = ctx.createOscillator();
      oscFifth.type = "sine";
      oscFifth.frequency.value = 110.13;
      const fifthGain = ctx.createGain();
      fifthGain.gain.value = 0.55;
      oscFifth.connect(fifthGain);
      fifthGain.connect(droneGain);

      // Binaural quasi-tone pair (slight micro-detune for W-axis & higher-dimensional view)
      const quasiGain = ctx.createGain();
      quasiGain.gain.value = 0.0;
      quasiGain.connect(master);

      const panL = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      const panR = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (panL && panR) {
        panL.pan.value = -0.78;
        panR.pan.value = 0.78;
        panL.connect(quasiGain);
        panR.connect(quasiGain);
      }

      const oscQuasiL = ctx.createOscillator();
      oscQuasiL.type = "sine";
      oscQuasiL.frequency.value = 220.0;
      oscQuasiL.connect(panL || quasiGain);

      const oscQuasiR = ctx.createOscillator();
      oscQuasiR.type = "sine";
      oscQuasiR.frequency.value = 221.4;
      oscQuasiR.connect(panR || quasiGain);

      // Glacial crystalline high overtone (for stasis_asymptote vacuum silence)
      const iceGain = ctx.createGain();
      iceGain.gain.value = 0.0;
      iceGain.connect(master);
      const iceOsc = ctx.createOscillator();
      iceOsc.type = "sine";
      iceOsc.frequency.value = 5480;
      iceOsc.connect(iceGain);

      // Deep oceanic tidal sub-resonance (for retro_echo / memory sea)
      const subGain = ctx.createGain();
      subGain.gain.value = 0.0;
      subGain.connect(master);
      const subOsc = ctx.createOscillator();
      subOsc.type = "sine";
      subOsc.frequency.value = 48.5;
      subOsc.connect(subGain);

      oscBase.start();
      oscFifth.start();
      oscQuasiL.start();
      oscQuasiR.start();
      iceOsc.start();
      subOsc.start();

      this.ctx = ctx;
      this.masterGain = master;
      this.droneFilter = droneFilter;
      this.oscBase = oscBase;
      this.oscFifth = oscFifth;
      this.oscQuasiL = oscQuasiL;
      this.oscQuasiR = oscQuasiR;
      this.quasiGain = quasiGain;
      this.iceOsc = iceOsc;
      this.iceGain = iceGain;
      this.subOsc = subOsc;
      this.subGain = subGain;
      return true;
    } catch {
      return false;
    }
  }

  setEnabled(on) {
    const next = Boolean(on);
    if (next && !this._initGraph()) return false;
    this.enabled = next;
    if (this.ctx && this.masterGain) {
      if (this.enabled && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.34 : 0.0, now, 0.25);
    }
    return this.enabled;
  }

  update({ regime = "linear_present", wPhase = 0, augurWeight = 0, towerCollapse = 0 } = {}) {
    this._lastState = { regime, wPhase, augurWeight, towerCollapse };
    if (!this.enabled || !this.ctx) return;

    const now = this.ctx.currentTime;
    const absW = Math.min(1, Math.abs(Number(wPhase) || 0));
    const aug = Math.max(0, Math.min(1, Number(augurWeight) || 0));
    const tc = Math.max(0, Math.min(1, Number(towerCollapse) || 0));

    // Regime-specific acoustic morphing
    let cutoff = 340 + absW * 260 + tc * 480;
    let iceLevel = 0.0;
    let subLevel = 0.05 + absW * 0.08;

    if (regime === "stasis_asymptote") {
      // Vacuum silence: drain mid/low warmth and leave crisp crystalline high overtone
      cutoff = 95;
      iceLevel = 0.032;
      subLevel = 0.01;
    } else if (regime === "retro_echo") {
      // Deep memory tide resonance
      cutoff = 240;
      subLevel = 0.16;
    } else if (regime === "prograde_offset") {
      // Bright taut harmonic tension
      cutoff = 560;
      subLevel = 0.04;
    } else if (regime === "non_physical_frame_gated") {
      // Cathedral resonant shimmer
      cutoff = 460;
      iceLevel = 0.018;
      subLevel = 0.12;
    }

    const quasiLevel = Math.min(0.14, absW * 0.09 + aug * 0.07 + tc * 0.09);
    const detuneHz = 0.8 + absW * 3.8 + aug * 2.4 + tc * 4.5;

    this.droneFilter.frequency.setTargetAtTime(cutoff, now, 0.35);
    this.quasiGain.gain.setTargetAtTime(quasiLevel, now, 0.3);
    this.oscQuasiL.frequency.setTargetAtTime(220.0 - detuneHz * 0.5, now, 0.25);
    this.oscQuasiR.frequency.setTargetAtTime(220.0 + detuneHz * 0.5, now, 0.25);
    this.iceGain.gain.setTargetAtTime(iceLevel, now, 0.4);
    this.subGain.gain.setTargetAtTime(subLevel, now, 0.35);
  }

  dispose() {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.enabled = false;
  }
}
