# How to make a venue.json for another venue

Everything the pages know about a venue comes from one file, `venue.json`. Nothing about the pub is written
in the code, so a café, a restaurant or another pub needs only its own file. This page walks through that
file part by part, with a small invented café as the worked example: [example/venue.json](example/venue.json).
The café's file passes every check of the project (see step 10), so it is a safe starting point to copy.

The exact rules of the file are in [`schema/venue.schema.json`](../schema/venue.schema.json); each field
there has a one-line description. The words *table*, *chairs*, *extra chairs*, *section* and *the law* are
explained in [guide.md](guide.md), Part 1.

## What you need before you start

- A sketch of the floor, from above, with the walls, the bar and every table where it stands. It does not
  have to be to scale, but the closer it is, the better the chairs will fit.
- The number written on each table, its shape (rectangular, round, or a small round of stool size), and for
  a rectangular table whether its long side runs left-right or up-down on the sketch.
- For each table: how many chairs it has, and how many extra chairs can be added.
- The sections the staff use ("window", "back room", "bar"), and which tables belong to each.
- The opening and closing time, and how finely bookings are cut (15 or 30 minutes).
- Which tables may be pushed together for one party, if any.

A value you do not know yet is not guessed: it is left empty (`null`) and flagged (step 9).

## Step 1. Copy the example

Make a folder for the venue under `venues/`, named with a short id, and copy the example into it:

```
mkdir venues/my-cafe
cp docs/example/venue.json venues/my-cafe/venue.json
```

Then change the file step by step. Keep the first line, `"$schema": "../../schema/venue.schema.json"`: it
lets a text editor such as Visual Studio Code check the file while you type.

## Step 2. Name, id and opening hours

```json
{
  "id": "my-cafe",
  "name": "My café",
  "hours": { "open": "08:00", "close": "18:00", "slotMinutes": 15 }
}
```

- `id`: a short name with letters, digits, `-` or `_` only. The browser keeps the bookings under this name,
  so two venues never mix their bookings.
- `name`: shown in the page titles.
- `hours`: the time is cut into slots of `slotMinutes` minutes from `open` to `close`. A closing time earlier
  than the opening time means the next day: the pub has `"open": "11:00", "close": "01:00"`, which is 14 hours,
  56 slots of 15 minutes.

## Step 3. The scale of the drawing

All places and sizes in the file are in *drawing units*. Measure them on the sketch, in pixels of a photo or in
millimetres on paper, x to the right and y downwards.

```json
{
  "units": { "length": "1 unit = 5 cm", "metresPerUnit": 0.05, "frame": "x right, y down" }
}
```

`metresPerUnit` is the real length of one unit, or `null` when the sketch is not to scale (as for the pub).

Advice (Inference): draw at about the pub's scale, where a chair is about 9 units wide, that is about 1 unit
for 5 cm. The floor engine measures everything in chairs and works at any scale, but a few sizes on the pages
are fixed in drawing units: the margin and the smallest zoom of the reservation map (`ZOOM_PAD` 40 and
`ZOOM_MIN` 240 in `src/reservations/app.html`), the trim round the reservation map (30 units in `drawPlan`,
`src/reservations/core.js`), and the thinnest wall line on the floor page (`src/floor/floor.html`). At a very
different scale those would look wrong.

## Step 4. The furniture sizes

```json
{
  "sizes": { "table": { "long": 30, "short": 20 }, "round": { "d": 22 }, "stool": { "d": 15 } },
  "furniture": {
    "table": { "long": 30, "short": 20 }, "round": { "d": 22 }, "stool": { "d": 15 },
    "chair": { "w": 9, "d": 7.5, "gap": 1.8, "pitch": 12.5 },
    "bench": { "d": 6.5, "gap": 1.2 },
    "wallSide": "chairs"
  }
}
```

Both sit inside `drawing`.

- `furniture` is what the floor page uses: the standard length and width of a rectangular table, the
  diameter of a round table and of a stool, a chair's width `w` and depth `d`, the `gap` between table edge and
  chair, and the `pitch` from one chair to the next along a side. A table that needs more room for its chairs
  is drawn longer than `table.long`; its place never moves.
- `bench`: the deepest bench cushion and its gap to the table.
- `wallSide`: what to draw on a long side that stands against a wall, `"bench"` or `"chairs"`. One table can
  say otherwise with its own `wallSide`.
- `sizes` is what the plain map of the reservation page uses for its table tiles. Using the same numbers as
  `furniture` is simplest.

## Step 5. Walls, rooms, bar and the rest of the drawing

```json
{
  "viewBoxExpanded": [-20, -20, 440, 370],
  "viewBoxCollapsed": [-20, -20, 440, 370],
  "zones": [{ "id": "cafe", "name": "Café" }, { "id": "terrace", "name": "Terrace" }],
  "rooms": [{ "id": "cafe", "name": "Café", "service": false, "label": [200, 150],
              "points": [[0, 0], [400, 0], [400, 260], [0, 260]] }],
  "walls": [{ "t": 6, "pts": [[0, 0], [400, 0], [400, 260], [0, 260], [0, 0]] }],
  "bar": { "x": 320, "y": 40, "w": 50, "h": 110 },
  "outsideArea": [0, 275, 400, 60],
  "piers": [],
  "doors": []
}
```

All of this sits inside `drawing`. Rectangles are written `[x, y, width, height]`, with x, y the top-left
corner.

- `viewBoxExpanded`, `viewBoxCollapsed`: the frame of the whole drawing. The reservation map uses the first,
  the floor page's "whole floor" view the second. For a venue without a fold-away part, make them the same.
- `zones`: the parts of the drawing (rooms). Each table names its zone. Zones are for drawing; sections (step 7)
  are for the staff. They may be the same or not.
- `rooms`: the floor of each room as a list of corner points; `label` is where its name is written;
  `"service": true` marks a kitchen, toilet or store room, drawn in another shade.
- `walls`: each wall is a line through a list of points, with a thickness `t`. Chairs and tables keep clear of
  walls; this is how the floor engine knows where the walls are.
- `bar`: the bar counter. Chairs keep clear of it.
- `piers`: free-standing columns, as rectangles.
- `doors`: each door leaf by its hinge, latch and open points; drawn as a swing.
- `outsideArea`: a terrace or garden, drawn as a dashed area.
- `steps`, `edges`, `grid`, `notes`: optional extras the pub's file carries; they can be left out.

**Today the reservation page needs `outsideArea`, `piers` and `doors` to be present** (Fact: without them
`reservations.html` and `app.html` stop with an error, `node checks/run.mjs` on a café without them reports
"undefined is not iterable"; cause: `drawPlan` in `src/reservations/core.js`). The schema does not demand
them. Until that is fixed, write `"piers": []` and `"doors": []`, and give an `outsideArea`.

## Step 6. Tables

One line per table, in `tables`:

```json
[
  { "id": "1",  "kind": "table", "zone": "cafe", "pos": { "x": 70, "y": 215, "rot": 0 }, "chairs": 4, "extraChairs": 0 },
  { "id": "4",  "kind": "table", "zone": "cafe", "pos": { "x": 60, "y": 80, "rot": 90 }, "chairs": 4, "extraChairs": 2 },
  { "id": "6",  "kind": "round", "zone": "cafe", "pos": { "x": 240, "y": 80 }, "chairs": 2, "extraChairs": 1 },
  { "id": "21", "kind": "stool", "zone": "cafe", "pos": { "x": 300, "y": 55 }, "chairs": 1, "extraChairs": 0 }
]
```

- `id`: the number written on the table, as text (`"21"`, not `21`).
- `kind`: `"table"` (rectangular), `"round"`, or `"stool"` (a small round of stool size; a stool with 1 chair
  and 0 extra is drawn as a bar stool).
- `zone`: one of the zones of step 5.
- `pos`: the centre of the table on the sketch. `rot` only for rectangular tables: `0` when the long side runs
  left-right, `90` when it runs up-down.
- `chairs`: the chairs always at the table (the `c` of the guide).
- `extraChairs`: chairs that can be added (the `e`). A party of up to `chairs + extraChairs` fits.

Optional fields, only when needed:

- `minGuests`, `maxGuests`: the smallest and largest party the table takes alone (defaults 1 and
  `chairs + extraChairs`).
- `wallSide`: `"bench"` or `"chairs"` for this table only.
- `parts`: how many standard tables are pushed together to make this one; drawn with seams.
- `endChair`: `"wall"` puts a single chair on a short end at the end facing the wall (the pub's 450 and 470);
  the default is the end with more room.
- `marked`: true if the table is shaded on the paper sketch.
- `flags`: see step 9.

A table that is counted but not yet on the sketch gets `"zone": null, "pos": null` and the flag `notOnPlan`
(the pub's 215). A table whose seats are not known gets `"chairs": null, "extraChairs": null` and the flag
`seatsUnknown`; it is drawn, but it cannot be booked and is not added into the seat totals.

## Step 7. Sections

```json
[
  { "id": "window", "name": "Window", "tables": ["1", "2", "3"] },
  { "id": "back", "name": "Back", "tables": ["4", "5", "6"] },
  { "id": "bar", "name": "Bar", "tables": ["21", "22", "23", "24"] },
  { "id": "terrace", "name": "Terrace", "tables": ["31", "32"] }
]
```

Every table must be in exactly one section; the check refuses a file where a table is in none or in two. That
is what makes the totals add up: the seats of the sections always sum to the seats of the venue. The section
with the id `bar` is counted as "at the bar" in the header of `app.html`.

## Step 8. Combinations

```json
[
  { "tables": ["1", "2"], "maxGuests": 8 }
]
```

A party may sit at two or more tables only if that set is listed here. Without a `maxGuests`, the largest party
is the sum of the chairs and extra chairs of the tables; `minGuests` (default 1) and `priority` (lower is
offered first) are optional. Leave `combinations` out, or write `[]`, if tables are never pushed together.

## Step 9. Values not yet confirmed

The pub's file shows how to keep a value that is not yet confirmed visible instead of guessing:

- a table's `flags`: `seatsUnknown`, `notOnPlan`, `numberInferred` (the number on the sketch was unreadable and
  was read from the pattern of its neighbours), `shapeUnconfirmed`;
- `unconfirmed`: a list of `{ "path": "/hours", "note": "…" }`, where `path` points at the value in the file;
- `openQuestions`: a list of `{ "id": "…", "question": "…", "affects": ["210"] }`.

The schema demands two of them: `notOnPlan` on a table without a place and `seatsUnknown` on a table without a
seat count. The rest is for people: the floor page shows the flags on a table's card.

## Step 10. Check the file and build the pages

Once (needs Node.js 22): `npm ci`, and `npx playwright install chromium` if no Chromium is installed.

Check the file and try every page with it:

```
node checks/run.mjs venues/my-cafe/venue.json
```

The first line says whether the file is valid; when it is not, each problem is named with its place in the
file, for example `/tables/3 must have required property 'chairs'` or
`table 22 is in 0 sections, must be in exactly 1`. The other lines open the pages at four screen widths, look
for chairs that overlap a wall, a table or each other, compare the totals, and try the law on 3000 random
bookings. Note that this command writes the built pages into `dist/`; run `make build` afterwards to put the
pub's pages back.

To build the three pages for the venue into a folder of their own:

```
node tools/build.mjs venues/my-cafe/venue.json out/my-cafe
```

Each of `floor.html`, `reservations.html` and `app.html` in that folder is one file that opens in a browser
with no network.

The worked example is checked the same way by `make check` (`node checks/run.mjs docs/example/venue.json`), and
`node checks/docs.mjs` confirms that it passes the schema and that every JSON block on this page is valid JSON.

## Known gaps on another venue today

These come from code written for the pub first; they are reported for fixing. Facts, each with its handle:

- The reservation page needs `outsideArea`, `piers` and `doors` in the drawing (step 5; `drawPlan` in
  `src/reservations/core.js`).
- A fresh browser starts with invented demo bookings written for the pub's tables (`demo` in
  `src/reservations/core.js`). On another venue they show in the list at tables that do not exist, and they
  are not counted as present. Cancel them, or clear the site's stored data in the browser, before use.
- The check `law-extra-chairs` books from slot 30 for 8 slots (`checks/run.mjs`), so it refuses every table of
  a venue with fewer than 38 slots, such as 08:00 to 18:00 in 30-minute slots. The example uses 15-minute
  slots (40 slots) and passes.
