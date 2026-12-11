/**
 * WorldSandbox V3 — Planetary Shaders Facade (modular ES Module entry point).
 *
 * Re-exports all planetary surface, atmosphere, cloud, deep-space, dimensional,
 * and uniform updater APIs from `./planetary_shaders/*` with 100% backward compatibility.
 */

export { createPlanetSurfaceMaterial } from "./planetary_shaders/surface.js";
export { createAtmosphereShell, createCloudShell } from "./planetary_shaders/atmosphere.js";
export { createDeepSpaceBackdrop } from "./planetary_shaders/space_backdrop.js";
export { updatePlanetShaderUniforms } from "./planetary_shaders/uniforms.js";
export {
  createDimensionalCanopyShell,
  createWheelToTowerSingularity,
} from "./planetary_shaders/dimensional.js";
