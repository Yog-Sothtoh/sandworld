(() => {
  const s = window.__stall || {};
  const r = (v) => Math.round((v || 0) * 10) / 10;
  const imgs = (s.imgs || []).slice().sort((a, b) => b.ms - a.ms).slice(0, 8);
  const lt = (s.longTasks || []).slice().sort((a, b) => b - a).slice(0, 8);
  return {
    cib: { n: s.cib?.n || 0, totalMs: r(s.cib?.totalMs), maxMs: r(s.cib?.maxMs) },
    gid: { n: s.gid?.n || 0, totalMs: r(s.gid?.totalMs), maxMs: r(s.gid?.maxMs) },
    slowOps: imgs,
    longTasks: lt,
  };
})()
