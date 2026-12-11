"""Run the closeup view once per A/B variant and diff each against the shared baseline.

Every run uses the identical probe procedure (single closeup view, same warmup/settle),
because mixing view sequences introduces ~3.9 mean pixel noise that swamps the signal.
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(r"C:\download\sandworld-clean-v3")
PY = r"C:\Users\Administrator\AppData\Local\Programs\Python\Python313\python.exe"
TMP = Path(r"C:\Users\Administrator\AppData\Local\Temp\ws_perf")
SHOTS = TMP / "slot_shots"


def run(tag: str, pre_js: str | None) -> Path:
    out_dir = SHOTS / tag
    cmd = [
        PY, str(ROOT / "scripts" / "perf_probe.py"),
        "--views", "closeup", "--samples", "1", "--settle", "8", "--warmup", "200",
        "--drive", "off", "--shots", str(out_dir),
        "--out", str(TMP / f"slot_{tag}.json"),
    ]
    if pre_js:
        cmd += ["--pre-js", f"@{ROOT / 'scripts' / pre_js}"]
    subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=900)
    shot = out_dir / "perf_closeup.png"
    if not shot.exists():
        raise SystemExit(f"missing shot for {tag}")
    return shot


def diff(a: Path, b: Path) -> str:
    res = subprocess.run(
        [PY, str(ROOT / "scripts" / "_imgdiff.py"), str(a), str(b)],
        capture_output=True, text=True,
    )
    return res.stdout.strip()


def main() -> int:
    SHOTS.mkdir(parents=True, exist_ok=True)
    base = run("base", None)
    print("baseline:", base)
    for tag, pre in (("no_slot0", "ab_slot0.js"), ("no_slot1", "ab_slot1.js"), ("no_slot2", "ab_slot2.js")):
        shot = run(tag, pre)
        print(f"{tag:10s} vs base -> {diff(shot, base)}")
    # Second identical baseline run = noise floor for this procedure.
    base2 = run("base2", None)
    print(f"noise floor (base2 vs base) -> {diff(base2, base)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
