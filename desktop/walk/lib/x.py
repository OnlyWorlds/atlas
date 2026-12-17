"""The X server's side of the Linux walk (python3-xlib): what a window manager or a person's hand
would do, for one window the walk names by id. The virtual display runs no window manager.

  x.py close <window>          WM_DELETE_WINDOW to the window, as a title bar's close sends it
  x.py under-pointer <window>  exit 0 when the top-level window under the pointer is that window
  x.py geometry <window>       x y width height of the window on the screen
"""
import sys
from Xlib import X, display, protocol

d = display.Display()
cmd, wid = sys.argv[1], int(sys.argv[2])
w = d.create_resource_object("window", wid)
if cmd == "close":
    protocols = d.intern_atom("WM_PROTOCOLS")
    delete = d.intern_atom("WM_DELETE_WINDOW")
    w.send_event(protocol.event.ClientMessage(window=w, client_type=protocols, data=(32, [delete, X.CurrentTime, 0, 0, 0])), event_mask=0)
    # a round trip, not flush(): a busy X server drops what it has not read from a client that is gone
    d.sync()
    print(f"WM_DELETE_WINDOW sent to window {wid}")
elif cmd == "under-pointer":
    p = d.screen().root.query_pointer()
    sys.exit(0 if p.child and p.child.id == wid else 1)
elif cmd == "geometry":
    g = w.get_geometry()
    t = w.translate_coords(d.screen().root, 0, 0)
    print(-t.x, -t.y, g.width, g.height)
else:
    sys.exit(f"unknown command {cmd}")
