-- Refused and failed requests, so that a complaint ("it said ref 3f2a9c1b") can be looked up. No names, no
-- addresses, no request contents. Rows older than 30 days are deleted by the daily run; at most a few are
-- written per minute, so that nobody can fill the database by sending rubbish.
CREATE TABLE errors (
  ref    TEXT    NOT NULL PRIMARY KEY,
  at     TEXT    NOT NULL,                                   -- UTC, ISO 8601
  route  TEXT    NOT NULL,                                   -- method and path with ids replaced
  status INTEGER NOT NULL,
  reason TEXT    NOT NULL
) WITHOUT ROWID;
CREATE INDEX errors_at ON errors (at);
