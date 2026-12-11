(() => {
  const se = window.__worldSandboxApp.engine;
  const key = se.keyLight;
  const sh = key?.shadow;
  let mat = null;
  se.scene.traverse((o) => {
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!mat && m && m.uniforms && m.uniforms.uShadowStrength) mat = m;
  });
  const gl = se.renderer.getContext();
  const programs = se.renderer.info?.programs || [];
  const badPrograms = [];
  // three keeps diagnostics on program objects only when compilation failed
  for (const p of programs) {
    if (p.diagnostics) {
      badPrograms.push({
        name: p.name,
        runnable: p.diagnostics.runnable !== false,
        programLog: (p.diagnostics.programLog || "").slice(0, 400),
        fragmentLog: (p.diagnostics.fragmentShader?.log || "").slice(0, 600),
      });
    }
  }
  return JSON.stringify({
    maxFragmentUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
    engineDemand: se.surfaceFragmentSamplerDemand,
    keyShadow: sh ? {
      hasMap: !!sh.map,
      hasTexture: !!sh.map?.texture,
      mapSize: sh.mapSize?.width,
      matrix: sh.matrix ? Array.from(sh.matrix.elements).map((v) => +v.toFixed(4)) : null,
    } : null,
    terrainUniforms: mat ? {
      strength: mat.uniforms.uShadowStrength.value,
      texel: [mat.uniforms.uShadowTexel.value.x, mat.uniforms.uShadowTexel.value.y],
      mapIsFallback: /DataTexture/.test(String(mat.uniforms.uShadowMap.value?.type)) && mat.uniforms.uShadowMap.value?.image?.width === 1,
      mapUuid: mat.uniforms.uShadowMap.value?.uuid?.slice(0, 8),
      shadowMapUuid: sh?.map?.texture?.uuid?.slice(0, 8),
      sameTexture: mat.uniforms.uShadowMap.value === sh?.map?.texture,
      strengthMatrixIdentityish: mat.uniforms.uShadowMatrix.value?.elements?.[15] === 1 &&
        mat.uniforms.uShadowMatrix.value?.elements?.[12] === 0,
    } : null,
    programCount: programs.length,
    badPrograms,
    closeFactor: se._surfaceCloseFactor,
    inOrreryHall: se._inOrreryHall,
  });
})()
