(() => {
  const se = window.__worldSandboxApp && window.__worldSandboxApp.engine;
  if (!se || !se.scene) return { error: "engine/scene unavailable" };
  const scene = se.scene;
  const renderer = se.renderer;

  const mats = new Map();
  const texs = new Map();
  const hiddenRoots = [];
  let meshCount = 0;

  const rootNameOf = (o) => {
    let r = o;
    let name = "(detached)";
    while (r) {
      if (!r.parent) { name = r.name || r.type; break; }
      if (r.parent === scene) { name = r.name || r.type; break; }
      r = r.parent;
    }
    return name;
  };
  const effectiveVisible = (o) => {
    let p = o;
    while (p) { if (!p.visible) return false; p = p.parent; }
    return true;
  };
  const noteTex = (t, slot, owner) => {
    if (!t || !t.isTexture) return;
    let rec = texs.get(t.uuid);
    if (!rec) {
      rec = {
        uuid: t.uuid,
        slots: 0,
        loaded: Boolean(t.image),
        size: t.image && t.image.width ? `${t.image.width}x${t.image.height}` : null,
        firstSlot: slot,
        owners: [],
      };
      texs.set(t.uuid, rec);
    }
    rec.slots++;
    if (rec.owners.length < 3) rec.owners.push(`${owner}.${slot}`);
  };

  scene.traverse((o) => {
    if (o.isMesh) meshCount++;
    const list = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of list) {
      if (!m || !m.uuid) continue;
      let rec = mats.get(m.uuid);
      if (!rec) {
        rec = {
          uuid: m.uuid,
          type: m.type,
          name: m.name || "",
          matVisible: m.visible !== false,
          transparent: Boolean(m.transparent),
          opacity: m.opacity,
          objects: 0,
          visibleObjects: 0,
          roots: [],
          flags: {},
          emptyTexSlots: [],
          texCount: 0,
        };
        mats.set(m.uuid, rec);
      }
      rec.objects++;
      if (effectiveVisible(o)) rec.visibleObjects++;
      const rn = rootNameOf(o);
      if (rec.roots.length < 3 && !rec.roots.includes(rn)) rec.roots.push(rn);

      // standard material texture slots
      for (const key of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap",
                         "alphaMap", "bumpMap", "displacementMap", "lightMap", "envMap"]) {
        if (m[key] !== undefined && m[key] !== null) {
          noteTex(m[key], key, m.name || m.type);
          rec.texCount++;
        }
      }
      // shader uniforms
      if (m.uniforms) {
        for (const [k, holder] of Object.entries(m.uniforms)) {
          const v = holder && holder.value;
          if (v && v.isTexture) {
            noteTex(v, k, m.name || m.type);
            rec.texCount++;
            if (!v.image && rec.emptyTexSlots.length < 6) rec.emptyTexSlots.push(k);
          } else if (typeof v === "number" && /^(uHas|uShow|uEnable|uUse)/.test(k) && rec.flags[k] === undefined) {
            rec.flags[k] = v;
          } else if (typeof v === "boolean" && /^(uHas|uShow|uEnable|uUse)/.test(k) && rec.flags[k] === undefined) {
            rec.flags[k] = v;
          }
        }
      }
    }
  });

  for (const c of scene.children) {
    if (!c.visible) {
      let n = 0;
      c.traverse(() => { n++; });
      hiddenRoots.push({ name: c.name || c.type, nodes: n });
    }
  }

  const allMats = Array.from(mats.values());
  const usedMats = allMats.filter((m) => m.visibleObjects > 0);
  const deadMats = allMats.filter((m) => m.visibleObjects === 0);

  const allTexs = Array.from(texs.values());
  const emptyTexs = allTexs.filter((t) => !t.loaded);

  // resource fetch accounting (what actually came over the wire this session)
  const resources = performance.getEntriesByType("resource");
  const groups = new Map();
  for (const e of resources) {
    let key = e.name.replace(location.origin, "");
    const m = key.match(/^\/[^?]*?\/(assets|cartridges|static)\/([^/]+)\//);
    if (m && m[1] === "cartridges") key = `cartridges/${m[2]}`;
    else if (m && m[1] === "static") key = `static/${m[2]}`;
    else if (key.startsWith("/api/")) key = "api";
    else key = key.split("?")[0];
    const rec = groups.get(key) || { count: 0, bytes: 0 };
    rec.count++;
    rec.bytes += Number(e.transferSize || e.encodedBodySize || 0);
    groups.set(key, rec);
  }
  const resourceGroups = Array.from(groups.entries())
    .map(([k, v]) => ({ group: k, files: v.count, mb: Math.round((v.bytes / 1048576) * 10) / 10 }))
    .sort((a, b) => b.files - a.files)
    .slice(0, 24);

  const flags = {};
  for (const m of allMats) {
    const keys = Object.keys(m.flags);
    if (keys.length) {
      const tag = `${m.name || m.type}#${m.uuid.slice(0, 6)}`;
      flags[tag] = { objects: m.objects, roots: m.roots, flags: m.flags };
    }
  }

  const summarize = (m) => ({
    type: m.type,
    name: m.name,
    objects: m.objects,
    visibleObjects: m.visibleObjects,
    matVisible: m.matVisible,
    transparent: m.transparent,
    roots: m.roots,
    texCount: m.texCount,
  });

  return {
    view: {
      camera: se.camera ? se.camera.position.toArray().map((v) => Math.round(v * 1000) / 1000) : null,
      target: se.controls && se.controls.target ? se.controls.target.toArray().map((v) => Math.round(v * 1000) / 1000) : null,
      alt: se.controls && se.camera ? Math.round((se.camera.position.distanceTo(se.controls.target)) * 1000) / 1000 : null,
    },
    counts: {
      meshes: meshCount,
      materials: allMats.length,
      materialsOnVisibleObjects: usedMats.length,
      materialsWithZeroVisibleObjects: deadMats.length,
      textures: allTexs.length,
      texturesWithoutImage: emptyTexs.length,
      rendererTextures: renderer ? renderer.info.memory.textures : null,
      rendererGeometries: renderer ? renderer.info.memory.geometries : null,
      programs: renderer ? renderer.info.programs.length : null,
    },
    hiddenRoots,
    deadMaterials: deadMats.slice(0, 40).map(summarize),
    emptyTextureSlots: emptyTexs.slice(0, 40),
    flags,
    resourceGroups,
  };
})()
