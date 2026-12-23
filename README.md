# Floor plan and reservations

A floor plan and a table-reservation app for a pub or restaurant. Everything about one venue lives in one
data file, `venues/<venue>/venue.json`; the build turns that file and the sources into four pages that
each are one self-contained HTML file (CSS, JavaScript, data and fonts inside, so they open offline):

- `index.html`: the front page: what the app does, how a booking travels from the phone to the table, where the data is kept, and how another venue is set up. Its plan and figures come from the same engines.
- `floor.html`: the floor plan with every table, its chairs and its extra chairs.
- `reservations.html`: the reservation app, with its own plan: the tables taken at the chosen time, guests present per section, and a table on the plan opens its booking. "How to use" plays a short tour of it.
- `app.html`: the same page, titled with the venue's name.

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
| `make test` | The unit tests alone (`node --test`): reservation engine, floor engine, and the backend on a local runtime. |
| `make shots` | Screenshots of every page at every check width, in `shots/`. |

Another venue: `node tools/build.mjs path/to/venue.json out-dir`.

## Where things are

| Path | Contents |
|---|---|
| `venues/pub/venue.json` | The pub: drawing, tables, seats, sections, opening hours, flagged values and open questions. |
| `schema/venue.schema.json` | The JSON Schema every venue file must satisfy. |
| `src/floor/engine.mjs` | The floor engine: from venue.json, every table's drawn size and the place of each chair, extra chair and bench. Pure functions; the build inlines it as `FloorEngine`. |
| `src/floor/draw.mjs`, `src/floor/plan.css` | The plan drawing and its look, shared by the floor page and the reservation page; the build inlines it as `FloorDraw`. |
| `src/floor/floor.html` | The floor page: draws what the floor engine returns; options for chairs, extra chairs, seat counts, section and totals. |
| `src/engine/engine.mjs` | The reservation engine: occupancy O, the law, combinations, party-size limits, suggestions, guests present per section. Pure functions; the build inlines it as `Engine`. |
| `test/` | Unit tests of the reservation engine and the floor engine. |
| `src/reservations/` | Source of the reservation app: `core.js` (page glue over the engine: storage, demo, the law's warning) and `app.html` (the screens). |
| `src/home/home.html` | The front page. The section with the id `demo` is the place reserved for the demo. |
| `src/shared/fonts/` | Instrument Serif and IBM Plex Sans (SIL Open Font License), embedded by the build. |
| `tools/build.mjs` | The build. |
| `tools/venue.mjs` | Reads and checks a venue file; totals per section and venue. |
| `tools/legacy.mjs` | Makes the older plan shape from venue.json; the import check uses it to prove the pub's file holds the whole original plan. |
| `tools/make-venue.mjs` | One-off importer that made the pub's venue.json from `source/`. |
| `source/` | The original plan geometry (`floor-layout.json`) and seat-count list the pub's file was made from. |
| `docs/` | The plain-words guide, the venue how-to and its worked example. |
| `checks/docs.mjs` | Checks the guide against the code and the example venue against the schema. |
| `checks/reservations.mjs` | Drives the reservation page like a person, including the safety checks. |
| `checks/tutorial.mjs` | Plays the "How to use" tour at every check size and fails if what it points at is hidden, covered or does not work. |
| `checks/home.mjs` | Checks the front page: links, plan, story, totals, scrolling, reduced motion. |
| `checks/visitor.mjs` | Opens the pages in the checks with `?tour=off`, so the first visit's panel does not lie over them. |
| `checks/geometry.mjs` | The overlap check's own geometry, apart from the floor engine. |
| `checks/run.mjs` | All checks. `checks/known-failures.json` lists the failures that exist today and which step fixes them. |
| `.github/workflows/` | `check.yml` runs the checks on every pull request; `pages.yml` publishes `dist/` from `main`. |

## The checks

1. `schema`: venue.json satisfies the schema; every table is in exactly one section.
2. `import`: the importer gives back the source plan unchanged.
3. `totals-data`: totals per section add up to the venue total.
4. `pages`: every page at 390, 844, 1100 and 1440 px wide: no console error, no sideways overflow, no button or field cut off at the side, no network request.
5. `floor-overlaps`: measured on the shapes read back from the drawn plan (seat rectangles with their turn, `checks/geometry.mjs`): no chair on a wall, a pier, the bar, a table or another chair; no table on a wall or another table (a bench may touch a wall, not cross it).
6. `floor-chairs`: every placed table is drawn and shows exactly its chairs and extra chairs.
7. `floor-totals`: the totals the floor page computes and shows equal the venue file, per section and in total, and its section rows add up to its venue row.
8. `floor-options`: the options and the section choice change classes only; no element of the plan is added or removed.
8b. `floor-numbers`: on a phone held sideways (844 × 390 px) `floor.html` and `app.html` open on one section, and in every section every table number is at least 17 px.
9. `law-random`: thousands of random bookings, moves, cancellations, undos and combinations, made through the page itself: no table double-booked (max of O is 1), every party fits its chairs plus extra chairs.
10. `law-extra-chairs`: a party that needs the extra chairs of a free table is accepted.
11. `docs-dictionary`: every function in the code has an entry in `docs/guide.md`, and every entry names a function that exists.
12. `docs-example`: the worked example `docs/example/venue.json` satisfies the schema; checks 1 to 10 (not 2) and the reservation checks also run on it and on `test/fixtures/minimal/venue.json`.
13. `checks/reservations.mjs`: `res-views`, `res-totals`, `res-session`, `res-safety` (a hostile guest name stays text; two tabs cannot lose each other's bookings; a stored log that breaks the law is named in a warning; after midnight the evening keeps its date), `app-join` and `res-steady` (a scrollbar only when the page needs one, no sideways movement when it comes, the header to the edge; no plural for one; the unfinished booking is kept; a walk-in needs no name).
14. `checks/home.mjs`: `home-links`, `home-plan`, `home-law`, `home-story`, `home-totals`, `home-entry`, `home-scroll` and `home-still`, described at the top of the file.

A failure listed in `checks/known-failures.json` shows as KNOWN and does not fail the run. Once it is
fixed, the run fails until its entry is removed, so the list cannot go stale.

## Values not yet confirmed

`venue.json` keeps every value the user has not confirmed visibly flagged: `unconfirmed` lists them,
`openQuestions` holds the questions, and tables carry `flags` (`seatsUnknown`, `notOnPlan`,
`numberInferred`, `shapeUnconfirmed`). Booking data lives only in the browser (localStorage). `backend/` holds a tested server for them that is not deployed or used yet, see [backend/README.md](backend/README.md).
