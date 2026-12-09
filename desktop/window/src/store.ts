/*
 * What the page knows (§2k "It takes the service's news in order", §7.6): the last state the shell
 * gave, every event folded into it, the record's lines kept by run and number, the rows that went
 * while the window was open, and the names a Stop cut off. Nothing is kept on disk.
 */

import type { A, Door, Line, PanelEvent, PanelState, Q, W } from './types';

export interface Gone {
  a: A;
  at: string;
  by: string | null;
  epoch: number;
}

export class Store {
  state: PanelState | null = null;
  /** The service run the memory below belongs to (`started`). */
  run: string | null = null;
  lines = new Map<number, Line>();
  /** Problems that stand, as `panel_problems` answered and the record's lines since. */
  standing = new Map<number, Line>();
  /** Rows that went while this window was open (§7.6), by attachment id. */
  gone = new Map<string, Gone>();
  /** Each Stop, and each start of the service, begins a new epoch: a Stop cuts off the rows gone in it. */
  epoch = 0;
  /** The record of the open world: the world it was read for, the oldest line read, whether older ones remain. */
  recordWorld: string | null = null;
  oldest: number | null = null;
  more = false;
  /** The last subscription's mark the shell gave (`sub`), and the run it was given in. */
  private sub: number | null = null;
  /**
   * A subscription made again in the same run left a gap (gate 2, B2-M1): what came while it was down
   * reached the page as no event. The gap's floor is the newest line the page held then (and any read
   * it held unanswered, older): the record is read down to it. `gapSeq` grows with each new gap.
   */
  gapFloor: number | null = null;
  gapSeq = 0;
  /**
   * Where each world's record was read down to when it stopped being the open one (the door gone, or
   * another world opened), in this run: a world come back is read down to the floor and goes on from
   * here (gate 3, G3-S1).
   */
  private left = new Map<string, { oldest: number | null; more: boolean }>();
  /** Events that came before the first state: folded after it, those with a rev above it, in order (B-S1). */
  private early: PanelEvent[] = [];
  /** Whatever changes the drawing calls this. */
  onChange: () => void = () => {};
  /** A new run, a new open world, or a record to read (`fresh`); a subscription made again (`gap`). */
  onReread: (kind: 'fresh' | 'gap') => void = () => {};

  get door(): Door | null {
    return this.state?.door ?? null;
  }

  /** A new `panel:state`. Dropped when older than what the page already folded in. */
  takeState(s: PanelState): boolean {
    if (this.state && s.rev < this.state.rev) return false;
    const run = s.door?.started ?? null;
    const before = this.state;
    const newRun = run !== null && run !== this.run;
    if (newRun) this.newRun(run);
    // a run's door that went (null) keeps the run's memory until another run is seen (§7.6)
    this.state = clone(s);
    if (!before && this.early.length) {
      const st = this.state;
      for (const e of this.early.sort((a, b) => a.rev - b.rev)) {
        if (st.door && e.started === st.door.started && e.rev > st.rev) {
          st.rev = e.rev;
          this.fold(st.door, e.event);
        }
      }
      this.early = [];
    }
    if (this.state.door && before?.door?.state !== 'stopped' && this.state.door.state === 'on') {
      // nothing to do: the epoch moves on each Start event
    }
    const was = before?.open?.world?.id ?? null;
    const now = this.openWorldId();
    if (now !== this.recordWorld) {
      // another world (or none): where to read on from, and whether older lines remain, are its own (B-M1)
      if (this.recordWorld !== null) this.left.set(this.recordWorld, { oldest: this.oldest, more: this.more });
      this.recordWorld = null;
      this.oldest = null;
      this.more = false;
      this.gapFloor = null;
    }
    const subBefore = this.sub;
    this.sub = s.sub ?? null;
    const fresh = run !== null && (run !== (before?.door?.started ?? null) || was !== now || this.recordWorld !== now);
    if (fresh) {
      // in the same run, a world whose lines the page holds (the door gone and back, a world opened
      // again): read down to the same floor as a gap, so no hole is left below the newest 200 and a
      // read held not yet is completed (gate 3, G3-S1)
      const floor = !newRun && now !== null ? this.floorOf(now) : null;
      if (floor !== null) {
        this.gapFloor = this.gapFloor === null ? floor : Math.min(this.gapFloor, floor);
        this.gapSeq++;
        this.onReread('gap');
      } else this.onReread('fresh');
    } else if (run !== null && now !== null && before && this.sub !== null && this.sub !== subBefore) {
      // the same run and world, a new subscription: the gap's floor is taken now, before any event of
      // the new subscription is folded in (gate 2, B2-M1)
      const floor = this.floorOf(now);
      if (floor !== null) {
        this.gapFloor = this.gapFloor === null ? floor : Math.min(this.gapFloor, floor);
        this.gapSeq++;
        this.onReread('gap');
      } else this.onReread('fresh');
    }
    this.onChange();
    return true;
  }

  private newRun(run: string) {
    this.run = run;
    this.lines.clear();
    this.standing.clear();
    this.gone.clear();
    this.epoch++;
    this.recordWorld = null;
    this.oldest = null;
    this.more = false;
    this.gapFloor = null;
    this.left.clear();
  }

  /** A `panel:event`: dropped when of another run, or when its `rev` is not above the state's (§2k). */
  takeEvent(e: PanelEvent): boolean {
    const s = this.state;
    if (!s) {
      // the page listens first, then asks for the state (§2k): what comes before it is kept for it
      if (this.early.length < 10_000) this.early.push(e);
      return false;
    }
    if (!s.door) return false;
    if (e.started !== s.door.started) return false;
    if (e.rev <= s.rev) return false;
    s.rev = e.rev;
    this.fold(s.door, e.event);
    this.onChange();
    return true;
  }

  private fold(d: Door, ev: Record<string, unknown>) {
    switch (ev.kind) {
      case 'record': {
        const line = ev.line as Line;
        this.addLine(line);
        if (line.n > d.last) d.last = line.n;
        break;
      }
      case 'attachment': {
        if (typeof ev.gone === 'string') {
          const i = d.attachments.findIndex((a) => a.id === ev.gone);
          if (i >= 0) {
            const a = d.attachments[i];
            d.attachments.splice(i, 1);
            const line = this.disconnectLine(a.id);
            this.gone.set(a.id, { a, at: line?.at ?? new Date().toISOString(), by: line?.by ?? null, epoch: this.epoch });
          }
        } else {
          const a = ev.attachment as A;
          const i = d.attachments.findIndex((x) => x.id === a.id);
          if (i >= 0) d.attachments[i] = a;
          else d.attachments.push(a);
        }
        break;
      }
      case 'world': {
        if (typeof ev.gone === 'string') {
          d.worlds = d.worlds.filter((w) => w.id !== ev.gone);
          // on `world` `gone`, a client drops that world's lines (the service's §8.5)
          for (const [n, l] of this.lines) if (l.world === ev.gone) this.lines.delete(n);
          for (const [n, l] of this.standing) if (l.world === ev.gone) this.standing.delete(n);
        } else {
          const w = ev.world as W;
          const i = d.worlds.findIndex((x) => x.id === w.id);
          if (i >= 0) d.worlds[i] = w;
          else d.worlds.push(w);
          const o = this.state?.open;
          if (o?.world && o.world.id === w.id) o.world = w;
        }
        break;
      }
      case 'service': {
        const st = ev.state as Door['state'];
        if (st === 'on' && d.state !== 'on') this.epoch++;
        d.state = st;
        if (this.state) {
          if (st === 'on') this.state.service.look = 'on';
          if (st === 'stopped') this.state.service.look = 'stopped';
        }
        break;
      }
      case 'question': {
        if (typeof ev.closed === 'string') d.questions = d.questions.filter((q) => q.id !== ev.closed);
        else {
          const q = ev.question as Q;
          const i = d.questions.findIndex((x) => x.id === q.id);
          if (i >= 0) d.questions[i] = q;
          else d.questions.push(q);
        }
        break;
      }
      case 'allow':
        d.always = (ev.always as Door['always']) ?? [];
        break;
    }
  }

  private disconnectLine(att: string): Line | undefined {
    let best: Line | undefined;
    for (const l of this.lines.values()) {
      if (l.kind === 'connection' && l.attachment === att && l.what === 'disconnected' && (!best || l.n > best.n)) best = l;
    }
    return best;
  }

  /** The newest line held of `world`'s record, or an older read held unanswered: a gap is read down to it. */
  private floorOf(world: string): number | null {
    let top: number | null = null;
    let open: number | null = null;
    for (const l of this.lines.values()) {
      if (l.world !== null && l.world !== world) continue;
      if (top === null || l.n > top) top = l.n;
      if (l.kind === 'read' && !l.answered && (open === null || l.n < open)) open = l.n;
    }
    if (top === null) return null;
    return open === null ? top : Math.min(top, open);
  }

  /**
   * A line as the service's record answers it now: kept when new; when held, taken only where it is
   * further along than the one held (a read answered, a problem cleared), so an older answer never
   * undoes an event folded since (gate 2, B2-M1).
   */
  private merge(l: Line) {
    const held = this.lines.get(l.n);
    if (!held) return this.addLine(l);
    if ((held.kind === 'read' && !held.answered && l.answered) || (held.kind === 'problem' && !held.cleared_at && l.cleared_at)) this.addLine(l);
  }

  /** A line read or sent: kept by its number; a problem's line keeps the standing list true. */
  addLine(line: Line) {
    this.lines.set(line.n, line);
    if (line.kind === 'problem') {
      if (line.cleared_at) this.standing.delete(line.n);
      else this.standing.set(line.n, line);
    }
    if (line.kind === 'connection' && line.what === 'disconnected' && line.attachment) {
      const g = this.gone.get(line.attachment);
      if (g) {
        g.at = line.at;
        g.by = line.by ?? null;
      }
    }
  }

  /**
   * The record's answer for the open world (newest first). `older` is a read of the lines before
   * `oldest`; any other is a fresh read of the newest lines (a new world, a new run, a subscription
   * made again), from whose own oldest line the next older read goes on (B-M1).
   */
  takeRecord(world: string, lines: Line[], more: boolean, older = false) {
    if (world !== this.openWorldId()) return;
    if (older && this.recordWorld !== world) return;
    for (const l of lines) this.merge(l);
    let least: number | null = null;
    for (const l of lines) if (least === null || l.n < least) least = l.n;
    if (!older) this.oldest = least;
    else if (least !== null && (this.oldest === null || least < this.oldest)) this.oldest = least;
    this.more = more;
    this.recordWorld = world;
    this.onChange();
  }

  /**
   * A page of the record read to fill a gap (gate 2, B2-M1): merged by number; where the older read
   * goes on from, and whether older lines remain, stay as they were. Answers whether the gap's floor is
   * reached (or nothing older remains). For a world come back (G3-S1) the record is its own once the
   * floor is reached: it goes on from where it was left, else from the last page read.
   */
  takeGap(world: string, lines: Line[], more: boolean, floor: number): boolean {
    if (world !== this.openWorldId()) return true;
    for (const l of lines) this.merge(l);
    let least: number | null = null;
    for (const l of lines) if (least === null || l.n < least) least = l.n;
    const done = !more || least === null || least <= floor;
    if (done && this.recordWorld !== world) {
      const was = this.left.get(world);
      this.recordWorld = world;
      if (was && was.oldest !== null) {
        this.oldest = least === null ? was.oldest : Math.min(was.oldest, least);
        this.more = was.more;
      } else {
        this.oldest = least;
        this.more = more;
      }
    }
    this.onChange();
    return done;
  }

  takeProblems(world: string, problems: Line[]) {
    if (world !== this.openWorldId()) return;
    for (const [n, l] of this.standing) if (l.world === world || l.world === null) this.standing.delete(n);
    for (const p of problems) {
      if (!p.cleared_at) this.standing.set(p.n, p);
    }
    this.onChange();
  }

  /** The id of the open world, once the service has answered its hold. */
  openWorldId(): string | null {
    return this.state?.open?.world?.id ?? null;
  }

  /** The open world as the service has it now (its events folded in). */
  openWorld(): W | null {
    const id = this.openWorldId();
    if (!id) return null;
    return this.door?.worlds.find((w) => w.id === id) ?? this.state?.open?.world ?? null;
  }
}

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}
