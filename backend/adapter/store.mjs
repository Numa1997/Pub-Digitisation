/* The storage module of the pages (Store in src/reservations/core.js: key, get, set), backed by the server.

     const store = await remoteStore({ venue: "pub", local: Store });

   The event log goes to the server; every other key (chosen view, switches, the tour) stays in the browser module
   given as "local". get and set answer at once, as the pages expect: get returns the server's log plus the changes
   still on their way, set sends whatever is new. When something arrives, the page is told with the same "storage"
   event a second browser tab would cause. The log is held in memory only, never in the browser's storage, so no
   guest's name stays behind on a shared computer.

   A change the server refuses is taken back here and announced as a "store:refused" event on the window. The page's
   unless a listener calls preventDefault() (the bookings page does, and shows the reason) the page is loaded again. */

/* ---- tunable constants ---- */
const LOG_KEY = "log.v1";
const POLL = 60000;                      // ms between slow checks; the doorbell normally comes first
const RETRY = [1000, 2000, 5000, 15000, 30000];   // ms to wait after a failed attempt, the last one repeated
const wait = ms => new Promise(r => setTimeout(r, ms));
const ridOf = ev => ev.p?.rid ?? ev.to.rid;
const newOp = () => crypto.randomUUID();

async function remoteStore({ venue, local, base = "", fetch = globalThis.fetch.bind(globalThis), WebSocket = globalThis.WebSocket,
  window = globalThis, reload = () => window.location.reload(), poll = POLL, retry = RETRY }) {
  const root = `${base}/api/venues/${encodeURIComponent(venue)}`;
  const key = k => k === LOG_KEY ? `reservations.${venue}.${k}` : local.key(k);
  /* A record per event object: {ev, seq (null until accepted), op, before (record of the booking's previous event), target (record an undo reverses)}. */
  const records = new WeakMap();
  let accepted = [], pending = [], erasures = 0, sending = false, pulling = null, closed = false, socket = null, timer = null;

  const call = async (path, options = {}) => {
    const r = await fetch(root + path, { ...options, redirect: "manual", headers: { accept: "application/json", ...(options.body ? { "content-type": "application/json" } : {}) } });
    return { status: r.type === "opaqueredirect" ? 401 : r.status, body: await r.json().catch(() => ({})) };
  };
  const view = () => [...accepted, ...pending].map(r => r.ev);
  const tell = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail, cancelable: true }));
  const changed = () => { const e = new Event("storage"); Object.defineProperty(e, "key", { value: key(LOG_KEY) }); window.dispatchEvent(e); };

  /* read what is new; a deleted name changes old events too, so then everything is read again */
  async function readNew() {
    let from = accepted.length, fresh = [], page;
    do {
      const r = await call(`/log?after=${from + fresh.length}`);
      if (r.status !== 200) throw Object.assign(new Error("log " + r.status), { status: r.status });
      page = r.body;
      if (page.erasures !== erasures && from > 0) { from = 0; fresh = []; erasures = page.erasures; page.more = true; continue; }
      erasures = page.erasures;
      fresh.push(...page.events);
    } while (page.more);
    if (!fresh.length) return;
    const mine = new Map(pending.map(r => [r.op, r]));
    const taken = fresh.map(({ seq, undo, op, ...rest }) => {
      const ev = { ...rest, ...(undo ? { undo: undo - 1 } : {}) }, r = mine.get(op) ?? { op };
      if (mine.has(op)) pending = pending.filter(x => x !== r);
      Object.assign(r, { ev, seq }); records.set(ev, r);    // records that point at r (before, target) now see its number
      return r;
    });
    accepted = [...accepted.slice(0, from), ...taken];
    changed();
  }
  /* one reading at a time; a call made meanwhile causes exactly one more */
  let again = false;
  function pull() {
    if (pulling) { again = true; return pulling; }
    pulling = (async () => { do { again = false; await readNew(); } while (again); })().finally(() => { pulling = null; });
    return pulling;
  }
  const pullQuietly = () => pull().catch(e => { if ([401, 403, 404].includes(e.status)) signedOut(e.status); });
  function signedOut(status) { closed = true; clearInterval(timer); socket?.close(); tell("store:signed-out", { status }); }

  /* the change as the server wants it: the page's index k is the server's number k + 1 */
  function message({ ev, op, before, target }) {
    const head = { op, prev: before?.seq ?? 0, type: ev.type, ...(target ? { undo: target.seq } : {}) };
    return ev.type === "book" ? { ...head, p: ev.p } : ev.type === "move" ? { ...head, to: ev.to } : { ...head, rid: ev.p.rid, ...(ev.why ? { why: ev.why } : {}) };
  }
  /* send the waiting changes one after the other, each with the same op until it is answered, so that a repeated one counts once */
  async function send() {
    if (sending) return;
    sending = true;
    for (let k = 0; pending.length && !closed;) {
      const r = pending[0];
      let a; try { a = await call("/events", { method: "POST", body: JSON.stringify(message(r)) }); } catch { a = { status: 0, body: {} }; }
      if (a.status === 200 || a.status === 201) { try { await pull(); k = 0; } catch { await wait(retry[Math.min(k++, retry.length - 1)]); } }
      else if (a.status === 0 || a.status === 429 || a.status >= 500) await wait(retry[Math.min(k++, retry.length - 1)]);
      else if (a.status === 401) signedOut(a.status);
      else refused(r, a);
    }
    sending = false;
  }
  /* take back a refused change and the waiting ones that build on it */
  function refused(r, { status, body }) {
    const lost = new Set([r]);
    pending.forEach(x => { if (lost.has(x.before) || lost.has(x.target)) lost.add(x); });
    pending = pending.filter(x => !lost.has(x));
    const keep = tell("store:refused", { events: [...lost].map(x => x.ev), status, error: body.error, ref: body.ref, reasons: body.reasons ?? [] });
    if (keep) reload();                                     // dispatchEvent returns false after preventDefault()
  }
  /* the doorbell: any message means "read the log"; when the line drops it is opened again, and polling goes on regardless */
  function listen(k = 0) {
    if (closed || !WebSocket) return;
    const url = new URL(root + "/live", window.location?.href ?? base); url.protocol = url.protocol.replace("http", "ws");
    socket = new WebSocket(url.href);
    socket.onopen = () => { k = 0; pullQuietly(); };        // whatever changed while the line was down
    socket.onmessage = pullQuietly;
    socket.onclose = () => { if (!closed) setTimeout(() => listen(k + 1), retry[Math.min(k, retry.length - 1)]); };
    socket.onerror = () => {};                              // onclose follows and does the work
  }

  await pull();
  listen();
  timer = setInterval(pullQuietly, poll); timer.unref?.();

  return {
    shared: true,                                           // the server's log is the authority (core.js, sync)
    key,
    get(k, def) { return k === LOG_KEY ? view() : local.get(k, def); },
    set(k, log) {
      if (k !== LOG_KEY) return local.set(k, log);
      const last = new Map();                               // rid -> record of its latest event so far
      for (const ev of log) {
        let r = records.get(ev);
        if (!r) {
          r = { ev, seq: null, op: newOp(), before: last.get(ridOf(ev)), target: Number.isInteger(ev.undo) ? records.get(log[ev.undo]) : undefined };
          records.set(ev, r); pending.push(r);
        }
        last.set(ridOf(ev), r);
      }
      send();
    },
    waiting: () => pending.length,                          // changes not yet confirmed by the server
    close() { closed = true; clearInterval(timer); socket?.close(); },
  };
}

export { remoteStore };
