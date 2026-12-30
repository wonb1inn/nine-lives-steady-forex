"""Draw the Nine Lives Steady Forex avatar: a simple cat face, locally generated."""
from PIL import Image, ImageDraw

S = 512
img = Image.new("RGB", (S, S), (247, 240, 224))
d = ImageDraw.Draw(img)

# soft backdrop circle
d.ellipse([36, 36, S - 36, S - 36], fill=(233, 220, 196))
# ears
d.polygon([(120, 210), (150, 70), (245, 150)], fill=(250, 248, 243), outline=(90, 70, 55), width=7)
d.polygon([(392, 210), (362, 70), (267, 150)], fill=(250, 248, 243), outline=(90, 70, 55), width=7)
d.polygon([(145, 185), (162, 105), (218, 152)], fill=(244, 184, 178))
d.polygon([(367, 185), (350, 105), (294, 152)], fill=(244, 184, 178))
# head
d.ellipse([96, 130, 416, 440], fill=(250, 248, 243), outline=(90, 70, 55), width=7)
# forehead patch
d.pieslice([196, 118, 316, 238], start=180, end=360, fill=(238, 183, 120))
# eyes (calm, steady)
for cx in (186, 326):
    d.ellipse([cx - 26, 248, cx + 26, 300], fill=(52, 44, 38))
    d.ellipse([cx - 8, 256, cx + 8, 274], fill=(255, 255, 255))
# nose and mouth
d.polygon([(240, 326), (272, 326), (256, 344)], fill=(232, 130, 140))
d.arc([216, 330, 256, 368], start=20, end=160, fill=(90, 70, 55), width=6)
d.arc([256, 330, 296, 368], start=20, end=160, fill=(90, 70, 55), width=6)
# whiskers
for y, dy in ((322, -14), (344, 0), (366, 14)):
    d.line([(120, y), (196, y + dy)], fill=(150, 130, 110), width=5)
    d.line([(392, y), (316, y + dy)], fill=(150, 130, 110), width=5)
# a quiet, gently rising line under the chin: steady, not spiky
pts = [(150, 462), (205, 452), (260, 456), (315, 442), (362, 446)]
d.line(pts, fill=(84, 140, 110), width=8, joint="curve")
for x, y in pts:
    d.ellipse([x - 7, y - 7, x + 7, y + 7], fill=(84, 140, 110))

img.save("avatar.png")
print("avatar.png written", img.size)
