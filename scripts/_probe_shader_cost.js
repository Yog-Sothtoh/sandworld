// early-js hook: attribute GPU shader link cost to individual programs.
// ANGLE/D3D11 defers GLSL->HLSL translation + fxc compilation to linkProgram, so timing that
// call and recording the attached shader source sizes identifies the expensive shaders.
(() => {
  if (typeof window === "undefined") return;
  const P = window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype;
  if (!P) return;
  window.__shaderCosts = [];
  const srcLen = new WeakMap();
  const progShaders = new WeakMap();

  const origSource = P.shaderSource;
  P.shaderSource = function (sh, src) {
    try { srcLen.set(sh, String(src || "").length); } catch { /* ignore */ }
    return origSource.call(this, sh, src);
  };

  const origAttach = P.attachShader;
  P.attachShader = function (prog, sh) {
    try {
      const arr = progShaders.get(prog) || [];
      arr.push(sh);
      progShaders.set(prog, arr);
    } catch { /* ignore */ }
    return origAttach.call(this, prog, sh);
  };

  const origLink = P.linkProgram;
  P.linkProgram = function (prog) {
    const t0 = performance.now();
    const r = origLink.call(this, prog);
    const dt = performance.now() - t0;
    let a = 0, b = 0;
    const arr = progShaders.get(prog) || [];
    for (const sh of arr) {
      const len = srcLen.get(sh) || 0;
      if (len > a) { b = a; a = len; } else if (len > b) { b = len; }
    }
    window.__shaderCosts.push({ ms: Math.round(dt), vs: a, fs: b });
    return r;
  };
  return "shader-cost hook installed";
})()
