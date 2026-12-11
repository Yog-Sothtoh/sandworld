from PIL import Image

base = r".world_sandbox_assets\nirn_unified\provincial_4k"
out = r"C:\Users\Administrator\AppData\Local\Temp\ws_perf"

for prov in ("skyrim", "morrowind"):
    alb = Image.open(rf"{base}\{prov}\albedo_4k.webp").convert("RGB")
    alb.resize((640, 440), Image.LANCZOS).save(rf"{out}\bio_{prov}_albedo.png")
    im = Image.open(rf"{base}\{prov}\biome_4k.png").convert("RGBA")
    r, g, b, a = im.split()
    sheet = Image.new("RGB", (640 * 4, 440))
    for idx, band in enumerate((r, g, b, a)):
        sheet.paste(band.convert("RGB").resize((640, 440), Image.LANCZOS), (640 * idx, 0))
    sheet.save(rf"{out}\bio_{prov}_channels.png")
    print(prov, "albedo", alb.size, "biome", im.size)
