// pre-js: DETACH a subtree from the scene graph so nothing can re-enable it.
// (mesh.visible and material.visible are both recomputed/overwritten by the engine's
//  per-frame visibility pass, so the only reliable A/B kill is removal from the graph.)
(() => {
  const needles = String(window.__HIDE_SUBSTR || "planetary_cdlod_terrain").split("|");
  let removed = 0;
  const tick = () => {
    const se = window.__worldSandboxApp?.engine;
    if (!se?.scene) return;
    const victims = [];
    se.scene.traverse((o) => {
      if (needles.includes(o.name) && o.parent) victims.push(o);
    });
    for (const v of victims) {
      v.parent.remove(v);
      removed++;
    }
    if (removed > 0) window.__HIDE_RESULT = `detached ${removed} node(s): ${needles.join(",")}`;
  };
  const iv = setInterval(tick, 100);
  setTimeout(() => clearInterval(iv), 40000);
  return "detacher installed";
})()
