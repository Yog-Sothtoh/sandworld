from PIL import Image

path = r".world_sandbox_assets\nirn_unified\planet\nirn_biome_mask_4k.webp"
out = r"C:\Users\Administrator\AppData\Local\Temp\ws_perf"
im = Image.open(path).convert("RGBA")
r, g, b, a = im.split()
sheet = Image.new("RGB", (640 * 4, 320))
for idx, band in enumerate((r, g, b, a)):
    sheet.paste(band.convert("RGB").resize((640, 320), Image.LANCZOS), (640 * idx, 0))
sheet.save(rf"{out}\bio_global_channels.png")
print("global", im.size)
