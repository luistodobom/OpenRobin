# Draws a friendly placeholder "webcam" (soft backdrop + head-and-shoulders silhouette) for the
# fake camera Chromium uses in store screenshots and the demo video, so no real person is shown.
#   python3 scripts/fake-cam.py out.png "#d4e3ff" "#0b57d0"
import sys
from PIL import Image, ImageDraw, ImageFilter
out, bg, fg = sys.argv[1], sys.argv[2], sys.argv[3]
W, H = 640, 480
im = Image.new('RGB', (W, H), bg)
d = ImageDraw.Draw(im)
# soft vignette band
for i in range(H):
    a = i / H
    d.line([(0, i), (W, i)], fill=tuple(int(c * (1 - 0.12 * a)) for c in im.getpixel((0, 0))))
s = Image.new('RGBA', (W, H), (0, 0, 0, 0))
sd = ImageDraw.Draw(s)
sd.ellipse([W/2 - 78, 110, W/2 + 78, 270], fill=fg)
sd.rounded_rectangle([W/2 - 175, 300, W/2 + 175, 560], radius=150, fill=fg)
im.paste(s.filter(ImageFilter.GaussianBlur(1.2)), (0, 0), s)
im.save(out)
