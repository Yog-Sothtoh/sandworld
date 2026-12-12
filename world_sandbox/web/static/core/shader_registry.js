/**
 * core/shader_registry.js
 *
 * Lazy micro-shader registry with source-size budgeting and opt-in shader diagnostics.
 * Prevents cold-boot ANGLE/D3D11 stalls by deferring ShaderMaterial construction
 * until the owning RenderPass actually becomes active.
 */

export const DEFAULT_MAX_SHADER_BYTES = 28 * 1024; // 28 KB soft budget per micro-shader

export function isShaderDebugEnabled() {
  try {
    if (typeof window !== 'undefined') {
      const qs = new URLSearchParams(window.location.search || '');
      if (qs.get('shaderDebug') === '1') return true;
      if (window.localStorage && window.localStorage.getItem('ws.shaderDebug') === '1') {
        return true;
      }
    }
  } catch (_) {
    // Ignore restricted storage contexts
  }
  return false;
}

export class ShaderRegistry {
  constructor(options = {}) {
    this._factories = new Map();
    this._instances = new Map();
    this._metrics = new Map();
    this.maxShaderBytes = options.maxShaderBytes ?? DEFAULT_MAX_SHADER_BYTES;
    this.debug = options.debug ?? isShaderDebugEnabled();
  }

  /**
   * Register a lazy shader material factory.
   * Factory signature: () => THREE.ShaderMaterial
   */
  register(id, factory, meta = {}) {
    if (!id || typeof factory !== 'function') {
      throw new Error('[ShaderRegistry] register requires (id, factory)');
    }
    this._factories.set(id, { factory, meta });
  }

  has(id) {
    return this._factories.has(id);
  }

  isCompiled(id) {
    return this._instances.has(id);
  }

  /**
   * Lazily instantiate and return the ShaderMaterial for `id`.
   * Records source size and flags oversized shaders when debug is enabled.
   */
  acquire(id) {
    if (this._instances.has(id)) {
      return this._instances.get(id);
    }
    const entry = this._factories.get(id);
    if (!entry) {
      throw new Error(`[ShaderRegistry] unknown shader id: ${id}`);
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const mat = entry.factory();
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const vertBytes = typeof mat?.vertexShader === 'string' ? mat.vertexShader.length : 0;
    const fragBytes = typeof mat?.fragmentShader === 'string' ? mat.fragmentShader.length : 0;
    const totalBytes = vertBytes + fragBytes;

    const metric = {
      id,
      vertBytes,
      fragBytes,
      totalBytes,
      createMs: Number((t1 - t0).toFixed(2)),
      overBudget: totalBytes > this.maxShaderBytes,
      tier: entry.meta.tier || 'lazy',
    };
    this._metrics.set(id, metric);

    if (this.debug && metric.overBudget) {
      console.warn(
        `[ShaderRegistry] shader "${id}" is ${(totalBytes / 1024).toFixed(1)} KB ` +
          `(budget ${(this.maxShaderBytes / 1024).toFixed(1)} KB)`
      );
    }

    this._instances.set(id, mat);
    return mat;
  }

  release(id) {
    const mat = this._instances.get(id);
    if (mat && typeof mat.dispose === 'function') {
      mat.dispose();
    }
    this._instances.delete(id);
  }

  disposeAll() {
    for (const id of Array.from(this._instances.keys())) {
      this.release(id);
    }
    this._metrics.clear();
  }

  getReport() {
    const compiled = Array.from(this._metrics.values());
    const totalBytes = compiled.reduce((acc, m) => acc + m.totalBytes, 0);
    return {
      registeredCount: this._factories.size,
      compiledCount: compiled.length,
      totalCompiledKB: Number((totalBytes / 1024).toFixed(1)),
      debug: this.debug,
      shaders: compiled,
    };
  }
}
