(() => {
  const se = window.__worldSandboxApp && window.__worldSandboxApp.engine;
  const shell = se && se._eversionShell;
  if (!shell) return { error: "no shell" };
  const frag = shell.fragField;
  const out = { plates: frag ? frag.plates.length : null, meshes: [] };
  shell.group.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    const tris = g ? (g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0)) : 0;
    out.meshes.push({ name: o.name, tris: Math.round(tris), visible: o.visible });
  });
  return out;
})()
