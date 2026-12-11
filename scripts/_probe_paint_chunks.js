// pre-js: give every CDLOD chunk a flat wireframe colour so chunk boundaries become obvious.
// Colours repeat by (face, depth) so an out-of-place coarse chunk is instantly visible.
(() => {
  const palette = [0xff5555, 0x55ff77, 0x5588ff, 0xffdd44, 0xff66cc, 0x44ffee,
                   0xff9944, 0xaa66ff, 0x99ff33, 0xff3388, 0x33aaff, 0xffee99];
  let painted = 0;
  let protoMat = null;
  const tick = () => {
    const e = window.__worldSandboxApp?.engine;
    if (!e?.scene) return;
    if (!protoMat) {
      e.scene.traverse((o) => {
        if (protoMat) return;
        if (o.isMesh && o.material && o.material.type === "MeshBasicMaterial") protoMat = o.material;
      });
      if (!protoMat) return;
    }
    let n = 0;
    e.scene.traverse((o) => {
      if (!/^cdlod_f\d+_d\d+$/.test(o.name || "")) return;
      if (o.userData.__painted) return;
      const depth = Number((o.name.match(/_d(\d+)$/) || [0, 0])[1]);
      const face = Number((o.name.match(/^cdlod_f(\d+)/) || [0, 0])[1]);
      const m = protoMat.clone();
      m.color = protoMat.color.clone();
      m.color.setHex(palette[(face * 3 + depth * 5) % palette.length]);
      m.wireframe = true;
      m.transparent = false;
      m.opacity = 1;
      m.map = null;
      m.depthTest = true;
      m.depthWrite = true;
      o.material = m;
      o.userData.__painted = true;
      n++;
    });
    painted += n;
    if (painted > 0) window.__HIDE_RESULT = `painted ${painted} chunks`;
  };
  const iv = setInterval(tick, 150);
  setTimeout(() => clearInterval(iv), 40000);
  return "chunk-painter installed";
})()
