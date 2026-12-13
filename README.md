# Floor plan and reservations

A floor plan and a table-reservation app for a pub or restaurant. Everything about one venue lives in one
data file, `venues/<venue>/venue.json`; the build turns that file and the sources into three pages that
each are one self-contained HTML file (CSS, JavaScript, data and fonts inside, so they open offline):

- `floor.html`: the floor plan with every table, its chairs and its extra chairs.
- `reservations.html`: the reservation app.
- `app.html`: both on one screen. The plan shows the tables taken at the chosen time; the header counts guests present per section, at the bar and in total; a table on the plan opens its reservation. Narrower than 1000 px the two panes become two tabs.

The first venue is the pub in `venues/pub/venue.json`.

For readers who do not write code: [docs/guide.md](docs/guide.md) explains the idea in pictures and walks
through every function of the code like a dictionary; [docs/new-venue.md](docs/new-venue.md) shows how to
write the venue.json of another venue, with a worked example in `docs/example/venue.json`.

## Commands

You need Node.js 22. Once: `npm ci` (and `npx playwright install chromium` if no Chromium is installed).

| Command | What it does |
|---|---|
| `make build` | Builds `dist/floor.html`, `dist/reservations.html`, `dist/app.html` and `dist/index.html`. |
| `make check` | Runs the engine's unit tests, the docs checks, every check on the worked example venue, then builds the pub's pages and runs every check, one line per check. Exit code 1 on a new failure. |
| `make test` | The unit tests alone (`node --test`): reservation engine and floor engine. |
| `make shots` | Screenshots of every page at every check width, in `shots/`. |

Another venue: `node tools/build.mjs path/to/venue.json out-dir`.

## Where things are

| Path | Contents |
|---|---|
| `venues/pub/venue.json` | The pub: drawing, tables, seats, sections, opening hours, flagged values and open questions. |
| `schema/venue.schema.json` | The JSON Schema every venue file must satisfy. |
| `src/floor/engine.mjs` | The floor engine: from venue.json, every table's drawn size and the place of each chair, extra chair and bench. Pure functions; the build inlines it as `FloorEngine`. |
| `src/floor/floor.html` | The floor page: draws what the floor engine returns; options for chairs, extra chairs, seat counts, section and totals. |
| `src/engine/engine.mjs` | The reservation engine: occupancy O, the law, combinations, party-size limits, suggestions, guests present per section. Pure functions; the build inlines it as `Engine`. |
| `test/` | Unit tests of the reservation engine and the floor engine. |
| `src/reservations/` | Source of the reservation app: `core.js` (page glue over the engine: storage, demo, plan drawing) and `app.html` (the screens). |
| `src/app/shell.html` | Source of the joined page. |
| `src/shared/fonts/` | Instrument Serif and IBM Plex Sans (SIL Open Font License), embedded by the build. |
| `tools/build.mjs` | The build. |
| `tools/venue.mjs` | Reads and checks a venue file; totals per section and venue. |
| `tools/legacy.mjs` | Temporary bridge that feeds venue.json to the older reservation page code in the shape it still expects. |
| `tools/make-venue.mjs` | One-off importer that made the pub's venue.json from `source/`. |
| `source/` | The original plan geometry (`floor-layout.json`) and seat-count list the pub's file was made from. |
| `docs/` | The plain-words guide, the venue how-to and its worked example. |
| `checks/docs.mjs` | Checks the guide against the code and the example venue against the schema. |
| `checks/run.mjs` | All checks. `checks/known-failures.json` lists the failures that exist today and which step fixes them. |
| `.github/workflows/` | `check.yml` runs the checks on every pull request; `pages.yml` publishes `dist/` from `main`. |

## The checks

1. `schema`: venue.json satisfies the schema; every table is in exactly one section.
2. `import`: the importer gives back the source plan unchanged.
3. `totals-data`: totals per section add up to the venue total.
4. `pages`: every page at 390, 844, 1100 and 1440 px wide: no console error, no sideways overflow, no network request.
5. `floor-overlaps`: no chair on a wall, a pier, the bar, a table or another chair; no table on a wall or another table (a bench may touch a wall, not cross it).
6. `floor-chairs`: every placed table is drawn and shows exactly its chairs and extra chairs.
7. `floor-totals`: the totals the floor page computes and shows equal the venue file, per section and in total, and its section rows add up to its venue row.
8. `floor-options`: the options and the section choice change classes only; no element of the plan is added or removed.
9. `law-random`: thousands of random bookings, moves and cancellations: no table double-booked (max of O is 1), every party fits its chairs plus extra chairs.
10. `law-extra-chairs`: a party that needs the extra chairs of a free table is accepted.
11. `docs-dictionary`: every function in the code has an entry in `docs/guide.md`, and every entry names a function that exists.
12. `docs-example`: the worked example `docs/example/venue.json` satisfies the schema; checks 1 to 10 also run on it.

A failure listed in `checks/known-failures.json` shows as KNOWN and does not fail the run. Once it is
fixed, the run fails until its entry is removed, so the list cannot go stale.

## Values not yet confirmed

`venue.json` keeps every value the user has not confirmed visibly flagged: `unconfirmed` lists them,
`openQuestions` holds the questions, and tables carry `flags` (`seatsUnknown`, `notOnPlan`,
`numberInferred`, `shapeUnconfirmed`). Booking data lives only in the browser (localStorage).
