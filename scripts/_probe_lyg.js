(() => {
  const se = window.__worldSandboxApp && window.__worldSandboxApp.engine;
  if (!se) return { error: "no engine" };
  const root = se.scene.getObjectByName("lyg_eversion_shell");
  if (!root) return { error: "no lyg shell" };
  const out = [];
  root.traverse((o) => {
    if (!o.isMesh && !o.isLine && !o.isPoints) return;
    const m = o.material;
    out.push({
      name: o.name || o.type,
      visible: o.visible,
      tris: o.geometry?.index ? o.geometry.index.count / 3 : (o.geometry?.attributes?.position?.count || 0) / 3,
      opacity: m?.uniforms?.uOpacity?.value,
      fractureFade: m?.uniforms?.uFractureFade?.value,
      hasTextures: m?.uniforms?.uHasTextures?.value,
      side: m?.side,
      transparent: !!m?.transparent,
    });
  });
  return { state: se._eversionShell?.getState?.(), meshes: out };
})()
