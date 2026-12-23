/* Input rules. Only the fields named here are read; everything else a sender adds is ignored. Whether a booking
   is allowed is not decided here but by the engine's law. */
import { Refusal } from "./http.mjs";

/* ---- tunable constants ---- */
const ID = /^[A-Za-z0-9_-]{1,64}$/;      // booking, member and operation ids
const MAX_NAME = 80;                     // characters
const MAX_TABLES = 20;                   // tables in one booking
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const ROLES = ["host", "manager", "owner"];

const bad = field => { throw new Refusal(400, "bad-input", { field }); };
const id = (v, field) => typeof v === "string" && ID.test(v) ? v : bad(field);
const whole = (v, field, min = 0) => Number.isSafeInteger(v) && v >= min ? v : bad(field);
/* a date that exists in the calendar */
function date(v, field) {
  const t = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + "T12:00:00Z") : null;
  return t && !Number.isNaN(+t) && t.toISOString().slice(0, 10) === v ? v : bad(field);
}
/* a name: control characters and line breaks become spaces, so that it stays one line wherever it is shown */
function name(v, field) {
  if (typeof v !== "string") bad(field);
  const s = v.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
  return s.length >= 1 && s.length <= MAX_NAME ? s : bad(field);
}
const email = v => { const s = typeof v === "string" ? v.trim().toLowerCase() : ""; return EMAIL.test(s) ? s : bad("email"); };
const role = v => ROLES.includes(v) ? v : bad("role");

/* the booking itself, split into what the log keeps (p) and the name, which it does not */
function booking(v, field) {
  if (v === null || typeof v !== "object") bad(field);
  if (!Array.isArray(v.tables) || v.tables.length > MAX_TABLES || !v.tables.every(t => typeof t === "string" && t.length <= 64)) bad(field + ".tables");
  return {
    p: { rid: id(v.rid, field + ".rid"), n: whole(v.n, field + ".n", 1), date: date(v.date, field + ".date"),
      tables: [...v.tables], start: whole(v.start, field + ".start"), len: whole(v.len, field + ".len", 1) },
    name: name(v.name, field + ".name"),
  };
}
/* A change sent by the staff page:
     {op, prev, type: "book", p} | {op, prev, type: "move", to} | {op, prev, type: "cancel", rid}, each with undo?: seq.
   prev is the number of the booking's latest event the sender has seen (0: a new booking). */
function change(v) {
  const head = { op: id(v.op, "op"), prev: whole(v.prev, "prev"), undo: v.undo === undefined ? null : whole(v.undo, "undo", 1), type: v.type };
  if (v.type === "book") return { ...head, ...booking(v.p, "p") };
  if (v.type === "move") return { ...head, ...booking(v.to, "to") };
  if (v.type === "cancel") return { ...head, p: { rid: id(v.rid, "rid") }, name: null };
  return bad("type");
}

export { change, id, whole, date, name, email, role };
