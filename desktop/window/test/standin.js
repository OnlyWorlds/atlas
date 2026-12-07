/*
 * The stand-in for the shell (§6: "the app's page against a stand-in for the shell's commands"),
 * installed before the page's own script. It answers the panel's commands from what the check sets,
 * records every call, and sends `panel:state` and `panel:event` as the shell does.
 */
(() => {
  const callbacks = new Map();
  let next = 1;
  const listeners = {};
  const standin = {
    calls: [],
    state: null,
    /** cmd -> (args) => answer; a thrown object is the command's error */
    answer: {},
    /** cmd -> a fixed answer; `{ __error: {...} }` is the command's error */
    fixed: {},
    /** cmd -> ms to wait before answering */
    delay: {},
    /** the run's record as the service keeps it, oldest first */
    lines: [],
    emit(event, payload) {
      for (const id of listeners[event] || []) {
        const cb = callbacks.get(id);
        if (cb) cb({ event, payload, id: 0 });
      }
    },
    setState(s) {
      standin.state = s;
      standin.emit('panel:state', s);
    },
    /** a line the service makes: kept in its record, and sent as an event */
    line(l) {
      const i = standin.lines.findIndex((x) => x.n === l.n);
      if (i >= 0) standin.lines[i] = l;
      else standin.lines.push(l);
      standin.event({ kind: 'record', line: l });
    },
    event(ev) {
      const s = standin.state;
      s.rev += 1;
      standin.emit('panel:event', { started: s.door.started, rev: s.rev, event: ev });
    },
  };
  window.__standin = standin;
  window.__TAURI_INTERNALS__ = {
    transformCallback(cb) {
      const id = next++;
      callbacks.set(id, cb);
      return id;
    },
    async invoke(cmd, args) {
      standin.calls.push({ cmd, args: JSON.parse(JSON.stringify(args || {})), at: performance.now() });
      if (cmd === 'plugin:event|listen') {
        (listeners[args.event] = listeners[args.event] || []).push(args.handler);
        return args.handler;
      }
      const wait = standin.delay[cmd];
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (cmd === 'panel_state' && !standin.answer[cmd]) {
        if (!standin.state) throw { code: 'no_state' };
        return JSON.parse(JSON.stringify(standin.state));
      }
      const f = standin.answer[cmd];
      if (f) return f(args || {});
      if (cmd in standin.fixed) {
        const v = standin.fixed[cmd];
        if (v && v.__error) throw v.__error;
        return JSON.parse(JSON.stringify(v));
      }
      const started = standin.state && standin.state.door ? standin.state.door.started : null;
      if (cmd === 'panel_record') {
        const a = args || {};
        const mine = standin.lines.filter((l) => l.world === null || l.world === a.world).filter((l) => a.before == null || l.n < a.before);
        const newest = mine.slice().reverse();
        const lim = a.limit || 100;
        return { started, lines: JSON.parse(JSON.stringify(newest.slice(0, lim))), more: newest.length > lim };
      }
      if (cmd === 'panel_problems') {
        const a = args || {};
        return { started, problems: JSON.parse(JSON.stringify(standin.lines.filter((l) => l.kind === 'problem' && !l.cleared_at && (l.world === null || l.world === a.world)))) };
      }
      return { started: standin.state && standin.state.door ? standin.state.door.started : null };
    },
  };
})();
