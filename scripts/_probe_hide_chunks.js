// pre-js: detach chunk meshes matching a name regex (window.__HIDE_RE), e.g. "_d[12]$".
(() => {
  const re = new RegExp(String(window.__HIDE_RE || "_d[12]$"));
  let removed = 0;
  const tick = () => {
    const se = window.__worldSandboxApp?.engine;
    if (!se?.scene) return;
    const victims = [];
    se.scene.traverse((o) => {
      if (/^cdlod_f\d+_d\d+$/.test(o.name || "") && re.test(o.name) && o.parent) victims.push(o);
    });
    for (const v of victims) { v.parent.remove(v); removed++; }
    if (removed > 0) window.__HIDE_RESULT = `detached ${removed} chunk(s) matching ${re}`;
  };
  const iv = setInterval(tick, 100);
  setTimeout(() => clearInterval(iv), 40000);
  return `chunk-detacher ${re}`;
})()
