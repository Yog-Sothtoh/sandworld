from PIL import Image

BASE = r".world_sandbox_assets\nirn_unified\provincial_4k"


def stat(vals):
    n = len(vals)
    mean = sum(vals) / n
    var = sum((v - mean) ** 2 for v in vals) / n
    return mean, var ** 0.5


def corr(xs, ys):
    mx, sx = stat(xs)
    my, sy = stat(ys)
    if sx < 1e-6 or sy < 1e-6:
        return 0.0
    cov = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / len(xs)
    return cov / (sx * sy)


for prov in ("skyrim", "cyrodiil", "morrowind"):
    alb = Image.open(rf"{BASE}\{prov}\albedo_4k.webp").convert("RGB").resize((512, 352), Image.LANCZOS)
    bio = Image.open(rf"{BASE}\{prov}\biome_4k.png").convert("RGBA").resize((512, 352), Image.LANCZOS)
    a_r, a_g, a_b = alb.split()
    b_r, b_g, b_b, b_a = bio.split()

    ar = list(a_r.getdata())
    ag = list(a_g.getdata())
    ab = list(a_b.getdata())
    br = list(b_r.getdata())
    bg = list(b_g.getdata())
    bb = list(b_b.getdata())
    ba = list(b_a.getdata())

    greenness = [g - (r + b) * 0.5 for r, g, b in zip(ar, ag, ab)]
    brightness = [(r + g + b) / 3.0 for r, g, b in zip(ar, ag, ab)]
    blueness = [b - (r + g) * 0.5 for r, g, b in zip(ar, ag, ab)]

    print(f"\n=== {prov}")
    print(f"  mean per channel: R={stat(br)[0]:.1f} G={stat(bg)[0]:.1f} B={stat(bb)[0]:.1f} A={stat(ba)[0]:.1f}")
    for name, vals in (("R", br), ("G", bg), ("B", bb), ("A", ba)):
        print(
            f"  corr({name}, albedo greenness)={corr(vals, greenness):+.2f}"
            f"  brightness={corr(vals, brightness):+.2f}"
            f"  blueness={corr(vals, blueness):+.2f}"
        )
