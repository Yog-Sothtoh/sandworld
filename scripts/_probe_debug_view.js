(() => {
  const se = window.__worldSandboxApp && window.__worldSandboxApp.engine;
  const bd = se && se._backdropInstance;
  if (!bd || typeof bd.setDebugView !== "function") return "no setDebugView";
  const mode = Number(window.__debugViewMode ?? 4);
  return "debugView=" + bd.setDebugView(mode);
})()
