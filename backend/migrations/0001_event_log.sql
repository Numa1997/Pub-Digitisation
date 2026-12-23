-- The event log and what is derived from it.
-- The log is the truth. "claims" and "bookings" are projections of it, written in the same transaction as the
-- event, so that the database itself can refuse a double booking and a request stays cheap.

-- One row per change, numbered 1, 2, 3 ... within a venue. seq - 1 is the index of the event in the page's log.
CREATE TABLE events (
  venue TEXT    NOT NULL,
  seq   INTEGER NOT NULL CHECK (seq >= 1),
  at    TEXT    NOT NULL,                                    -- moment the server accepted it, UTC, ISO 8601
  type  TEXT    NOT NULL CHECK (type IN ('book', 'cancel', 'move')),
  rid   TEXT    NOT NULL,                                    -- the booking it changes
  prev  INTEGER NOT NULL CHECK (prev >= 0 AND prev < seq),   -- seq of the previous event of that booking, 0 for the first
  undo  INTEGER CHECK (undo >= 1 AND undo < seq),            -- seq of the event this one reverses
  op    TEXT    NOT NULL,                                    -- made by the sender; the same op sent twice counts once
  role  TEXT    NOT NULL CHECK (role IN ('host', 'manager', 'owner', 'guest', 'system')),
  actor TEXT    NOT NULL,                                    -- member id (never an e-mail address), 'guest' or 'system'
  body  TEXT    NOT NULL CHECK (json_valid(body)),           -- the event without any name or note
  PRIMARY KEY (venue, seq)
) WITHOUT ROWID;
CREATE UNIQUE INDEX events_op   ON events (venue, op);
CREATE UNIQUE INDEX events_prev ON events (venue, rid, prev); -- two changes made from the same state cannot both be kept
CREATE UNIQUE INDEX events_undo ON events (venue, undo) WHERE undo IS NOT NULL;
CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'the event log is append-only'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'the event log is append-only'); END;

-- The nonzero entries of the occupancy O[t][s], one row each. The primary key is the law "O is 0 or 1":
-- a second booking of the same table in the same slot has no row to go to, and its whole transaction is undone.
CREATE TABLE claims (
  venue TEXT    NOT NULL,
  date  TEXT    NOT NULL,
  tbl   TEXT    NOT NULL,
  slot  INTEGER NOT NULL CHECK (slot >= 0),
  rid   TEXT    NOT NULL,
  PRIMARY KEY (venue, date, tbl, slot)
) WITHOUT ROWID;
CREATE INDEX claims_rid ON claims (venue, rid);

-- The present state of every booking: the fold of the log.
CREATE TABLE bookings (
  venue  TEXT    NOT NULL,
  rid    TEXT    NOT NULL,
  alive  INTEGER NOT NULL CHECK (alive IN (0, 1)),
  seq    INTEGER NOT NULL,                                   -- its latest event
  date   TEXT    NOT NULL,
  start  INTEGER NOT NULL CHECK (start >= 0),
  len    INTEGER NOT NULL CHECK (len >= 1),
  n      INTEGER NOT NULL CHECK (n >= 1),
  tables TEXT    NOT NULL CHECK (json_valid(tables)),
  arrived INTEGER NOT NULL DEFAULT 0 CHECK (arrived IN (0, 1)),
  PRIMARY KEY (venue, rid)
) WITHOUT ROWID;
CREATE INDEX bookings_date ON bookings (venue, date, alive);
