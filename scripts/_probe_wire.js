// pre-js: force EVERY mesh through one red wireframe material via scene.overrideMaterial.
// The engine never touches scene.overrideMaterial, so this is the only unoverridable view.
(() => {
  const tick = () => {
    const se = window.__worldSandboxApp?.engine;
    if (!se?.scene) return;
    if (se.scene.overrideMaterial) return;
    let proto = null;
    se.scene.traverse((o) => {
      if (!proto && o.isMesh && o.material && o.material.type === "MeshBasicMaterial") proto = o.material;
    });
    if (!proto) return;
    const m = proto.clone();
    m.color = proto.color.clone();
    m.color.setHex(0xff3322);
    m.wireframe = true;
    m.map = null;
    m.transparent = false;
    m.opacity = 1;
    m.depthTest = true;
    m.depthWrite = true;
    m.side = 2;
    se.scene.overrideMaterial = m;
    window.__HIDE_RESULT = "overrideMaterial set";
  };
  const iv = setInterval(tick, 120);
  setTimeout(() => clearInterval(iv), 40000);
  return "override-wireframe installed";
})()
