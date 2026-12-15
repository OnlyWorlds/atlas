"""A GTK 3 window with a close gate like the shell's: the window's close asks in a modal dialog;
the dialog closed with Escape (no button) keeps the window; a close while `held` is false exits 0.
Writes what happened, one line each, to the file named in argv[1]."""
import sys
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk, GLib

log = open(sys.argv[1], "a", buffering=1)
state = {"asks": 0}


def say(s):
    log.write(s + "\n")


def on_delete(win, _ev):
    state["asks"] += 1
    if state["asks"] > 1:
        say("close: nothing held, exit")
        Gtk.main_quit()
        return False
    say("close: asking")
    d = Gtk.MessageDialog(transient_for=win, modal=True, message_type=Gtk.MessageType.QUESTION,
                          buttons=Gtk.ButtonsType.YES_NO, text="Close with unsaved work?")
    d.set_title("OnlyWorlds")
    r = d.run()
    d.destroy()
    say(f"dialog answered {Gtk.ResponseType(r).value_nick if r < 0 else r}")
    if r == Gtk.ResponseType.YES:
        Gtk.main_quit()
        return False
    say("kept")
    return True


w = Gtk.Window(title="probe-main")
w.set_default_size(600, 400)
w.connect("delete-event", on_delete)
w.show_all()
say("shown")
Gtk.main()
say("exit")
