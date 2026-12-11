"""Debug: fill the whole lake plate with magenta to reveal its screen footprint."""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

P = Path(
    r"C:\download\sandworld-clean-v3\.world_sandbox_assets\nirn_unified"
    r"\lake_rumare_integrated\rumare_integrated_albedo.webp"
)
img = Image.open(P).convert("RGB")
arr = np.array(img, dtype=np.uint8, copy=True)
arr[...] = (255, 0, 230)
Image.fromarray(arr).save(P, quality=95)
print("filled magenta:", P)
