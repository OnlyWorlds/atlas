"""Where Atlas's Explore button is on its first screen, from one column of a picture of the window.

Reads ImageMagick's `txt:` listing of a one-pixel column through the middle of the window
(`convert shot.png -crop 1xH+X+Y +repage -depth 8 txt:-`) on stdin. Atlas's first screen
stacks its doors in that middle: "Create a world", a button filled with the accent (cyan), then
"Explore", a dark teal button with a teal border (#0e272b inside #198e9f, read from the macOS
run file's picture). Both are tinted: green and blue well above red, where the page's ground
(#0a0a0a) and its grey text are not. Prints the row (inside the column, so in the window's own
pixels) of Explore's middle, or nothing when the screen holds no second button under the first
(no Explore offered). Used by start-built.sh (Linux).
"""
import re
import sys

ROW = re.compile(r"^0,(\d+):\s*\((\d+),(\d+),(\d+)")


def tinted(r, g, b):
    return g - r >= 20 and b - r >= 20


rows = []
for line in sys.stdin:
    m = ROW.match(line)
    if m and tinted(*(int(v) for v in m.group(2, 3, 4))):
        rows.append(int(m.group(1)))

# runs of accent rows, each (first, last)
runs = []
for y in rows:
    if runs and y - runs[-1][1] <= 2:
        runs[-1][1] = y
    else:
        runs.append([y, y])

# the buttons: runs a button tall (a link's underline or a caption is a few rows); "Create a world"
# and Explore under it, starting within 80 rows of its end: the last such pair down the column, so
# the logo's tinted rows above them (its still, where the video cannot play) are never taken for one
buttons = [r for r in runs if 20 <= r[1] - r[0] <= 60]
pairs = [(a, b) for a, b in zip(buttons, buttons[1:]) if b[0] - a[1] <= 80]
if not pairs:
    sys.exit(0)
top, bottom = pairs[-1][1]
print((top + bottom) // 2)
