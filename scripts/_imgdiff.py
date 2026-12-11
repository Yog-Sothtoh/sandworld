from PIL import Image, ImageChops
import sys

a_path, b_path = sys.argv[1], sys.argv[2]
a = Image.open(a_path).convert("RGB")
b = Image.open(b_path).convert("RGB")
if a.size != b.size:
    print("size mismatch", a.size, b.size)
    sys.exit(0)
diff = ImageChops.difference(a, b)
hist = diff.convert("L").histogram()
total = sum(hist)
mean = sum(i * c for i, c in enumerate(hist)) / total
over12 = sum(c for i, c in enumerate(hist) if i > 12) / total * 100.0
print(f"mean={mean:.2f} over12={over12:.2f}%")
