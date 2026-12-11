"""Print the per-slot albedo/biome sources captured by the region audit probe."""
from __future__ import annotations

import json
import sys

path = sys.argv[1] if len(sys.argv) > 1 else r"C:\Users\Administrator\AppData\Local\Temp\ws_perf\regions_now.json"
data = json.load(open(path, encoding="utf-8"))
for view, payload in data.get("views", {}).items():
    dump = payload.get("dump")
    if isinstance(dump, str):
        dump = json.loads(dump)
    if not dump:
        continue
    print(f"\n== {view}")
    print(" slots:", (dump.get("stats") or {}).get("activeSlots"))
    u = dump.get("uniforms") or {}
    for key in ("albedo0", "albedo1", "albedo2", "biomeFocus", "roadFocus"):
        print(f"  {key}: {u.get(key)}")
