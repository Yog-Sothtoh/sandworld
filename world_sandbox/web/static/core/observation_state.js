/**
 * core/observation_state.js
 *
 * Single source of truth for observer-relative rendering state.
 * Decouples camera, dimensional phase, perspective filtering, manifold mixing,
 * holonomy path accumulation, and local focus apertures from individual render passes.
 *
 * Zero domain-specific hardcoding: all fields are pure geometric / optical quantities.
 */

export const PERSPECTIVE_MODES = Object.freeze({
  FILTERED: 'filtered',
  UNFILTERED: 'unfiltered',
});

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class ObservationState {
  constructor(initial = {}) {
    this._version = 0;
    this._listeners = new Set();

    // Primary spatial & dimensional coordinates
    this.cameraAlt = initial.cameraAlt ?? 40.0;
    this.cameraDist = initial.cameraDist ?? 50.0;
    this.planetRadius = initial.planetRadius ?? 10.0;
    this.wPhase = initial.wPhase ?? 0.0;

    // Observer perspective & cognitive filter
    this.perspectiveMode = initial.perspectiveMode ?? PERSPECTIVE_MODES.FILTERED;
    this.unfilteredWeight = initial.unfilteredWeight ?? 0.0;
    this.hysteresisWeight = initial.hysteresisWeight ?? 0.0;

    // Dual-chart conformal inversion parameters (R, center UV, amount)
    this.inversion = {
      radius: 0.32,
      centerX: 0.5,
      centerY: 0.5,
      amount: 0.0,
      ...(initial.inversion || {}),
    };

    // Independent SO(4) six-plane rotation angles: [XY, XZ, YZ, XW, YW, ZW]
    this.so4Angles = Array.isArray(initial.so4Angles) && initial.so4Angles.length === 6
      ? initial.so4Angles.slice()
      : [0, 0, 0, 0, 0, 0];

    // Path-dependent holonomy & chart obstruction (Cech H1)
    this.holonomyPhase = initial.holonomyPhase ?? 0.0;
    this.chartObstruction = initial.chartObstruction ?? 0.0;
    this.leafCount = initial.leafCount ?? 1;
    this.leafPhase = initial.leafPhase ?? 0.0;

    // Continuous non-Euclidean background manifold weights (blended via scalar field phi)
    this.voidMix = {
      infiniteManifold: 0.0,
      hyperbolic: 0.0,
      apollonian: 0.0,
      kleinian: 0.0,
      twistMode: 0,
      twistK: 0.0,
      compactification: 0.0,
      phiRange: 38.0,
      ...(initial.voidMix || {}),
    };

    // Planetary surreal subsystem activation gates
    this.eversionProgress = initial.eversionProgress ?? 0.0;
    this.temporalOceanEnabled = initial.temporalOceanEnabled ?? false;
    this.shadowResidualEnabled = initial.shadowResidualEnabled ?? false;
    this.interiorCutaway = initial.interiorCutaway ?? false;
    this.opticalLensActive = initial.opticalLensActive ?? false;

    // Local focus point (lat/lon in degrees + aperture radius in radians)
    this.focus = {
      active: false,
      latDeg: 0.0,
      lonDeg: 0.0,
      apertureRad: 0.08,
      ...(initial.focus || {}),
    };
  }

  get version() {
    return this._version;
  }

  /**
   * Returns true when the observer is in strict default W=0 filtered state
   * (zero extra passes, zero extra draw calls).
   */
  isDefaultReality() {
    return (
      Math.abs(this.wPhase) < 1e-3 &&
      this.unfilteredWeight < 0.01 &&
      this.eversionProgress < 0.01 &&
      !this.interiorCutaway &&
      !this.hasActiveVoidManifold() &&
      this.inversion.amount < 1e-3
    );
  }

  hasActiveVoidManifold() {
    const v = this.voidMix;
    return (
      v.infiniteManifold > 0.005 ||
      v.hyperbolic > 0.005 ||
      v.apollonian > 0.005 ||
      v.kleinian > 0.005
    );
  }

  isEversionActive() {
    return this.eversionProgress > 0.01 || this.wPhase < -0.02;
  }

  isInteriorActive() {
    if (this.interiorCutaway) return true;
    return this.unfilteredWeight > 0.02 && this.cameraDist < this.planetRadius * 3.4;
  }

  /**
   * Batch-update state fields and notify listeners once if anything changed.
   */
  patch(partial) {
    if (!partial || typeof partial !== 'object') return false;
    let changed = false;

    const scalarKeys = [
      'cameraAlt',
      'cameraDist',
      'planetRadius',
      'wPhase',
      'perspectiveMode',
      'unfilteredWeight',
      'hysteresisWeight',
      'holonomyPhase',
      'chartObstruction',
      'leafCount',
      'leafPhase',
      'eversionProgress',
      'temporalOceanEnabled',
      'shadowResidualEnabled',
      'interiorCutaway',
      'opticalLensActive',
    ];

    for (const k of scalarKeys) {
      if (k in partial && partial[k] !== this[k]) {
        this[k] = partial[k];
        changed = true;
      }
    }

    if (partial.inversion && typeof partial.inversion === 'object') {
      for (const k of ['radius', 'centerX', 'centerY', 'amount']) {
        if (k in partial.inversion && partial.inversion[k] !== this.inversion[k]) {
          this.inversion[k] = partial.inversion[k];
          changed = true;
        }
      }
    }

    if (partial.voidMix && typeof partial.voidMix === 'object') {
      for (const k of Object.keys(this.voidMix)) {
        if (k in partial.voidMix && partial.voidMix[k] !== this.voidMix[k]) {
          this.voidMix[k] = partial.voidMix[k];
          changed = true;
        }
      }
    }

    if (partial.focus && typeof partial.focus === 'object') {
      for (const k of ['active', 'latDeg', 'lonDeg', 'apertureRad']) {
        if (k in partial.focus && partial.focus[k] !== this.focus[k]) {
          this.focus[k] = partial.focus[k];
          changed = true;
        }
      }
    }

    if (Array.isArray(partial.so4Angles) && partial.so4Angles.length === 6) {
      for (let i = 0; i < 6; i++) {
        if (partial.so4Angles[i] !== this.so4Angles[i]) {
          this.so4Angles[i] = partial.so4Angles[i];
          changed = true;
        }
      }
    }

    if (changed) {
      this.unfilteredWeight = clamp(this.unfilteredWeight, 0, 1);
      this.eversionProgress = clamp(this.eversionProgress, 0, 1);
      this._version += 1;
      for (const fn of this._listeners) {
        try {
          fn(this);
        } catch (err) {
          console.error('[ObservationState] listener error:', err);
        }
      }
    }
    return changed;
  }

  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  snapshot() {
    return {
      version: this._version,
      cameraAlt: this.cameraAlt,
      cameraDist: this.cameraDist,
      planetRadius: this.planetRadius,
      wPhase: this.wPhase,
      perspectiveMode: this.perspectiveMode,
      unfilteredWeight: this.unfilteredWeight,
      eversionProgress: this.eversionProgress,
      defaultReality: this.isDefaultReality(),
      activeVoid: this.hasActiveVoidManifold(),
      eversionActive: this.isEversionActive(),
      interiorActive: this.isInteriorActive(),
      inversion: { ...this.inversion },
      voidMix: { ...this.voidMix },
      focus: { ...this.focus },
    };
  }
}
