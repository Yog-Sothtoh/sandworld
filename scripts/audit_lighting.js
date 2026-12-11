(() => {
  const se = window.__worldSandboxApp.engine;
  const tgt = se.controls.target.clone();
  const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;
  const up = tgt.clone().normalize();
  const sun = (se._currentSunDirection || se._defaultSunDirection || { x: 0, y: 0, z: 0 }).clone
    ? (se._currentSunDirection || se._defaultSunDirection).clone().normalize()
    : null;
  const elev = sun ? Math.asin(Math.max(-1, Math.min(1, sun.dot(up)))) * 180 / Math.PI : null;
  const key = se.keyLight;
  const sc = key?.shadow?.camera;
  let terrainReceive = null, terrainMat = null, terrainCount = 0;
  se.scene.traverse((o) => {
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (m && m.uniforms && m.uniforms.uPlanetRadius) {
      terrainCount++;
      if (terrainReceive === null) terrainReceive = o.receiveShadow;
      if (!terrainMat) terrainMat = { isShaderMaterial: !!m.isShaderMaterial, lights: !!m.lights };
    }
  });
  return JSON.stringify({
    planetR: R,
    target: [tgt.x, tgt.y, tgt.z].map((v) => +v.toFixed(4)),
    up: [up.x, up.y, up.z].map((v) => +v.toFixed(4)),
    sun: sun ? [sun.x, sun.y, sun.z].map((v) => +v.toFixed(4)) : null,
    sunElevationDegAtTarget: elev === null ? null : +elev.toFixed(2),
    hasCurrentSun: !!se._currentSunDirection,
    hasDefaultSun: !!se._defaultSunDirection,
    keyLight: key ? {
      color: '#' + key.color.getHexString(),
      intensity: +key.intensity.toFixed(3),
      castShadow: key.castShadow,
      mapSize: key.shadow?.mapSize?.width,
      bias: key.shadow?.bias,
      normalBias: key.shadow?.normalBias,
      radius: key.shadow?.radius,
      frustum: sc ? { l: sc.left, r: sc.right, t: sc.top, b: sc.bottom, n: sc.near, f: +sc.far.toFixed(3) } : null,
      pos: [key.position.x, key.position.y, key.position.z].map((v) => +v.toFixed(3)),
    } : null,
    hemi: se.hemiLight ? { sky: '#' + se.hemiLight.color.getHexString(), ground: '#' + se.hemiLight.groundColor.getHexString(), intensity: +se.hemiLight.intensity.toFixed(3) } : null,
    ambient: se.ambientLight ? +se.ambientLight.intensity.toFixed(3) : null,
    envIntensity: se.scene.environmentIntensity,
    shadowMap: { enabled: se.renderer.shadowMap.enabled, autoUpdate: se.renderer.shadowMap.autoUpdate, type: se.renderer.shadowMap.type },
    toneMapping: se.renderer.toneMapping,
    exposure: se.renderer.toneMappingExposure,
    terrainMeshCount: terrainCount,
    terrainReceiveShadow: terrainReceive,
    terrainMaterial: terrainMat,
  });
})()
