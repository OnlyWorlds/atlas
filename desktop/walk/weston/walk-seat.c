/*
 * walk-seat.so: a weston module (weston 9, Ubuntu 22.04) that gives the Linux walk's headless
 * weston what a person's desktop has and the headless backend lacks: a seat with a keyboard and a
 * pointer, and the compositor's own close of a window. Loaded with `weston --modules=<path>/walk-seat.so`; it
 * listens on the Unix socket named by OW_WESTON_WALK_SOCKET (in weston's environment), one command
 * per connection, one answer, then the connection is closed:
 *
 *   list         one line per toplevel window: pid, window id (its surface's id in that client),
 *                activated, keyboard focus, width, height, x, y (the window's top-left on the
 *                output, its shadow left out), app id, title (tab-separated)
 *   close <pid>  the compositor's close of that client's one toplevel window: xdg_toplevel.close,
 *                what a window menu, a server-side close button or a desktop's close key sends.
 *                Refused unless the client shows exactly one toplevel window.
 *   key <code> <pid> <id>
 *                a key pressed and released on the seat's keyboard (a Linux input code, KEY_ESC is
 *                1), delivered by weston to the window with the keyboard focus, as a real
 *                keyboard's key is. Refused unless that window is the one named (the walk's
 *                check, as x.py's under-pointer is under X); the answer names it.
 *   click <x> <y> <pid> <id>
 *                the seat's pointer moved to x, y on the output and its left button pressed and
 *                released there, as a mouse's are: weston delivers them to the window under the
 *                pointer. Refused, with no press, unless that window is the one named.
 *
 * The seat is weston's own (weston_seat_init, the calls weston's own test plugin makes): the
 * desktop shell activates each newly mapped window on it, so a dialog that appears has the
 * keyboard, as on a person's desktop. Nothing here calls into the app.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <sys/un.h>
#include <unistd.h>

#include <wayland-server.h>
#include <libweston/libweston.h>
#include <libweston-desktop/libweston-desktop.h>

/* exported by libweston-9, declared in headers weston does not install (backend.h and
 * libweston-internal.h): the calls weston's own test plugin makes to add a seat and press a key */
void weston_seat_init(struct weston_seat *seat, struct weston_compositor *ec, const char *seat_name);
void weston_seat_init_pointer(struct weston_seat *seat);
int weston_seat_init_keyboard(struct weston_seat *seat, struct xkb_keymap *keymap);
void notify_key(struct weston_seat *seat, const struct timespec *time, uint32_t key,
		enum wl_keyboard_key_state state, enum weston_key_state_update update_state);
void notify_motion_absolute(struct weston_seat *seat, const struct timespec *time, double x, double y);
void notify_button(struct weston_seat *seat, const struct timespec *time, int32_t button,
		   enum wl_pointer_button_state state);
void notify_pointer_frame(struct weston_seat *seat);

#define WALK_BTN_LEFT 0x110 /* linux/input-event-codes.h BTN_LEFT */

struct walk {
	struct weston_compositor *ec;
	struct weston_seat seat;
	int fd;
	struct wl_event_source *source;
};

struct found {
	struct weston_desktop_surface *ds;
	struct weston_surface *surface;
	struct weston_view *view;
};

/* the toplevel windows, each once (a surface may have more than one view) */
static int
toplevels(struct walk *w, struct found *out, int max)
{
	struct weston_layer *layer;
	struct weston_view *view;
	int n = 0;

	wl_list_for_each(layer, &w->ec->layer_list, link) {
		wl_list_for_each(view, &layer->view_list.link, layer_link.link) {
			struct weston_surface *s = view->surface;
			int seen = 0;
			if (!s || !weston_surface_is_desktop_surface(s))
				continue;
			for (int i = 0; i < n; i++)
				if (out[i].surface == s)
					seen = 1;
			if (seen || n >= max)
				continue;
			out[n].surface = s;
			out[n].view = view;
			out[n].ds = weston_surface_get_desktop_surface(s);
			n++;
		}
	}
	return n;
}

static const char *
clean(const char *s, char *buf, size_t len)
{
	size_t i = 0;
	if (!s)
		s = "";
	for (; *s && i + 1 < len; s++, i++)
		buf[i] = (*s == '\t' || *s == '\n' || *s == '\r') ? ' ' : *s;
	buf[i] = '\0';
	return buf;
}

static struct weston_surface *
focus_of(struct walk *w)
{
	struct weston_keyboard *k = weston_seat_get_keyboard(&w->seat);
	return k ? k->focus : NULL;
}

static void
answer(int c, const char *fmt, ...)
{
	char buf[1024];
	va_list ap;
	int len;
	va_start(ap, fmt);
	len = vsnprintf(buf, sizeof buf, fmt, ap);
	va_end(ap);
	if (len > 0)
		(void)!write(c, buf, (size_t)len < sizeof buf ? (size_t)len : sizeof buf - 1);
}

static void
describe(int c, struct walk *w, struct found *f)
{
	char a[256], t[512];
	struct weston_geometry g = weston_desktop_surface_get_geometry(f->ds);
	answer(c, "%d\t%u\t%d\t%d\t%d\t%d\t%d\t%d\t%s\t%s\n",
	       (int)weston_desktop_surface_get_pid(f->ds),
	       f->surface->resource ? wl_resource_get_id(f->surface->resource) : 0,
	       weston_desktop_surface_get_activated(f->ds) ? 1 : 0,
	       focus_of(w) == f->surface ? 1 : 0,
	       g.width, g.height,
	       (int)f->view->geometry.x + g.x, (int)f->view->geometry.y + g.y,
	       clean(weston_desktop_surface_get_app_id(f->ds), a, sizeof a),
	       clean(weston_desktop_surface_get_title(f->ds), t, sizeof t));
}

static void
command(struct walk *w, int c, char *line)
{
	struct found f[32];
	int n = toplevels(w, f, 32);

	if (strcmp(line, "list") == 0) {
		for (int i = 0; i < n; i++)
			describe(c, w, &f[i]);
		return;
	}
	if (strncmp(line, "close ", 6) == 0) {
		int pid = atoi(line + 6), mine = -1, count = 0;
		for (int i = 0; i < n; i++)
			if ((int)weston_desktop_surface_get_pid(f[i].ds) == pid) {
				mine = i;
				count++;
			}
		if (count != 1) {
			answer(c, "refused: pid %d shows %d toplevel windows, not one\n", pid, count);
			return;
		}
		answer(c, "closed: ");
		describe(c, w, &f[mine]);
		weston_log("walk-seat: xdg_toplevel close sent to pid %d\n", pid);
		weston_desktop_surface_close(f[mine].ds);
		return;
	}
	if (strncmp(line, "key ", 4) == 0) {
		unsigned key = 0, id = 0;
		int pid = 0, shown = -1;
		struct weston_surface *to = focus_of(w);
		struct timespec time;
		if (sscanf(line + 4, "%u %d %u", &key, &pid, &id) != 3) {
			answer(c, "refused: key <code> <pid> <window id>\n");
			return;
		}
		for (int i = 0; i < n; i++)
			if (f[i].surface == to)
				shown = i;
		if (shown < 0 || (int)weston_desktop_surface_get_pid(f[shown].ds) != pid ||
		    !to->resource || wl_resource_get_id(to->resource) != id) {
			answer(c, "refused: the keyboard focus is not window %u of pid %d: ", id, pid);
			if (shown >= 0)
				describe(c, w, &f[shown]);
			else
				answer(c, "%s\n", to ? "a surface that is not a toplevel window" : "nothing");
			return;
		}
		answer(c, "key %u to: ", key);
		describe(c, w, &f[shown]);
		weston_compositor_get_time(&time);
		notify_key(&w->seat, &time, key, WL_KEYBOARD_KEY_STATE_PRESSED, STATE_UPDATE_AUTOMATIC);
		time.tv_nsec += 30 * 1000 * 1000;
		if (time.tv_nsec >= 1000000000) {
			time.tv_sec += 1;
			time.tv_nsec -= 1000000000;
		}
		notify_key(&w->seat, &time, key, WL_KEYBOARD_KEY_STATE_RELEASED, STATE_UPDATE_AUTOMATIC);
		return;
	}
	if (strncmp(line, "click ", 6) == 0) {
		double x = 0, y = 0;
		int pid = 0, under = -1;
		unsigned id = 0;
		struct weston_pointer *p = weston_seat_get_pointer(&w->seat);
		struct timespec time;
		if (sscanf(line + 6, "%lf %lf %d %u", &x, &y, &pid, &id) != 4 || !p) {
			answer(c, "refused: click <x> <y> <pid> <window id>\n");
			return;
		}
		weston_compositor_get_time(&time);
		notify_motion_absolute(&w->seat, &time, x, y);
		notify_pointer_frame(&w->seat);
		for (int i = 0; i < n; i++)
			if (p->focus && p->focus->surface == f[i].surface)
				under = i;
		if (under < 0 || (int)weston_desktop_surface_get_pid(f[under].ds) != pid ||
		    !f[under].surface->resource || wl_resource_get_id(f[under].surface->resource) != id) {
			answer(c, "refused: the pointer at %.0f %.0f is not over window %u of pid %d: ", x, y, id, pid);
			if (under >= 0)
				describe(c, w, &f[under]);
			else
				answer(c, "%s\n", p->focus ? "a surface that is not a toplevel window" : "nothing");
			return;
		}
		answer(c, "clicked %.0f %.0f (in the window at %d %d) on: ", x, y,
		       wl_fixed_to_int(p->sx), wl_fixed_to_int(p->sy));
		describe(c, w, &f[under]);
		time.tv_nsec += 20 * 1000 * 1000;
		if (time.tv_nsec >= 1000000000) {
			time.tv_sec += 1;
			time.tv_nsec -= 1000000000;
		}
		notify_button(&w->seat, &time, WALK_BTN_LEFT, WL_POINTER_BUTTON_STATE_PRESSED);
		notify_pointer_frame(&w->seat);
		time.tv_nsec += 60 * 1000 * 1000;
		if (time.tv_nsec >= 1000000000) {
			time.tv_sec += 1;
			time.tv_nsec -= 1000000000;
		}
		notify_button(&w->seat, &time, WALK_BTN_LEFT, WL_POINTER_BUTTON_STATE_RELEASED);
		notify_pointer_frame(&w->seat);
		return;
	}
	answer(c, "unknown command: %s\n", line);
}

static int
on_connection(int fd, uint32_t mask, void *data)
{
	struct walk *w = data;
	char line[256];
	struct timeval tv = { .tv_sec = 2, .tv_usec = 0 };
	ssize_t got;
	int c = accept4(fd, NULL, NULL, SOCK_CLOEXEC);

	if (c < 0)
		return 0;
	setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
	got = read(c, line, sizeof line - 1);
	if (got > 0) {
		line[got] = '\0';
		line[strcspn(line, "\r\n")] = '\0';
		command(w, c, line);
	}
	close(c);
	return 0;
}

WL_EXPORT int
wet_module_init(struct weston_compositor *ec, int *argc, char *argv[])
{
	const char *path = getenv("OW_WESTON_WALK_SOCKET");
	struct sockaddr_un addr = { .sun_family = AF_UNIX };
	struct walk *w;

	if (!path || strlen(path) >= sizeof addr.sun_path) {
		weston_log("walk-seat: OW_WESTON_WALK_SOCKET names no usable socket path\n");
		return -1;
	}
	w = calloc(1, sizeof *w);
	if (!w)
		return -1;
	w->ec = ec;
	weston_seat_init(&w->seat, ec, "walk-seat");
	weston_seat_init_pointer(&w->seat);
	if (weston_seat_init_keyboard(&w->seat, NULL) < 0) {
		weston_log("walk-seat: no keyboard\n");
		return -1;
	}
	strcpy(addr.sun_path, path);
	unlink(path);
	w->fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
	if (w->fd < 0 || bind(w->fd, (struct sockaddr *)&addr, sizeof addr) < 0 || listen(w->fd, 4) < 0) {
		weston_log("walk-seat: the socket %s: %s\n", path, strerror(errno));
		return -1;
	}
	w->source = wl_event_loop_add_fd(wl_display_get_event_loop(ec->wl_display), w->fd,
					 WL_EVENT_READABLE, on_connection, w);
	weston_log("walk-seat: a seat with a keyboard, listening on %s\n", path);
	return 0;
}
