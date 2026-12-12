import json, struct, glob, os
def glb_bbox(path):
    with open(path,"rb") as f: data=f.read()
    magic, ver, length = struct.unpack_from("<III", data, 0)
    off=12; js=None
    while off < length:
        clen, ctype = struct.unpack_from("<II", data, off)
        chunk = data[off+8:off+8+clen]
        if ctype==0x4E4F534A: js=json.loads(chunk.decode("utf-8"))
        off += 8+clen+((4-clen%4)%4 if clen%4 else 0)
    mn=[1e30]*3; mx=[-1e30]*3; tris=0; meshes=0
    for m in js.get("meshes",[]):
        for p in m.get("primitives",[]):
            meshes+=1
            acc = js["accessors"][p["attributes"]["POSITION"]]
            if "min" in acc and "max" in acc:
                for i in range(3):
                    mn[i]=min(mn[i],acc["min"][i]); mx[i]=max(mx[i],acc["max"][i])
            if "indices" in p: tris += js["accessors"][p["indices"]]["count"]//3
            else: tris += acc["count"]//3
    dims=[round(mx[i]-mn[i],3) for i in range(3)] if mn[0]<1e29 else None
    return dims, tris, meshes, len(js.get("nodes",[]))
base=".world_sandbox_assets/nirn_unified"
for pat in ["models_l1/*.glb","models_l3/*.glb","models_l4/*.glb","models_l5/*.glb"]:
    for p in sorted(glob.glob(os.path.join(base,pat))):
        d,t,mm,nd = glb_bbox(p)
        print(f"{os.path.basename(p):34s} dims={d} tris={t:6d} prims={mm:3d} nodes={nd} size={os.path.getsize(p)/1024:.0f}KB")

