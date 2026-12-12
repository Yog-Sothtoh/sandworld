/**
 * core/texture_atlas_array.js
 *
 * WebGL2 DataArrayTexture packer that consolidates multiple regional/layer 2D maps
 * (biome splats, road SDFs, historical strata, shadow candidate branches) into a single
 * `sampler2DArray` binding, breaking the 16-sampler fragment shader ceiling.
 */

import * as THREE from "three";

export class TextureAtlasArray {
  /**
   * @param {Object} options
   * @param {number} options.width  Per-layer pixel width (e.g. 512 or 1024)
   * @param {number} options.height Per-layer pixel height
   * @param {number} options.depth  Maximum number of layers in the array
   * @param {boolean} [options.srgb=false]
   * @param {boolean} [options.generateMipmaps=true]
   */
  constructor(options = {}) {
    this.width = Math.max(4, options.width || 512);
    this.height = Math.max(4, options.height || 512);
    this.depth = Math.max(1, options.depth || 16);
    this.srgb = Boolean(options.srgb);
    this.generateMipmaps = options.generateMipmaps !== false;

    this._layerStride = this.width * this.height * 4;
    this._data = new Uint8Array(this._layerStride * this.depth);
    this._keyToSlot = new Map();
    this._slotToKey = new Array(this.depth).fill(null);
    this._slotLastUsed = new Float64Array(this.depth);
    this._tick = 0;

    this.texture = new THREE.DataArrayTexture(this._data, this.width, this.height, this.depth);
    this.texture.format = THREE.RGBAFormat;
    this.texture.type = THREE.UnsignedByteType;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.minFilter = this.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = this.generateMipmaps;
    if (this.srgb && 'SRGBColorSpace' in THREE) {
      this.texture.colorSpace = THREE.SRGBColorSpace;
    }
    this.texture.needsUpdate = true;

    this._scratchCanvas = null;
    this._scratchCtx = null;
  }

  getSlot(key) {
    const slot = this._keyToSlot.get(key);
    if (slot !== undefined) {
      this._slotLastUsed[slot] = ++this._tick;
      return slot;
    }
    return -1;
  }

  _allocateSlot(key) {
    if (this._keyToSlot.has(key)) {
      const existing = this._keyToSlot.get(key);
      this._slotLastUsed[existing] = ++this._tick;
      return existing;
    }

    // First look for an empty slot
    for (let i = 0; i < this.depth; i++) {
      if (this._slotToKey[i] === null) {
        this._slotToKey[i] = key;
        this._keyToSlot.set(key, i);
        this._slotLastUsed[i] = ++this._tick;
        return i;
      }
    }

    // Evict least-recently-used slot
    let lruSlot = 0;
    let lruTick = this._slotLastUsed[0];
    for (let i = 1; i < this.depth; i++) {
      if (this._slotLastUsed[i] < lruTick) {
        lruTick = this._slotLastUsed[i];
        lruSlot = i;
      }
    }
    const oldKey = this._slotToKey[lruSlot];
    if (oldKey !== null) {
      this._keyToSlot.delete(oldKey);
    }
    this._slotToKey[lruSlot] = key;
    this._keyToSlot.set(key, lruSlot);
    this._slotLastUsed[lruSlot] = ++this._tick;
    return lruSlot;
  }

  /**
   * Upload a THREE.Texture, ImageBitmap, HTMLImageElement, HTMLCanvasElement, or Uint8Array
   * RGBA buffer into a layer slot identified by `key`.
   * Honors `flipY` so textures loaded via TextureLoader (flipY=true) match DataArrayTexture UV
   * orientation identically to sampler2D, while createImageBitmap(flipY) textures (flipY=false)
   * are uploaded without double-flipping.
   */
  uploadLayer(key, source, options = {}) {
    const slot = this._allocateSlot(key);
    const offset = slot * this._layerStride;

    let rawSource = source;
    let flipY = Boolean(options.flipY);
    if (source && source.isTexture) {
      flipY = options.flipY !== undefined ? Boolean(options.flipY) : Boolean(source.flipY);
      rawSource = source.image;
    }
    if (!rawSource) {
      return slot;
    }

    if (rawSource instanceof Uint8Array && rawSource.length === this._layerStride) {
      this._data.set(rawSource, offset);
      this.texture.needsUpdate = true;
      return slot;
    }

    if (rawSource.data instanceof Uint8Array && rawSource.width && rawSource.height) {
      if (rawSource.width === this.width && rawSource.height === this.height && rawSource.data.length === this._layerStride && !flipY) {
        this._data.set(rawSource.data, offset);
        this.texture.needsUpdate = true;
        return slot;
      }
    }

    if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') {
      return slot;
    }

    if (!this._scratchCanvas) {
      if (typeof OffscreenCanvas !== 'undefined') {
        this._scratchCanvas = new OffscreenCanvas(this.width, this.height);
      } else {
        this._scratchCanvas = document.createElement('canvas');
        this._scratchCanvas.width = this.width;
        this._scratchCanvas.height = this.height;
      }
      this._scratchCtx = this._scratchCanvas.getContext('2d', { willReadFrequently: true });
    }

    const ctx = this._scratchCtx;
    ctx.save();
    ctx.clearRect(0, 0, this.width, this.height);
    if (flipY) {
      ctx.translate(0, this.height);
      ctx.scale(1, -1);
    }
    ctx.drawImage(rawSource, 0, 0, this.width, this.height);
    ctx.restore();
    const imgData = ctx.getImageData(0, 0, this.width, this.height);
    this._data.set(imgData.data, offset);
    this.texture.needsUpdate = true;
    return slot;
  }

  getStats() {
    return {
      width: this.width,
      height: this.height,
      depth: this.depth,
      usedSlots: this._keyToSlot.size,
      approxMB: Number((this._data.byteLength / (1024 * 1024)).toFixed(2)),
    };
  }

  dispose() {
    this.texture.dispose();
    this._keyToSlot.clear();
    this._slotToKey.fill(null);
    this._scratchCanvas = null;
    this._scratchCtx = null;
  }
}
