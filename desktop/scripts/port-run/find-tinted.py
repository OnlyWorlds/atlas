"""Where a tinted control is in a crop of a picture of Atlas's window.

Reads ImageMagick's `txt:` listing of a crop (`convert shot.png -crop WxH+X+Y +repage -depth 8
txt:-`) on stdin. Atlas's controls are tinted with its accent (cyan): green and blue well above
red, where its grounds and grey text are not (find-explore.py says the same of its two doors).

  box           prints "x y" of the middle of every tinted pixel's bounding box in the crop, or
                nothing when the crop holds none (a link's text, an icon's frame, a button)
  first-button  for a one-pixel column: prints the row of the middle of the first run of tinted
                rows a button tall (20 to 60 rows), or nothing

Rows and columns are the crop's own; the caller adds the crop's place. Used by start-built.sh
(Linux) to press the tour's link, its Start and its create icon as a person would.
"""
import re
import sys

PIXEL = re.compile(r"^(\d+),(\d+):\s*\((\d+),(\d+),(\d+)")


def tinted(r, g, b):
    return g - r >= 20 and b - r >= 20


mode = sys.argv[1] if len(sys.argv) > 1 else "box"
points = []
for line in sys.stdin:
    m = PIXEL.match(line)
    if m and tinted(*(int(v) for v in m.group(3, 4, 5))):
        points.append((int(m.group(1)), int(m.group(2))))

if mode == "box":
    if points:
        xs = [p[0] for p in points]
        ys = [p[1] for p in points]
        print((min(xs) + max(xs)) // 2, (min(ys) + max(ys)) // 2)
elif mode == "first-button":
    runs = []
    for y in sorted({p[1] for p in points}):
        if runs and y - runs[-1][1] <= 2:
            runs[-1][1] = y
        else:
            runs.append([y, y])
    for top, bottom in runs:
        if 20 <= bottom - top <= 60:
            print((top + bottom) // 2)
            break
else:
    sys.exit(f"unknown mode {mode}")
