/**
 * WorldSandbox V3 — Unified Layer 2 Render Plugin Registry & Cartridge Asset Manifest Loader.
 *
 * Restores strict Layer-2 plugin isolation:
 *  - Caches ES Module dynamic imports by URL (`importModule(url)`)
 *  - Provides a normalized plugin lifecycle wrapper (`mount / update / dispose`)
 *  - Integrates with `GET /api/cartridges/{sandbox_id}/manifest` so render plugins
 *    can query available asset groups and perform altitude/distance-driven lazy streaming
 *    without hardcoding world-specific paths in the core engine.
 */

export class CartridgeAssetManifestClient {
  constructor({ apiBase = "" } = {}) {
    this._apiBase = String(apiBase || "").replace(/\/+$/, "");
    this._manifestCache = new Map();
    this._inFlight = new Map();
  }

  /**
   * Fetch and cache the cartridge manifest for `sandboxId`.
   * Returns `null` cleanly if no cartridge manifest exists (e.g. pure parametric worlds).
   */
  async loadManifest(sandboxId) {
    if (!sandboxId) return null;
    if (this._manifestCache.has(sandboxId)) {
      return this._manifestCache.get(sandboxId);
    }
    if (this._inFlight.has(sandboxId)) {
      return this._inFlight.get(sandboxId);
    }

    const url = `${this._apiBase}/api/cartridges/${encodeURIComponent(sandboxId)}/manifest`;
    const promise = (async () => {
      try {
        const resp = await fetch(url, { headers: { Accept: "application/json" } });
        if (!resp.ok) {
          this._manifestCache.set(sandboxId, null);
          return null;
        }
        const data = await resp.json();
        const fileSet = new Set();
        const groups = new Map();
        for (const entry of data.files || []) {
          if (!entry || !entry.path) continue;
          fileSet.add(entry.path);
          const grp = entry.group || "_root";
          if (!groups.has(grp)) groups.set(grp, []);
          groups.get(grp).push(entry);
        }
        const indexed = {
          sandboxId: data.sandbox_id || sandboxId,
          title: data.title || sandboxId,
          renderPlugins: Array.isArray(data.render_plugins) ? data.render_plugins : [],
          summary: data.summary || {},
          fileSet,
          groups,
          raw: data,
        };
        this._manifestCache.set(sandboxId, indexed);
        return indexed;
      } catch (_err) {
        this._manifestCache.set(sandboxId, null);
        return null;
      } finally {
        this._inFlight.delete(sandboxId);
      }
    })();

    this._inFlight.set(sandboxId, promise);
    return promise;
  }

  /** Check whether a relative asset path exists in a loaded cartridge manifest. */
  hasAsset(sandboxId, relPath) {
    const manifest = this._manifestCache.get(sandboxId);
    if (!manifest) return true; // Permissive fallback if manifest not loaded
    return manifest.fileSet.has(String(relPath || "").replace(/^\/+/, ""));
  }

  /** Return all asset entries belonging to a named group (for lazy streaming). */
  getGroupAssets(sandboxId, groupName) {
    const manifest = this._manifestCache.get(sandboxId);
    if (!manifest) return [];
    return manifest.groups.get(groupName) || [];
  }

  clear(sandboxId = null) {
    if (sandboxId) {
      this._manifestCache.delete(sandboxId);
    } else {
      this._manifestCache.clear();
    }
  }
}

export class RenderPluginRegistry {
  constructor({ apiBase = "" } = {}) {
    this._moduleCache = new Map();
    this._activeInstances = new Map();
    this.cartridgeClient = new CartridgeAssetManifestClient({ apiBase });
  }

  /** Dynamically import and cache an ES Module render plugin by URL. */
  async importModule(url) {
    if (!url) {
      throw new Error("RenderPluginRegistry.importModule requires a non-empty URL");
    }
    const key = String(url);
    if (this._moduleCache.has(key)) {
      return this._moduleCache.get(key);
    }
    const mod = await import(key);
    this._moduleCache.set(key, mod);
    return mod;
  }

  /**
   * Register and track a mounted plugin instance under `slotKey`
   * (disposing any prior instance occupying the same slot).
   */
  mountSlot(slotKey, instance) {
    this.disposeSlot(slotKey);
    if (instance) {
      this._activeInstances.set(slotKey, instance);
    }
    return instance;
  }

  getSlot(slotKey) {
    return this._activeInstances.get(slotKey) || null;
  }

  /** Safely dispose a single slot's mounted plugin instance. */
  disposeSlot(slotKey) {
    const prev = this._activeInstances.get(slotKey);
    if (!prev) return;
    try {
      if (typeof prev.dispose === "function") {
        prev.dispose();
      }
    } catch (err) {
      console.warn(`[RenderPluginRegistry] Error disposing slot '${slotKey}':`, err);
    }
    this._activeInstances.delete(slotKey);
  }

  /** Safely dispose all mounted plugin instances. */
  disposeAll() {
    for (const key of Array.from(this._activeInstances.keys())) {
      this.disposeSlot(key);
    }
  }
}
