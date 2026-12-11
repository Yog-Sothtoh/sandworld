"""List tables/columns and locate the backdrop spec that carries detail_regions."""
from __future__ import annotations

import json
import sqlite3

con = sqlite3.connect(r"world_sandbox.db")
tables = [r[0] for r in con.execute("select name from sqlite_master where type='table'").fetchall()]
print("tables:", tables)

for tbl in tables:
    cols = [c[1] for c in con.execute(f"pragma table_info({tbl})").fetchall()]
    print(f"\n[{tbl}] {cols}")
    for cand in ("spec_json", "payload_json", "data_json", "json", "value", "body"):
        if cand not in cols:
            continue
        hits = con.execute(
            f"select count(*) from {tbl} where {cand} like '%detail_regions%'"
        ).fetchone()[0]
        if hits:
            print(f"   {cand}: {hits} rows contain detail_regions")
