/**
 * TemporalOceanPass — Standalone Step 3B Ocean Strata Pass Module (for Wave 2 assembly).
 *
 * Encapsulates the 4-component Geographic Temporal Field T(p) = [deltaTau, r, H, M]^T
 * evaluation and coastal-converged raymarch uniform synchronization without adding any
 * extra sampler2D bindings.
 */

export class TemporalOceanPass {
  constructor(options = {}) {
    this.enabled = options.enabled !== false;
    this.oceanMemoryGain = Number.isFinite(Number(options.oceanMemoryGain))
      ? Number(options.oceanMemoryGain)
      : 1.15;
    this.mirageGain = Number.isFinite(Number(options.mirageGain))
      ? Number(options.mirageGain)
      : 1.2;
    this.prismGain = Number.isFinite(Number(options.prismGain))
      ? Number(options.prismGain)
      : 1.15;
  }

  applyToMaterial(material, { worldTime = 0, observerFilter = null } = {}) {
    if (!material || !material.uniforms) return;
    const u = material.uniforms;
    if (u.uTemporalGlobal?.value) {
      u.uTemporalGlobal.value.x = this.enabled ? 1.0 : 0.0;
      if (Number.isFinite(Number(worldTime))) {
        u.uTemporalGlobal.value.y = Number(worldTime);
      }
    }
    if (u.uTemporalTuning?.value) {
      u.uTemporalTuning.value.x = this.oceanMemoryGain;
      u.uTemporalTuning.value.y = this.mirageGain;
      u.uTemporalTuning.value.w = this.prismGain;
    }
    if (Array.isArray(observerFilter) && observerFilter.length >= 4 && u.uObserverFilter?.value) {
      u.uObserverFilter.value.set(
        Number(observerFilter[0]) || 0,
        Number(observerFilter[1]) || 0,
        Number(observerFilter[2]) || 0,
        Number(observerFilter[3]) || 0
      );
    }
  }
}
