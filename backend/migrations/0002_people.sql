-- Everything that names a person, kept apart from the log so that it can be deleted while the log stays whole.

-- The guest's name and an optional note: the only personal data kept about a guest.
CREATE TABLE guests (
  venue TEXT NOT NULL,
  rid   TEXT NOT NULL,
  name  TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  note  TEXT CHECK (length(note) <= 140),
  PRIMARY KEY (venue, rid)
) WITHOUT ROWID;

-- A guest's private link. Only a fingerprint (SHA-256) of the secret is kept, so a copy of the database opens nothing.
CREATE TABLE guest_links (
  hash    TEXT NOT NULL PRIMARY KEY,
  venue   TEXT NOT NULL,
  rid     TEXT NOT NULL,
  expires TEXT NOT NULL,                                     -- last date (YYYY-MM-DD) on which it works
  UNIQUE (venue, rid)
) WITHOUT ROWID;

-- Who may sign in where. No row for a venue: no access to it, and no sign that it exists.
CREATE TABLE members (
  venue TEXT NOT NULL,
  id    TEXT NOT NULL,                                       -- what the log shows instead of the address
  email TEXT NOT NULL CHECK (email = lower(email)),
  role  TEXT NOT NULL CHECK (role IN ('host', 'manager', 'owner')),
  PRIMARY KEY (venue, id),
  UNIQUE (venue, email)
) WITHOUT ROWID;

-- The second log: what was done to personal data and to access rights. It names nobody.
CREATE TABLE admin_log (
  venue   TEXT    NOT NULL,
  seq     INTEGER NOT NULL CHECK (seq >= 1),
  at      TEXT    NOT NULL,
  action  TEXT    NOT NULL CHECK (action IN ('erase', 'link', 'member-add', 'member-role', 'member-remove')),
  subject TEXT    NOT NULL,                                  -- a booking's rid or a member's id
  role    TEXT    NOT NULL CHECK (role IN ('manager', 'owner', 'guest', 'system')),
  actor   TEXT    NOT NULL,
  detail  TEXT,
  PRIMARY KEY (venue, seq)
) WITHOUT ROWID;
CREATE INDEX admin_action  ON admin_log (venue, action, seq);
CREATE INDEX admin_subject ON admin_log (venue, subject, action);
CREATE TRIGGER admin_no_update BEFORE UPDATE ON admin_log BEGIN SELECT RAISE(ABORT, 'the admin log is append-only'); END;
CREATE TRIGGER admin_no_delete BEFORE DELETE ON admin_log BEGIN SELECT RAISE(ABORT, 'the admin log is append-only'); END;
