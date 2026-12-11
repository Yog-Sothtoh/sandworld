from PIL import Image, ImageChops

a = Image.open(r"C:\Users\Administrator\AppData\Local\Temp\ws_perf\ab_biome_on\perf_closeup.png").convert("RGB")
b = Image.open(r"C:\Users\Administrator\AppData\Local\Temp\ws_perf\ab_biome_off\perf_closeup.png").convert("RGB")
diff = ImageChops.difference(a, b).convert("L")
w, h = diff.size
cell = 40
best = []
for y in range(0, h, cell):
    for x in range(0, w, cell):
        box = (x, y, min(x + cell, w), min(y + cell, h))
        region = diff.crop(box)
        hist = region.histogram()
        total = sum(hist)
        score = sum(i * c for i, c in enumerate(hist)) / total
        best.append((score, x, y))
best.sort(reverse=True)
print("top diff cells (score, x, y):")
for score, x, y in best[:10]:
    print(f"  {score:6.2f}  ({x},{y})")
