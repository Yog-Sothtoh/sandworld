(() => {
  const stats = { imgs: [], longTasks: [], cib: { n: 0, totalMs: 0, maxMs: 0 }, gid: { n: 0, totalMs: 0, maxMs: 0 } };
  window.__stall = stats;

  const t = () => performance.now();

  if (typeof window.createImageBitmap === "function") {
    const orig = window.createImageBitmap;
    window.createImageBitmap = function (...args) {
      const t0 = t();
      const p = orig.apply(this, args);
      const rec = { kind: "createImageBitmap", ms: 0 };
      stats.cib.n += 1;
      return p.then((v) => {
        rec.ms = t() - t0;
        stats.cib.totalMs += rec.ms;
        if (rec.ms > stats.cib.maxMs) stats.cib.maxMs = rec.ms;
        if (rec.ms > 60) stats.imgs.push(rec);
        return v;
      });
    };
  }

  const canvasProto = window.HTMLCanvasElement && window.HTMLCanvasElement.prototype;
  if (canvasProto && typeof canvasProto.getImageData === "function") {
    const orig = canvasProto.getImageData;
    canvasProto.getImageData = function (...args) {
      const t0 = t();
      const out = orig.apply(this, args);
      const ms = t() - t0;
      stats.gid.n += 1;
      stats.gid.totalMs += ms;
      if (ms > stats.gid.maxMs) stats.gid.maxMs = ms;
      if (ms > 60) stats.imgs.push({ kind: "getImageData", ms: Math.round(ms), w: this.width, h: this.height });
      return out;
    };
  }

  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.duration > 60) stats.longTasks.push(Math.round(e.duration));
      }
    });
    po.observe({ entryTypes: ["longtask"] });
  } catch (err) {
    stats.err = String(err);
  }
})();
