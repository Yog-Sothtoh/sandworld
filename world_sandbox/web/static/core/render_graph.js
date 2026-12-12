/**
 * core/render_graph.js
 *
 * Declarative WebGL2 Render Graph with:
 *  - Observation-driven pass gating (inactive passes incur 0 draw calls & 0 shader compiles)
 *  - Managed full-res (1.0) and half-res (0.5) offscreen WebGLRenderTarget pools
 *  - Deterministic execution ordering and clean resize/disposal lifecycle
 */

import * as THREE from "three";

export class RenderGraph {
  constructor(renderer, options = {}) {
    this.renderer = renderer;
    this.shaderRegistry = options.shaderRegistry || null;
    this._passes = new Map();
    this._sortedPasses = [];
    this._dirtyOrder = true;

    this._targets = new Map();
    this._width = Math.max(1, options.width || 1);
    this._height = Math.max(1, options.height || 1);
    this._pixelRatio = Math.max(1, options.pixelRatio || 1);

    this._lastFrameStats = {
      activePasses: [],
      skippedPasses: [],
      totalMs: 0,
    };
  }

  /**
   * Register a render pass descriptor:
   * {
   *   id: string,
   *   order: number,
   *   resolutionScale?: number (default 1.0; use 0.5 for half-res raymarching),
   *   isActive: (obsState, ctx) => boolean,
   *   init?: (ctx) => void,
   *   execute: (ctx) => void,
   *   resize?: (width, height, ctx) => void,
   *   dispose?: () => void,
   * }
   */
  addPass(pass) {
    if (!pass || !pass.id || typeof pass.execute !== 'function') {
      throw new Error('[RenderGraph] addPass requires { id, execute }');
    }
    const normalized = {
      order: 100,
      resolutionScale: 1.0,
      isActive: () => true,
      ...pass,
      _initialized: false,
    };
    this._passes.set(pass.id, normalized);
    this._dirtyOrder = true;
    return this;
  }

  removePass(id) {
    const pass = this._passes.get(id);
    if (!pass) return;
    if (pass._initialized && typeof pass.dispose === 'function') {
      pass.dispose();
    }
    this._passes.delete(id);
    this._dirtyOrder = true;
  }

  getPass(id) {
    return this._passes.get(id) || null;
  }

  /**
   * Acquire or lazily allocate a managed offscreen render target scaled by `scale`.
   */
  acquireTarget(name, options = {}) {
    const scale = options.resolutionScale ?? 1.0;
    const w = Math.max(2, Math.floor(this._width * this._pixelRatio * scale));
    const h = Math.max(2, Math.floor(this._height * this._pixelRatio * scale));

    const existing = this._targets.get(name);
    if (existing) {
      if (existing.rt.width !== w || existing.rt.height !== h) {
        existing.rt.setSize(w, h);
      }
      return existing.rt;
    }

    const rtParams = {
      minFilter: options.minFilter ?? THREE.LinearFilter,
      magFilter: options.magFilter ?? THREE.LinearFilter,
      format: options.format ?? THREE.RGBAFormat,
      type: options.type ?? THREE.HalfFloatType,
      depthBuffer: options.depthBuffer ?? false,
      stencilBuffer: false,
    };

    const rt = new THREE.WebGLRenderTarget(w, h, rtParams);
    if (options.withDepthTexture) {
      const dt = new THREE.DepthTexture(w, h);
      dt.format = THREE.DepthFormat;
      dt.type = THREE.UnsignedIntType;
      rt.depthTexture = dt;
    }

    this._targets.set(name, { rt, scale, options });
    return rt;
  }

  getTarget(name) {
    const entry = this._targets.get(name);
    return entry ? entry.rt : null;
  }

  setSize(width, height, pixelRatio = this._pixelRatio) {
    const nw = Math.max(1, Math.floor(width));
    const nh = Math.max(1, Math.floor(height));
    const npr = Math.max(0.5, pixelRatio || 1);
    if (nw === this._width && nh === this._height && npr === this._pixelRatio) {
      return;
    }
    this._width = nw;
    this._height = nh;
    this._pixelRatio = npr;

    for (const { rt, scale } of this._targets.values()) {
      const tw = Math.max(2, Math.floor(nw * npr * scale));
      const th = Math.max(2, Math.floor(nh * npr * scale));
      rt.setSize(tw, th);
    }

    for (const pass of this._passes.values()) {
      if (pass._initialized && typeof pass.resize === 'function') {
        const pw = Math.max(2, Math.floor(nw * npr * pass.resolutionScale));
        const ph = Math.max(2, Math.floor(nh * npr * pass.resolutionScale));
        pass.resize(pw, ph, this);
      }
    }
  }

  _ensureOrder() {
    if (!this._dirtyOrder) return;
    this._sortedPasses = Array.from(this._passes.values()).sort((a, b) => a.order - b.order);
    this._dirtyOrder = false;
  }

  /**
   * Execute all currently active passes in deterministic order.
   */
  execute(obsState, frameCtx = {}) {
    this._ensureOrder();

    const activePasses = [];
    const skippedPasses = [];
    const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const sharedCtx = {
      renderer: this.renderer,
      graph: this,
      shaderRegistry: this.shaderRegistry,
      obsState,
      width: this._width,
      height: this._height,
      pixelRatio: this._pixelRatio,
      outputs: {},
      ...frameCtx,
    };

    for (const pass of this._sortedPasses) {
      let shouldRun = false;
      try {
        shouldRun = Boolean(pass.isActive(obsState, sharedCtx));
      } catch (err) {
        console.error(`[RenderGraph] isActive failed for "${pass.id}":`, err);
        shouldRun = false;
      }

      if (!shouldRun) {
        skippedPasses.push(pass.id);
        continue;
      }

      if (!pass._initialized) {
        if (typeof pass.init === 'function') {
          pass.init(sharedCtx);
        }
        pass._initialized = true;
      }

      pass.execute(sharedCtx);
      activePasses.push(pass.id);
    }

    const tEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this._lastFrameStats = {
      activePasses,
      skippedPasses,
      totalMs: Number((tEnd - tStart).toFixed(3)),
    };

    return sharedCtx.outputs;
  }

  getStats() {
    return {
      ...this._lastFrameStats,
      registeredPasses: this._passes.size,
      allocatedTargets: this._targets.size,
      width: this._width,
      height: this._height,
      pixelRatio: this._pixelRatio,
    };
  }

  dispose() {
    for (const pass of this._passes.values()) {
      if (pass._initialized && typeof pass.dispose === 'function') {
        pass.dispose();
      }
    }
    this._passes.clear();
    this._sortedPasses = [];

    for (const { rt } of this._targets.values()) {
      if (rt.depthTexture) rt.depthTexture.dispose();
      rt.dispose();
    }
    this._targets.clear();
  }
}
