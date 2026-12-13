# A plain-words guide to the floor plan and the reservation book

This guide is for a reader who does not write code. Part 1 explains the idea with pictures from the pub
floor. Part 2 shows how the files fit together. Part 3 is a dictionary: every function in the code, file by
file, in the order you would read the files, each in a sentence or two. Part 4 lists what is still open.
How to write the data file for another venue is in [new-venue.md](new-venue.md).

The dictionary is checked against the code by `node checks/docs.mjs` (part of `make check`): every function
the code defines must have an entry here, and every entry must name something the code defines. If a function
is renamed, the check fails until this guide is changed too.

---

## Part 1. The idea, in pictures

### The floor

Picture the pub empty, from above. Every table stands where it stands on the paper sketch: that position
never changes. Each table has a number written on it, a shape (rectangular, round, or a small round of stool
size), a number of **chairs** that are always there, and a number of **extra chairs** that can be carried over
when a party is a little too big. Table 510, for example, has 4 chairs and room for 1 extra: it seats 4
comfortably and 5 if someone fetches a chair.

On the drawing, rectangular tables get their chairs along the two long sides; an extra chair goes on a free
short end, shaded. Round tables get their chairs evenly round. Where a long side stands against a wall, the
seats are drawn as a bench cushion. If a table needs more length for its chairs than the standard table has,
it is drawn longer, growing away from the wall. Sizes on the drawing may change so that chairs fit; positions
never do.

Tables belong to **sections**, the parts of the house the staff talk about (500s, 400s, 200s, 300s, 600s,
Bar, Outside for the pub). Every table is in exactly one section, so the seats of the sections add up to the
seats of the house.

### The book as a sheet of squared paper

Take a large sheet of squared paper. Each **row** is one table. Each **column** is a quarter of an hour, from
opening (11:00) to closing (01:00): 56 columns. When a party books table 210 from 18:00 to 20:00, you shade
the eight squares of row 210 from the 18:00 column to the 19:45 column. A party on two tables pushed together
shades two rows.

That sheet is the whole state of the book. The project calls it **O**, the occupancy. Every screen of the
reservation app is a way of looking at it:

- the **map** at 19:30 is one column of the sheet, drawn on the floor plan: shaded squares are taken tables;
- the **timeline** is the sheet itself, rows and columns as they are;
- the **guests present** in a section at 19:30 is the sum, down that column, over the rows of that section,
  of how many guests sit at each table.

### The law

Two rules keep the book honest. The project calls them together **the law**:

1. **No square is shaded twice.** A table cannot hold two parties at once.
2. **The party fits.** The guests of a party are at most the chairs plus the extra chairs of its tables
   (and at least the smallest party those tables take, 1 unless the venue file says otherwise).

A third rule follows from the venue file: a party may sit at two or more tables only if that set of tables is
listed as a **combination** in the venue file.

Every booking, change and undo goes through the same law. The app never stores a booking that breaks it.

### The notebook that is never rubbed out

The app does not keep the sheet itself. It keeps a **notebook** (the event log) in which every change is
written as a new line: "booked", "cancelled", or "moved" (any change of guests, table or time is a move from
the old booking to the new one). Lines are only ever added. To know the book at any moment, read the notebook
from the top down to that line: that is how the History view shows the book "as it was after change 12".

**Undo** does not rub anything out either: it writes a new line that does the opposite of the last one (a
booking is undone by a cancellation), provided the law allows it at that moment.

### The same picture in symbols

For a reader who likes symbols, the picture above is a small piece of linear algebra:

- tables `t = 1 … T`, time slots `s = 1 … S` (slot length from the venue file, 15 minutes for the pub);
- the capacity vector `c` (chairs per table) and the extra-chair vector `e`;
- a booking `r` has `n_r` guests, a table vector `u_r` (1 for its tables, 0 elsewhere) and a time vector
  `v_r` (1 for its slots, one unbroken run);
- the occupancy is the sum of outer products `O = Σ_r u_r v_rᵀ`, so `O[t][s]` counts the bookings holding
  table t in slot s;
- the law: every entry of O is 0 or 1, and `min(u) ≤ n ≤ c·u + e·u` (with `c·u + e·u` lowered where the
  venue file sets a smaller largest party); a new booking p is allowed when `u_pᵀ O v_p = 0`;
- the guest matrix `G = Σ_r g_r v_rᵀ`, where `g_r` spreads the `n_r` guests over the tables of r (chairs first,
  then extra chairs). Guests present in a section at slot s is the sum of column s of G over that section's
  rows, so every total adds up by construction.

---

## Part 2. How the pieces fit

```
venues/pub/venue.json ──► tools/build.mjs ──► dist/floor.html         (the map alone)
   (all the data)            (the build)      dist/reservations.html  (the reservation app alone)
                                              dist/app.html           (both on one screen)
```

- **The venue file** `venues/pub/venue.json` holds everything about one venue: the drawing (walls, rooms,
  bar), the tables with their places and seats, the sections, the opening hours, the allowed combinations, and
  the values not yet confirmed. `schema/venue.schema.json` describes what such a file must look like.
- **Two engines** do the thinking and know nothing about any one venue:
  `src/engine/engine.mjs` (the reservation engine: the sheet O, the law, suggestions, guests present) and
  `src/floor/engine.mjs` (the floor engine: where each chair and bench is drawn).
- **Three pages** draw what the engines return: `src/floor/floor.html`, `src/reservations/` (`core.js` and
  `app.html`) and `src/app/shell.html`, which holds the other two side by side.
- **The build** `tools/build.mjs` pours the venue file, the engines, the pages and the two typefaces into each
  page, so that each page is one file that opens without a network.
- **The checks** in `checks/` build the pages, open them in a browser at four screen widths, and test the law
  on thousands of random bookings. `make check` runs all of them.
- Booking data lives only in the browser that made it (its local storage), until a server is chosen.

### Each screen has its own layout

The pages are not one layout squeezed smaller. Each kind of screen gets its own arrangement:

- **A desk or tablet** (wider than 760 px and taller than 500 px): the page scrolls with the browser's own
  scroll, like a document, wherever the pointer is. The floor plan is drawn at the full width in the shape of
  the whole drawing, so no table is cut at its edge; what does not fit is below the fold, and the section
  buttons stay at the top while the page scrolls. The header (date, views, options) stays at the top, and the map stays in view beside
  the list while the list scrolls past it. The list is in three groups, here now, coming, finished, and each
  group's heading stays under the header while its rows pass.
- **A phone held upright** (760 px wide or less): no map. A map that small cannot be read, so the page leaves it
  out. The views are a list to choose from, the options fold away under "Options", and the buttons used most
  (Map, Undo, New booking) sit in a bar at the bottom, under the thumb. "Map" asks to turn the phone.
- **A phone held sideways** (500 px tall or less): the map, when asked for, fills the screen, one section at a
  time, with its controls (back, section, time) in one short row on top. A wide section such as Outside is
  limited by the width of the screen and a deep one by its height; one row on top costs little of either, so
  every table number stays at least 17 px.

`app.html` follows the same rule: plan and bookings side by side when there is room (wider than 1000 px), the
bookings alone with a "Floor plan" button below that; upright, that button asks to turn the phone first.
The wheel anywhere on `app.html` moves the bookings, the part that runs long.

---

## Part 3. The dictionary

Each file has its own section, in reading order. An entry is a name in **bold**, followed by what it does. A
helper that lives inside a bigger function is listed with that function. Names in `code type` that are not in
bold are mentioned for reference. To find an entry in the code, search the file for its name.

### `tools/venue.mjs`

Reading a venue file, checking it and adding up its seats. The build and the checks use it.

- **`ROOT`**, **`DEFAULT_VENUE`**, **`SCHEMA_PATH`**: where the project folder, the pub's venue file and the
  schema are on disk.
- **`readJSON`**: reads a JSON file from disk.
- **`schemaErrors`**: checks a venue against `schema/venue.schema.json` and returns the list of problems in
  words; an empty list means the file has the right shape.
- **`ruleErrors`**: the rules a schema cannot express: table numbers are unique, every table is in exactly one
  section, sections name only tables that exist, zones exist, a table on the plan has both a place and a zone,
  combinations name real tables and are not listed twice, and no smallest party is larger than the largest.
  Inside it, **`count`** counts how often a value occurs in a list and **`key`** writes a combination as a
  sorted text such as `280+290`, so that `290+280` counts as the same.
- **`loadVenue`**: reads a venue file and returns it with all its problems (schema first, then rules).
- **`sumBy`**: adds up one number over a list.
- **`totals`**: for a set of tables: how many tables, how many with a seat count, how many without, the chairs,
  the extra chairs, and the most guests (chairs plus extra chairs). Tables without a seat count are counted
  apart, never as zero seats.
- **`sectionTotals`**: `totals` for each section.
- **`pretty`**: writes JSON with short lists kept on one line, so that one table reads as one line.

### `src/engine/engine.mjs`

The reservation engine. Everything about bookings: the sheet O, the law, suggestions and guests present.
It reads only the venue file and the event log; it draws nothing and stores nothing.

- **`DAY_MINUTES`**: 1440, the minutes in a day, for opening hours that run past midnight.
- **`DEFAULT_MIN_GUESTS`**: the smallest party a table takes when the venue file says nothing: 1.
- **`SUGGEST_ORDER`**: how suggestions are ranked, most important first: fewer tables, no extra chair needed,
  fewer empty chairs, the combination's priority from the venue file, then the order of the sections.
- **`NO_PRIORITY`**: the rank given to a table or combination without a priority, so that listed priorities
  come first.
- **`clockMinutes`**: turns a clock time such as `19:30` into minutes after midnight.
- **`model`**: turns the venue file into the engine's working form: the list of tables and their positions in
  it, the vectors `c` (chairs) and `e` (extra chairs), which tables have a seat count, the smallest and largest
  party per table, the sections, the opening time, the slot length and the number of slots S, and the
  combinations. Inside it, **`key`** writes a set of tables as sorted text, so a combination is found whatever
  order its tables are named in.
- **`slotClock`**: slot number to clock time (slot 0 is the opening time).
- **`clockSlot`**: clock time to slot number, or −1 when the venue is closed at that time.
- **`businessDay`**: the working day a clock reading belongs to. After midnight, while a venue open past midnight
  is still open, it is still the evening before: at 00:30 the pub's guests of the 13th are still the 13th's, at
  slot 54. It returns the date and the slot (−1 while closed).
- **`shiftDate`**: a date some days later or earlier, counted on the calendar alone (no clock, no summer time).
- **`fold`**: reads the notebook from the top down to line k and returns the bookings alive at that point. A
  second booking line with a booking number already alive changes nothing.
- **`inverse`**: the line that undoes a line: a booking is undone by a cancellation, a cancellation by a
  booking, a move by the move back.
- **`undoTarget`**: which line Undo should reverse: the latest one that is not itself an undo and has not been
  undone yet.
- **`added`**: the booking a line adds (none for a cancellation); Undo checks it against the law.
- **`bookingsOn`**: the bookings of one date, leaving out one booking when asked (the one being changed).
- **`occupancy`**: builds the sheet O for one date: for every booking, add 1 to its squares.
- **`maxOccupancy`**: the largest number on the sheet over some dates; the law holds when it is at most 1.
- **`limits`**: for a set of tables: is it allowed (one table, or a listed combination), the smallest and the
  largest party, the chairs and the extra chairs. The guest buttons on each row read this.
- **`law`**: the law itself. Given a proposed booking, it lists every reason it would break the law (no table,
  unknown table, a table named twice, no seat count, not a listed combination, too few or too many guests,
  outside opening hours, no valid date, a square already shaded) and, when there is none, says how many extra
  chairs it uses.
- **`audit`**: asks the law about every stored booking, each against all the others, and lists those that break
  it with their reasons. A notebook written by an older version, or edited by hand, is checked this way when
  the page opens.
- **`clashesOf`**: when a table is taken, which booking holds it and from when to when; this is what the
  message "taken by Murphy, 19:00–21:00" comes from.
- **`suggest`**: every single table and every listed combination that the law allows for a party at a time,
  best first in the order of `SUGGEST_ORDER`. Inside it, **`singles`** and **`combos`** are the two kinds of
  candidates and **`rank`** holds one scoring rule per item of `SUGGEST_ORDER`.
- **`spread`**: seats the guests of one booking at its tables: regular chairs first, table by table, then extra
  chairs. The seated guests always add up to the party size exactly.
- **`guestMatrix`**: the guest matrix G for one date: for every booking and every slot it runs, its guests at
  each table.
- **`present`**: the guests present at one slot: per table, per section and in total. These are the numbers in
  the header of `app.html` and in the totals panel.
- **`capacity`**: the chairs, extra chairs and most guests per section and for the venue, with tables without a
  seat count counted apart. Inside it, **`sum`** adds these up over a set of tables.

### `src/floor/engine.mjs`

The floor engine: from the venue file, the drawn size of every table and the place of every chair, extra
chair and bench. It draws nothing itself; the floor page draws what it returns and the checks measure it.
Its lengths are multiples of the venue's own chair, so a venue drawn at another scale needs no change here.

- **`K`**: the layout's tunable numbers, each with its meaning: the free space between a chair and a wall, a
  chair and another table, two chairs of different tables, a table end and a wall; the margin at a table's
  end; the thinnest bench; how finely to search; how many passes over the floor at most.
- **`sum`**, **`minOf`**, **`range`**: small helpers: a sum over a list, the smallest value over a list, the
  numbers 0 to n−1.
- **`angleGap`**: the angle between two directions, between 0 and half a turn.
- **`bodyDist`**: the distance from a point to a table top or other body (a rectangle or a circle); negative
  inside it. Every "does this chair fit" question comes down to this.
- **`segDist`**: the distance from a point to one straight piece of wall.
- **`wallField`**: turns all the walls of the drawing into one function that gives, for any point, the distance
  to the nearest wall face.
- **`fixedBodies`**: the bar counter and the piers (free-standing columns) as bodies that chairs and tables must
  keep away from. Inside it, **`rect`** makes a body from a rectangle.
- **`isSingleStool`**: true for a bar stool that seats exactly one: it is drawn as a stool, without chairs.
- **`slackAt`**: how much room a chair at a given point would have: the smallest of its distance to the walls,
  to other tables and to chairs already placed, each less the clearance it needs. Zero or more means it fits.
  Given the chair's turn, it measures the wall distance at the seat's four corners too, so a chair set at an
  angle near a wall cannot poke a corner through it.
- **`seatPlan`**: how many chairs go on each long side and on the short ends of a rectangular table. Regular
  chairs go on the long sides; a table of five or six with no extra chairs puts the ones beyond four on free
  ends; extra chairs take free ends first, then the long sides. Inside it, **`split`** halves a number, the
  larger half first.
- **`layoutRect`**: lays out one rectangular table in its surroundings: how long it must be for its chairs,
  how far it can grow before it meets a wall (it grows away from the wall), which ends have room for a chair,
  which long side is against a wall (a bench, unless the venue says chairs), and where each seat goes. Inside
  it: **`lengthOf`** (the length a seat plan needs), **`ray`** (walks from the centre along the table's axis to
  the first wall, pier or bar), **`free`** (the room at one point of that walk), **`fit`** (shortens the table to
  the room there is), **`centre`** (shifts a lengthened table away from the wall), **`endSeat`** (where a chair
  at one end goes), **`freeEnds`** (the ends with room for a chair, the preferred end first; for 450 and 470
  that is the end facing the wall) and **`at`** (a point beside the table at a given distance along and across).
- **`layoutRound`**: lays out a round table: its chairs evenly round, the ring turned to the roomiest turn;
  each extra chair at the roomiest free direction that keeps a distance from the other chairs. Inside it:
  **`at`** (the point at a given direction round the table), **`score`** (the room a chair would have there) and
  **`ring`** (the directions of the regular chairs for one turn of the ring). When an extra chair would crowd its
  neighbours (the gap between two chair centres, the chord **`chord`**, is less than a chair's width and the
  gap between chairs), all chairs, regular and extra, are spread evenly round instead and the table drawn larger
  if they need it: **`at2`** is the point round the larger ring, **`ringM`** the directions of all the chairs for
  one turn, **`score2`** the room a chair has there. The roomiest places take the regular chairs.
- **`widestGapMiddles`**: the middles of the widest gaps between chairs round a table, the fallback place for
  an extra chair when no direction keeps the full distance.
- **`standardBody`**: the standard drawn size of a table before any chair is placed.
- **`layoutTable`**: one table: a single stool is drawn as a stool, a table without a seat count at its
  standard size, every other table by `layoutRect` or `layoutRound`.
- **`layout`**: the whole floor. Tables are laid out in the order of the venue file; each sees the walls, the
  bar, the other tables and the chairs already placed, so an earlier table wins a contested spot. The passes
  repeat until no drawn size changes. It returns every table with its body and chairs, and whether it settled.
- **`totals`**: the same sums as `totals` in `tools/venue.mjs` (tables, chairs, extra chairs, most guests,
  tables without a count), plus which tables are not on the plan yet.
- **`sectionTotals`**: `totals` for each section.

### `src/floor/draw.mjs`

The plan drawing, shared by the floor page and the reservation page, so both show the same plan. It draws what
the floor engine laid out into a drawing on the page. Every part of the venue's drawing except rooms and walls
is optional; a part the file does not have is simply not drawn.

- **`DRAW`**: the drawing's tunable sizes: corner radii of the outside area, the bar, a table and a seat; how
  thick a wall line is per unit of wall thickness; where a chair's back line starts.
- **`SIZES`**: the text on a table: the number's height, the seat count under the number and its distance from
  the centre, each as a share of a table's width; and the number on a bar stool or small round table, as large
  as fits inside its circle.
- **`NS`**: the name the browser needs for drawing elements.
- **`el`**: makes one drawing element with its attributes.
- **`pointList`**: writes a list of points in the form a drawing expects.
- **`hatch`**: the diagonal shading of extra chairs, added once.
- **`architecture`**: draws the outside area, rooms, walls, piers, doors, the bar and the room names, each only if
  the venue has it. Inside it, **`g`** makes one named layer.
- **`chair`**: draws one chair, extra chair or bench cushion at its place and turn.
- **`draw`**: the whole plan: the architecture, then every placed table with its top, seams, chairs, number and
  seat count. It returns what it drew, so each page can colour tables and chairs by class.

### `src/floor/floor.html`

The floor page. It holds no venue data: the build puts the venue file in as `VENUE` and the floor engine as
`FloorEngine`. It draws, and it wires the options. Every option changes a class on the page; nothing is
redrawn. On a phone held upright the plan is not shown: the page shows its counts per section and asks to be
turned; a section tapped in the counts is the one the plan opens on once the phone is turned.

- **`VENUE`**: the venue file, put in by the build.
- **`V`**: the page's tunable sizes: the height of a table number and of the seat count under it, the margin
  round a zoomed section, and the length of the camera move (0.75 s).
- **`OPTIONS`**: the three show-or-hide options (chairs, extra chairs, seat counts) and the class each sets
  while it is off.
- **`FLAG_TEXT`**: the words shown on a table's card for each flag the venue file may carry, such as "Seat
  count not given yet."
- **`el`**: makes one drawing element with its attributes.
- **`P`**: writes a list of points in the form a drawing expects.
- **`sum`**: a sum over a list.
- **`plural`**: "1 chair" or "4 chairs".
- **`PLAN`**: what `FloorDraw.draw` drew (see `src/floor/draw.mjs`): the tables with their tops, numbers,
  counts and chairs.
- **`DRAWN`**: every table on the plan, drawn, with its section.
- **`bbox`**: the frame round a set of tables and their chairs, with a margin; each section's zoom uses it.
- **`FRAME`**: the frames: the whole floor (the whole drawing, outside included, so no table is cut at the edge), and one per section with tables on the plan. A desk draws the plan in the shape of the whole floor's frame.
- **`SIDEWAYS`**: what counts as a phone held sideways: a landscape screen at most 500 px tall, the same test as
  the compact layout of the page's style.
- **`TIGHT`**: the section frames for a phone held sideways, with a margin just clear of the chairs
  (`framePadSideways` in `V`), because there the screen's height is what limits the size of the numbers.
- **`frameOf`**: the frame to show for a section: the tight one on a phone held sideways, the usual one otherwise.
  Turning the phone reframes the current view.
- **`startFrame`**: the view the page opens on: the whole floor, or on a phone held sideways the first section of
  the venue file with tables on the plan, because there the whole floor would make the table numbers too small to
  read (about 5 px for the pub). The joined page opens its list on the same section. On a phone held sideways the
  page also puts its controls in one row and leaves out its title, so the plan keeps the height.
- **`TOTALS`**: the seat totals per section and for the venue, from the floor engine; every number on the page
  comes from here.
- **`line`**: the one-line summary in the header, for the pub today "90 places, 168 chairs + 20 extra: up to 188 guests; 39 without a seat count; 215 not on the plan" (a place is a table or a bar stool).
- **`row`**: one row of the totals table.
- **`ss`**: smootherstep, `t³(6t² − 15t + 10)`: the curve of every camera move, slow to start, slow to stop.
- **`fly`**: moves the camera smoothly from the current frame to another. Inside it, **`step`** draws one frame
  of that move.
- **`show`**: shows the whole floor or one section: moves the camera, dims the other tables, updates the
  header line.
- **`setOption`**: turns one of the three options on or off.
- **`setTotals`**: opens or closes the totals table.
- **`pick`**: selects a table and opens its card: shape, section, chairs, extra chairs, bench seats, flags.
- **`FLOOR`**: what the page drew and counted, handed to the joined page and to the checks.

### `src/reservations/core.js`

The first half of the reservation page: the venue, the event log and its storage, the demo bookings, and the
actions every screen shares. The build puts in the venue (`VENUE`), the reservation engine (`Engine`), and the
floor engine and plan drawing (`FloorEngine`, `FloorDraw`), so this page draws the same plan as `floor.html`.

- **`VENUE`**: the venue file, put in by the build.
- **`LAY`**: the floor engine's layout of the venue: every table's drawn size and its chairs.
- **`T`**: the tables drawn on the plan, in the order of the venue file.
- **`EM`**: the engine's working form of the venue (`model`).
- **`hm`**: slot number to clock time, such as `19:30`.
- **`iso`**: a date as `2026-12-13`.
- **`clockNow`**: the date and the minutes after midnight on the device's clock.
- **`nowDay`**: the working day and slot of the present moment (the engine's `businessDay`): at 00:30 in a pub
  open until 01:00 it is still yesterday evening.
- **`today`**: the working day's date.
- **`addDays`**: a date some days later or earlier.
- **`nowSlot`**: the slot of the present moment (−1 while the venue is closed).
- **`esc`**: makes a guest's name safe to show in the page (so a name with `<` in it stays text).
- **`$`**: finds an element of the page by its id.
- **`longDate`**, **`shortDate`**: a date in words, long ("Sunday 13 December") and short ("Sun 13 Dec").
- **`Store`**: the one place that knows where data is kept. Today that is the browser's local storage, one
  key per venue; **`Store.key`** makes the key, **`Store.get`** reads, **`Store.set`** writes. A server (for
  example Cloudflare Workers with D1, or Firebase) would replace these three.
- **`LOG`**: the notebook, the list of every line written.
- **`LOG_KEY`**: the name the notebook is stored under.
- **`save`**, **`load`**: write the notebook to storage and read it back.
- **`sync`**: before every change, reads the stored notebook and takes it if it is longer than this page's, so
  that two open tabs see each other's bookings and the law is asked against all of them. A change in another
  tab also redraws this one at once.
- **`ridOf`**: which booking a line is about.
- **`append`**: writes a new line in the notebook, with the time it was written, and saves.
- **`fold`**: the bookings alive after the first k lines (the engine's `fold` on this page's notebook).
- **`occupancy`**: the sheet O for one date as rows of the drawn tables, and, for each square, which booking
  holds it.
- **`fits`**: the engine's suggestions for a party, limited to tables drawn on the plan.
- **`undoLast`**: Undo: writes the line that reverses the last change, if the law allows the book it brings
  back; otherwise does nothing and says so.
- **`DEMO`**: the invented names, party sizes and spread of arrivals of the demo bookings.
- **`demo`**: the invented bookings a fresh browser starts with, so the screens are not empty. It names no table
  and no time: each party takes the engine's first suggestion at a time spread over the opening hours, so it
  works for any venue. Inside it, **`ev`** writes one demo line and **`drawnFits`** asks for suggestions on the
  drawn tables.
- **`REASON`**: the law's reasons in plain words, such as "Table 210 is taken by Murphy, 19:00–21:00."
- **`validate`**: asks the law about a booking and returns the first reason in words; also requires a name.
- **`newRid`**: a new booking number, from the clock and a random part, so two tabs never make the same one.
- **`commit`**: saves a new booking or a change to one, as one line, if `validate` allows it.
- **`cancelRes`**: cancels a booking (writes a "cancelled" line).
- **`statusOf`**: upcoming, seated now, or finished, by the working day.
- **`dayList`**: the bookings of one date, by time, then by name.
- **`peakOf`**: the highest value in a row of numbers and where it is.
- **`evLine`**: one notebook line in words: sign, label, booking.
- **`clampS`**: keeps a slot number within opening hours.
- **`BROKEN`**: the stored bookings that break the law, with their reasons.
- **`checkLaw`**: fills `BROKEN` with the engine's `audit`; the header shows a warning while it is not empty.
- **`brokenText`**: one such booking and its first reason in words.
- **`V`**: what the page shows: the date, the chosen time, and, in the History view, the line the book is shown
  at.
- **`startSlot`**: the time the page opens at: now while the venue is open, otherwise the day's first arrival.
- **`live`**: the bookings alive now, or at the chosen line of History.
- **`frozen`**: true while History shows a past state, when nothing can be edited.
- **`render`**: redraws the page.
- **`toast`**: shows a short message at the bottom for a few seconds.

### `src/reservations/app.html`

The second half of the reservation page: the screens. Seven views (List, Floor, Timeline, Board, Tables,
Week, History), the map, the totals panel and the controls. All numbers come from the engine.

- **`ZOOM_PAD_FULL`**, **`ZOOM_MIN_FULL`**, **`PHONE`**: the margin round a section and the smallest frame on a
  phone's full-screen map (tight, so the numbers are large, yet wide enough that no table is cut at the edge), and the test for a phone, the same as the CSS.
- **`SPH`**, **`STAY_STEP`**, **`DEFAULT_STAY`**, **`SOON`**, **`OPEN_MS`**, **`ZOOM_MS`**, **`MOTION`**: the
  page's tunable numbers: slots per hour; the step of the stay buttons (half an hour); the stay of a new
  booking (two hours); what counts as "arriving soon" (within the hour); how long the rise-in motion of an
  opened row lasts; the length of a camera move (0.75 s); and whether motion is on (off when the device asks for
  reduced motion).
- **`VT`**: the venue's tables by number.
- **`tIdx`**: a table number's position in the engine's lists.
- **`known`**: true if a table has a seat count.
- **`SECS`**: the sections, with their tables.
- **`secOf`**: the section of a table.
- **`MAXPARTY`**: the largest party any table or combination takes: the top of the guest buttons.
- **`lim`**: the engine's `limits` for a set of tables.
- **`byNum`**: sorts table numbers as numbers (so 90 comes before 100).
- **`lenTxt`**: a stay in words, such as "1 h 30 min".
- **`stamp`**: when a line was written, in words.
- **`guests`**: "1 guest" or "4 guests".
- **`inSec`**: true if a booking is in the chosen section.
- **`nextFrame`**: runs something after the browser has drawn the next frame.
- **`fitsFor`**: the tables that fit a booking, the ones next to its present tables first. Inside it,
  **`near`** tells whether a suggestion keeps one of the present tables.
- **`diff`**: what a change changed, in words: "guests 4 → 6, table 210 → 240".
- **`applyChange`**: makes one change to a live booking (guests, table, time or stay) as one "moved" line, if
  the law allows it.
- **`target`**: the booking a table is being chosen for: the new one, or the one being moved.
- **`whyNot`**: the law's first reason, in words, when a tapped table does not fit.
- **`select`**, **`deselect`**: open and close a booking's row.
- **`markOpen`**: sets the open class on the chosen row only; the list is not redrawn, so the row rises in
  smoothly.
- **`startDraft`**: starts a new booking with two guests at the chosen time.
- **`onTable`**: what a tap on a table does: choose it for the booking being placed, open the booking at it,
  or start a new booking there.
- **`stp`**: draws a pair of − and + buttons around a value.
- **`rowHTML`**: one booking's row: time, name, status, guest buttons, table, and the warning when more guests
  need a bigger table.
- **`moreHTML`**: the part of a row that opens: arrival, stay, table, cancel, extra chairs used, and the row's
  history.
- **`draftHTML`**: the row of a new booking: name, guests, arrival, stay, the best tables, and Save.
- **`logHTML`**: the History view: every line of the notebook, newest first; a tap shows the book at that line.
- **`lineHTML`**: one short line per booking, for the Floor view.
- **`boardHTML`**: the Board view: upcoming, seated now, finished.
- **`visibleSecs`**: the sections shown: all, or the chosen one.
- **`timelineHTML`**: the Timeline view: the sheet O itself, one lane per table, one bar per booking.
- **`chairsSVG`**: a small drawing of a table from above with its chairs, the taken ones filled. Inside it,
  **`ch`** draws one chair.
- **`seatTxt`**: "4 seats, room for 1 more".
- **`tablesHTML`**: the Tables view: each section opens and closes; each table shows its chairs, whether it is
  free now, and its bookings of the day.
- **`toggleSec`**: opens or closes one section of the Tables view, by class only.
- **`weekHTML`**: the Week view: seven columns, one per day.
- **`totalsHTML`**: the totals panel: tables, chairs, extra chairs, most guests and guests present at the chosen
  time, per section and for the venue. Inside it, **`row`** writes one section's row.
- **`renderTop`**: the header: the date, the count of bookings and guests, guests present, the time buttons.
- **`renderFocus`**: shows the chosen booking (or the new one) above the views that have no list of rows.
- **`renderMain`**: draws the chosen view. Inside it, **`match`** tells whether a booking matches the search.
- **`sectionBox`**: the frame round a section's tables on the map.
- **`camera`**: moves the map smoothly to a frame (smootherstep, as on the floor page). Inside it, **`ss`** is
  the smootherstep curve and **`step`** draws one frame of the move.
- **`renderMap`**: the map at the chosen time, one column of O: taken, chosen, fitting, dimmed and soon-busy
  tables are marked by class.
- **`render`**: redraws header, view and map, and tells a joined page what changed.
- **`state`**: what the page shows now, for `app.html`: date, time, section, guests present per section and in
  total, which tables are taken and by whom.
- **`emit`**: sends `state` to the page that holds this one, after every change.
- **`openTable`**: opens the booking running at a table now.
- **`tap`**: a table tapped on the joined page's plan, treated as a tap on this page's own map: opens the booking
  there, starts one at a free table, or takes the table being chosen.
- **`embedded`**: true when the page sits inside `app.html`, which draws the plan in its own pane; the page then
  shows no map and asks `app.html` to show its plan when a table is to be chosen.
- **`GROUPS`**, **`groupsHTML`**: the list in three groups, in the order a host needs them: seated now, coming,
  finished, each under a heading with its count of bookings and guests.
- **`setView`**: switches the view, from the tabs on a desk or the list of views on a phone.
- **`measure`**: measures the height of the header and of the phone's bottom bar, so that what sticks below the
  header (group headings, the map) and a row scrolled into view land just under it.
- **`setSection`**, **`setTime`**: choose a section, choose a time. A section is remembered for the next visit,
  except the one the joined page chooses by itself on a phone held sideways.
- **`applyShow`**: applies the three show-or-hide options (chairs, extra chairs, seat counts) as classes.
- **`act`**: what each button on a row does: guests up or down (the law decides whether the change is made or
  waits for a bigger table), move, keep, arrival, stay, choose table, cancel, save, discard.
- **`RO`**: the message shown when someone tries to edit while History shows the past.
- **`day`**: one day back, one day on, or today.
- **`knobs`**: the sizes a person can tune by eye when the page is opened with `?tune=1`: text size, row size,
  list width. Inside the tuner, **`mk`** makes a button, **`json`** collects the settings and **`store`** saves
  them.

### `src/app/shell.html`

The joined page `app.html`: the floor page and the reservation page side by side, and a header with the guests
present per section, at the bar and in total. 1000 px wide or less, the bookings fill the page and the plan opens
over them; on a phone the counts fold under "Present", and upright the plan asks to be turned first.

- **`barSection`**: which section counts as "at the bar": the one marked `"bar": true` in the venue file, or none.
- **`SIDE_BY_SIDE`**: the screen width above which plan and bookings stand side by side (wider than 1000 px).
- **`withClass`**: marks each page, before it loads, as sitting inside `app.html`: the bookings page leaves the
  plan to this page, and the plan shows a "List" button when it fills a phone.
- **`FLOOR_CSS`**: how a taken table and its taken chairs look on the plan.
- **`PAGES`**: the two pages, put in by the build.
- **`$`**: finds an element by its id.
- **`esc`**: makes a name safe to show.
- **`ready`**: waits until a page has loaded and announced itself. Inside it, **`look`** checks once and tries
  again a moment later.
- **`paint`**: after every change in the reservation page: marks the taken tables on the plan and fills as
  many of their chairs as there are guests (regular chairs first, then extra), then writes the header counts.
  Inside it, **`box`** writes one count in the header.
- **`showMap`**: opens or closes the plan over the bookings (narrower screens); a class on the page, nothing redrawn.
- **`sideBySide`**: true when plan and bookings stand side by side.
- **`forward`**, **`WHEEL_LINE_PX`**: one scroll for the whole app, as on any page. The bookings are what runs
  long, so the mouse wheel over the plan or the header moves them too. Ctrl (the browser's zoom), the plan opened
  full screen and the plan's own totals list are left alone. A wheel that counts in lines (Firefox) is turned
  into pixels at 16 px a line.

### `tools/build.mjs`

The build: venue file and sources in, three self-contained pages out (`dist/`).

- **`src`**: reads a source file.
- **`js`**: writes data so that it can sit safely inside a page's script.
- **`fill`**: replaces each placeholder in a source (such as `__VENUE__`) with its content, and stops with an
  error if a placeholder is missing.
- **`FONT_FACES`**: the two typefaces of the design: Instrument Serif (numbers and titles) and IBM Plex Sans
  (text).
- **`fontsStyle`**: puts the typefaces into the page itself, so no font is fetched from the network. Inside it,
  **`face`** writes one typeface.
- **`inlineModule`**: puts an engine into a page as one constant (`Engine`, `FloorEngine`), and refuses an
  engine that imports anything.
- **`buildPages`**: makes `floor.html`, `reservations.html`, `app.html` and the `index.html` that links them.

### `tools/legacy.mjs`

- **`legacyLayout`**: makes the older plan shape (`source/floor-layout.json`) from the venue file. The import
  check uses it to prove the pub's venue file holds everything the original plan held; no page uses it any more.

### `tools/make-venue.mjs`

The one-off importer that made the pub's `venue.json` from the original plan and seat list in `source/`. It
stays so that the origin of every value can be traced. Running it again overwrites edits made since.

- **`parseSeatCounts`**: reads lines such as `500s: 500 2+1, 510 4+1.` into sections and seat counts.
- **`OPEN_QUESTIONS`**: the questions the user has not answered yet, written into the venue file.
- **`OLD_PAIR_MAX_DISTANCE`**, **`oldRuleCombinations`**: the pairs the old code let a party share (same room,
  neither drawn as a stool, centres at most 62 units apart), written out as data so the user can edit them.
- **`FURNITURE`**: the drawn sizes of tables, chairs and benches, as fitted by hand in the original floor page.
- **`makeVenue`**: builds the venue file. Inside it, **`table`** makes one table entry and **`zoneIds`** lists
  the tables of a drawing zone.

### `checks/run.mjs`

Builds the pages and runs twelve checks: schema, import, totals in the data, page loads, chair overlaps, drawn
chairs, totals on the page, options, the mouse wheel on a desk, table numbers on a phone held sideways, the law on random bookings, the law
with extra chairs. Give it another
venue file to check that venue: `node checks/run.mjs path/to/venue.json`. The pub's pages go to `dist/`;
another venue's go to `dist/check/<its id>/`, and the import check, which is about the pub's source files, is
skipped for it.

- **`WIDTHS`**: the screen sizes every page is opened at: 390 px (phone upright), 844 px (phone sideways),
  1100 px and 1440 px.
- **`RANDOM_BOOKINGS`**: how many random bookings, moves and cancellations the law is tried on (3000).
- **`record`**: notes one check's summary and failures.
- **`canon`**: writes JSON with its keys sorted, so two files can be compared value by value.
- **`url`**: the address of a built page.
- **`open`**: opens a page in the browser at one size, noting errors and any attempt to reach the network.
- **`OVERLAP_TOLERANCE`**, **`BENCH_TOLERANCE`**: how much two drawn shapes may share (rounding), and how far
  a bench cushion may press into a wall face.
- **`CONTROLS`**: the buttons and fields that must be wholly in view on every page; one cut off at the side by
  the window or a scrolling strip fails the page check. Inside that check, **`seen`** tells whether an element
  is shown at all.
- **`shapes`**: the overlap check reads the plan back from the drawn page, not from the floor engine: every seat
  rectangle with its turn and every table top. Inside it, **`num`** reads one number of a drawn shape. The
  measuring is in `checks/geometry.mjs`.
- **`rect`**, **`tag`**, **`wallGap`**: a fixed body (bar, pier) as a rectangle, a chair's name in messages, and
  how far a shape is from the nearest wall face (negative when it crosses it).
- **`WHEEL_STEPS`**, **`WHEEL_PX`**, **`WHEEL_GAP_MS`**, **`WHEEL_AT`**: the `scroll-wheel` check turns the
  mouse wheel 25 notches of 300 px, over the left and over the right of each page at 1100 and 1440 px. The page
  must move when there is more below, and its last item must come into view whole. Inside it, **`last`** finds
  that item (on the plan the lowest table, inside the plan's frame; on the bookings the last booking row) and
  **`inView`** tells whether a box lies wholly inside another.
- **`READABLE_PX`**: the smallest table number allowed on the opening view of a phone held sideways, 17 px:
  Apple's default size for body text. The `floor-numbers` check measures every number not dimmed on
  `floor.html` and on the plan of `app.html` at 844 × 390 px, in the section each opens on and in every other
  section; inside it, **`choose`** shows a section as a person would on that page, and **`measure`** reads each
  number's size on screen (its size in plan units times the plan's scale).
- **`LAW_MIX`**, **`LAW_STAY`**: the shares of books, moves, cancellations, undos and combinations in the random
  law check, and how long a test party stays.
- **`singleStool`**: true for a one-seat bar stool, which has no chairs to count.
- **`nodes`**: how many elements the plan has, before and after the options are used (it must not change).
- **`rnd`**, **`pick`**: the random draws of the law check, repeatable from a fixed seed. The steps go through
  the page's own `commit`, `cancelRes` and `undoLast`; the check then recounts O and the law itself, from the
  venue file alone. Inside it, **`m`** turns a clock time into minutes, **`comboKey`** writes a set of tables as
  sorted text, and **`most`** is the largest party a table or combination may take.
- **`report`**: prints one line per check. A failure listed in `checks/known-failures.json` shows as KNOWN (an
  entry that names a venue counts only for that venue's run); inside it, **`isKnown`** looks one up.

### `checks/geometry.mjs`

The overlap check's own geometry, written apart from the floor engine so that the check does not grade its own
homework. Rectangles may be turned; circles are table tops.

- **`corners`**: the four corners of a turned rectangle.
- **`overlapDepth`**: how deep two convex shapes given by their corners overlap (zero or less when apart): the
  smallest overlap of their shadows on the directions across their edges, since two convex shapes that do not
  overlap always leave a gap in some shadow. Inside it, **`proj`** casts the corners' shadow on one direction.
- **`pointRect`**: the distance from a point to a turned rectangle, 0 inside.
- **`pointSeg`**: the distance from a point to a straight piece of wall.
- **`rectSeg`**: the distance from a turned rectangle to a piece of wall.
- **`shapesOverlap`**: how deep any two shapes (rectangle or circle) overlap. Inside it, **`circ`** tells a circle.
- **`shapeSeg`**: the distance from any shape to a piece of wall.

### `checks/reservations.mjs`

Drives the reservation page and the joined page like a person: every view at every width, the totals panel at
every time, a booking, a move, two undos, history, the safety checks, and the joined page's marks and counts.
Like `checks/run.mjs` it takes another venue file: `node checks/reservations.mjs path/to/venue.json`. The safety
checks: a hostile guest name stays text; two tabs cannot lose or double-book each other's bookings; a stored
notebook that breaks the law is kept and named in a warning; after midnight the evening keeps its date.

- **`record`**: notes one check's summary and failures.
- **`open`**: opens a page at one size, with motion switched off.
- **`view`**: chooses a view as a person would: the tab on a desk, the list of views on a phone (whose options
  are first opened with "Options").
- **`overflow`**: how far the page sticks out sideways, if at all.
- **`read`**: reads the numbers of the totals panel.
- **`fail`**: notes one failure.
- **`HOSTILE_NAME`**, **`MIDNIGHT_PAST`**: the guest name that would run as script if shown as HTML, and how
  many minutes after midnight the working-day check is run.
- **`SESSION`**: the table the booking session uses, chosen from the venue: the first drawn table with a seat
  count, at least two chairs and an extra chair, where a party one too big for it still has another place to go.
  Inside its choice, **`big`** is a table's largest party.
- **`p`**: makes one test booking (in the safety checks and the demo check).
- **`busyAt`**: the joined-page check sets a time and finds a drawn table that is taken then.

### `checks/shots.mjs`

Takes screenshots of every page at every check width into `shots/`, for a person to look at. It has no
functions of its own.

### `checks/docs.mjs`

Checks this guide and the venue how-to against the code.

- **`CODE_FILES`**: the files this guide must have a section for.
- **`DEFINITION`**: what counts as a function in the code.
- **`read`**: reads a file of the project.
- **`esc`**: makes a name safe to search for.
- **`record`**: notes one check's summary and failures.

---

## Part 4. What is not settled

The venue file marks every value the user has not confirmed: `unconfirmed` lists them, `openQuestions` holds
the questions, and tables carry flags (`seatsUnknown`, `notOnPlan`, `numberInferred`, `shapeUnconfirmed`).
Until the user answers, the pages show these values as they are, and nothing in this guide should be read as
settling them:

- whether wall sides get a bench or chairs (the venue file says bench for now);
- how table 210 (6 seats) is arranged;
- whether 540, 550 and 240 are several tables pushed together;
- what 180 and 190 by the bar are, and their seats; the seats of the outside tables, and 20 outside numbers
  read from the row pattern;
- whether 520, 410, 260 and 670 are small round two-seaters (drawn so for now);
- where 215 stands: it is counted in the totals but not drawn;
- whether the sections are the hundreds (500s, 400s and so on) and where 270–290, 360–370 and 400 belong;
- how long past bookings are kept;
- which tables may be combined: the 24 pairs in the venue file come from a distance rule in the old code;
- the smallest party a table takes: the engine uses 1 for every table unless the venue file says otherwise,
  where the original brief wrote the law as `c·u ≤ n`;
- the colour templates: five of the six old templates were removed, leaving the one that follows the design.
