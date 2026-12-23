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
   (all the data)            (the build)      dist/reservations.html  (the bookings, with the plan built in)
                                              dist/app.html           (the same page, titled with the venue's name)
                                              dist/index.html         (the front page: what the app does and how it works)
```

- **The venue file** `venues/pub/venue.json` holds everything about one venue: the drawing (walls, rooms,
  bar), the tables with their places and seats, the sections, the opening hours, the allowed combinations, and
  the values not yet confirmed. `schema/venue.schema.json` describes what such a file must look like.
- **Two engines** do the thinking and know nothing about any one venue:
  `src/engine/engine.mjs` (the reservation engine: the sheet O, the law, suggestions, guests present) and
  `src/floor/engine.mjs` (the floor engine: where each chair and bench is drawn).
- **Two pages** draw what the engines return: `src/floor/floor.html` (the plan alone, for a wall screen) and
  `src/reservations/` (`core.js` and `app.html`: the bookings with their own plan). `reservations.html` and
  `app.html` are built from the same page and differ only in their title; nothing is glued side by side.
- **The front page** `src/home/home.html` explains the app to somebody who has never seen it. Its plan, its sample
  evening, its totals and its log lines are worked out by the same two engines from the venue file; it stores nothing.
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

Nothing lies on top of the plan: the floor page's table card is a strip under the section buttons and its
totals open in the page above the plan (on a phone held sideways they are their own view, opened and closed by
Totals). Choosing a table for a booking on a phone held sideways opens the full-screen plan on the section of the
best table, with "Tap a highlighted table for …" and Cancel in the top row; "Key" there shows what the colours mean.

### How to use: the tour

"How to use" (a "?" on a phone) plays a tour of the bookings page over the real page, one element at a time: the
page dims except that element, which a red edge marks, and a short text sits beside it, never on it. The light
glides between elements on the same smootherstep as the camera (0.75 s) and the words rise in. Then a ghost
pointer (an arrow on a desk, a soft touch dot on a phone) glides to what the step will click, on a slightly bowed
path, slow at both ends, and a dashed red frame marks it; the words end with what Next will do. Press Next and the
pointer clicks: it dips to 0.8 of its size and back while one ring spreads from its tip, the frame turns solid
and lit, the real page acts, the pointer drifts down and to the left and fades so the result is not under it, and
the light and the words move to what changed ("Step 9 of 14: clicked Save booking"). The next Next goes to the
next step. On the time step the pointer drags the slider, and the clock runs along with it. In order it chooses a
section, moves the clock, opens New booking for a sample party, opens the table choice, takes a table, saves, adds
a guest, undoes, opens Timeline and hides the chairs. Back returns the page to how it was before the previous
step and plays that step again. While the tour runs
nothing is written to storage, and at the end the page is put back as it was, so the sample booking is gone. Skip,
Esc, and the arrow keys work on every step. On the first visit the page asks once, in a small panel in the lower left
corner that dims nothing and blocks nothing: "Show me how" starts the tour, "Skip, go to the page" (or Esc, or a
press anywhere else on the page, which still does what it does) closes it. The answer is kept in the browser for
this venue, so it is not asked again; adding `?tour=reset` to the address forgets it, to see the question again, and `?tour=off` opens the page
without the question (for a wall screen); How to use plays the tour at any time, and until it has been seen
the button carries a small dot. With reduced motion the light jumps and nothing rises in.

The steps are data, so the same steps are a test: `checks/tutorial.mjs` plays them at every check size and fails
when an element the tour points at is missing, hidden, off screen or covered, when its words cover a table of the
plan, or when what a step does does not follow.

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
- **`SUGGEST_ORDER`**: how suggestions are ranked, most important first: a single table before a combination, no
  extra chairs before extra chairs, the fewest empty seats, a table the party already sits at, then the venue's
  combination priority, its section order and the table number.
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
  read (about 5 px for the pub). On a phone held sideways the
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
- **`pick`**: selects a table and opens its card, a strip under the section buttons (never over the plan): shape,
  section, chairs, extra chairs, bench seats, flags. On a desk the strip grows the buttons' sticky row; if the
  picked table would end up under it, the page moves by what it grew.
- **`CARD_CLEAR`**: the room, in pixels, kept between the card strip and a picked table under it.
- **`FLOOR`**: what the page drew and counted, handed to the checks.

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
  key per venue; **`Store.key`** makes the key, **`Store.get`** reads, **`Store.set`** writes. The server copy
  (`backend/`) puts its own three in their place and marks them `Store.shared`, the server's notebook being
  the one that counts.
- **`LOG`**: the notebook, the list of every line written.
- **`LOG_KEY`**: the name the notebook is stored under.
- **`save`**, **`load`**: write the notebook to storage and read it back.
- **`resync`**: throws away what this page holds and takes the server's notebook as it stands.
- **`sync`**: before every change, reads the stored notebook and takes it if it is longer than this page's (with a server: if it has changed at all), so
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
- **`extras`**: keeps the two optional fields, arrived and note, only when they say something.
- **`cancelRes`**: cancels a booking (writes a "cancelled" line).
- **`noShows`**: the bookings of a day marked as never come and not undone.
- **`statusOf`**: upcoming, seated now, or finished, by the working day.
- **`lateMinutes`**: minutes since the arrival time of a booking of the running day.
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
- **`fitsFor`**: the tables that fit a booking, in the engine's order: a single table before a combination,
  then no extra chairs, then the fewest empty seats; a table the party already sits at wins a tie.
- **`diff`**: what a change changed, in words: "guests 4 → 6, table 210 → 240".
- **`applyChange`**: makes one change to a live booking (guests, table, time or stay) as one "moved" line, if
  the law allows it.
- **`target`**: the booking a table is being chosen for: the new one, or the one being moved.
- **`whyNot`**: the law's first reason, in words, when a tapped table does not fit.
- **`select`**, **`deselect`**: open and close a booking's row.
- **`markOpen`**: sets the open class on the chosen row only; the list is not redrawn, so the row rises in
  smoothly.
- **`startDraft`**: starts a new booking with two guests at the chosen time, or with the values handed in.
- **`onTable`**: what a tap on a table does: choose it for the booking being placed, open the booking at it,
  or start a new booking there.
- **`stp`**: draws a pair of − and + buttons around a value.
- **`rowHTML`**: one booking's row: time, name, status, guest buttons, table, and the warning when more guests
  need a bigger table.
- **`moreHTML`**: the part of a row that opens: arrival by hour and minutes, stay, the other tables that fit,
  extra chairs used, the row's history and Cancel. It is made when the row is opened.
- **`draftHTML`**: the form of a new booking: name, one row of guest buttons (1 to 8, then − and +), arrival,
  stay, the best tables, Seat now as walk-in, Discard and Save.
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
- **`render`**: redraws header, view and map, and announces what changed.
- **`renderHere`**: the strip over the plan: "Guests here at 19:30", then All and one box per section with its
  guests at that time (sums over the guest matrix, as in Totals). A box chooses the section; the camera flies there.
- **`pickOnMap`**: choosing a table on a phone: the plan fills the screen on the section of the best table.
- **`flashClock`**: when the clock moves by itself (a booking or a new one opened at its own time), the clock
  glows once, so the jump is seen.
- **`state`**: what the page shows now: date, time, section, guests present per section and in total, which
  tables are taken and by whom, whether a table is being chosen and which fit. The checks read it.
- **`emit`**: sends `state` as an event after every change.
- **`openTable`**: opens the booking running at a table now.
- **`tap`**: what a tap on a table of the plan does, for the tour and the checks: opens the booking there, starts
  one at a free table, or takes the table being chosen.
- **`layout`**: which of the three layouts is on: desk, phone upright or phone sideways.
- **`q1`**: finds the first element that matches a selector.
- **`openOpts`**, **`mapOpen`**: open or close the options fold and the full-screen plan, for the tour.
- **`TOUR_SAMPLE`**, **`TOUR_N`**, **`TOUR_PAD`**, **`TOUR_GAP`**, **`TOUR_EDGE`**: the tour's invented party
  (3 guests), the light's margin round an element, and the gap to the words and to the screen edge.
- **`GHOST_MS`**, **`GHOST_BULGE`**, **`PRESS_MS`**, **`HOLD_MS`**, **`AWAY_PX`**, **`AWAY_MS`**, **`THUMB_PX`**:
  the pointer's glide (1.1 s) and how far its path bows aside (9 % of the way), the press (0.45 s), the pause on
  what it clicked (0.55 s), its drift away after a click (150 px left, 120 px down, over 1.2 s), and half the width
  of the slider's knob, to aim at it.
- **`STEPS`**: the tour's steps, as data: what each points at, its words, what it opens first, what the pointer
  clicks (hit) and how to name it (what), what the click does (act), the words after it (result), and what must
  follow (expect).
- **`tourSec`**: the section the tour chooses: the first with a bookable table on the plan.
- **`tourRid`**: the sample booking, once saved.
- **`rowOf`**: the row of a booking in the list.
- **`freeSlot`**: the first time from the clock on where the sample party finds a table.
- **`slide`**: moves the time slider as a hand would.
- **`wait`**: waits a while; in the checks' fast mode only until the next frame is drawn.
- **`ss`**: smootherstep, s = 6u⁵ − 15u⁴ + 10u³: speed and acceleration are zero at both ends of every glide.
- **`txt`**: reads words that may depend on the layout.
- **`gone`**: true when the person moved on (Next, Back, Skip) while a step was still moving, so it stops.
- **`secName`**: a section's name, for the words.
- **`slotX`**: where on screen the slider's knob sits at a given time.
- **`PAST`**, **`verb`**: whether the pointer clicks, drags or chooses (a list), and the same in the past tense.
- **`caption`**: writes a step's words, before the click or after it, and makes them rise in.
- **`overlap`**: the area two boxes share.
- **`placeCap`**: places the words: among the places on screen near the element, the one that covers the
  element least, then the plan least, then lies nearest. Inside it, **`cx`** and **`cy`** keep the words on
  screen, **`box`** turns a frame into edges and **`cost`** scores a place.
- **`planBox`**: where the plan is on screen, when it is shown.
- **`spotTo`**: glides the light to an element, and to what the pointer will click when that lies outside it, on
  smootherstep. Inside it, **`put`** sets the light's frame and **`step`** draws one frame of the glide.
- **`glide`**: moves the pointer to a point on a path bowed aside by `GHOST_BULGE` of its length, the bow largest
  halfway (4e(1 − e), e the eased time). Inside it, **`put`** places the pointer and **`step`** draws one frame.
- **`ghostTo`**: shows the pointer (an arrow, or a touch dot on a phone) and glides it to a point.
- **`press`**: the pointer's click: the dip and the ring.
- **`ghostAway`**: after a click, the pointer drifts down-left and fades.
- **`markOn`**: the red frame on what the pointer is about to click (dashed) or has clicked (solid, lit).
- **`aimOf`**: where the pointer goes: the middle of what the step clicks; for the slider, its knob and then the new
  time; with nothing to click, the element's lower right corner.
- **`into`**: scrolls an element to the middle of the screen.
- **`snap`**, **`restoreSnap`**: a copy of the book and the page's settings, and putting one back, for Back and for
  the end of the tour.
- **`tourGo`**: the first half of a step: what it needs opens, the light and the words move there, and the pointer
  glides to what the step will click and waits. A step with nothing to click checks its result here.
- **`tourClick`**: the second half, on Next: the pointer presses (or drags the slider), the page acts, the pointer
  drifts away, the light and the words move to what changed, and the step's expected result is checked.
- **`tourNext`**: what Next and the right arrow key do: click, or go to the next step, or end on Done.
- **`tourBack`**: what Back and the left arrow key do: the page returns to before the previous step, which plays again.
- **`tourStart`**: starts the tour: remembers the page, stops all writing to storage, opens the list.
- **`tourRestore`**: puts back the book and the page as they were before the tour.
- **`welcome`**: shows or hides the first visit's panel, the tour or straight to the page.
- **`welcomeAnswer`**: keeps the answer, so the panel is not shown again, closes it, and starts the tour if asked.
- **`TOUR.hurry`**: for the checks: plays the rest of a running tour without motion.
- **`tourEnd`**: ends the tour (Done, Skip or Esc), puts everything back and lets storage be written again.
- **`GROUPS`**, **`groupsHTML`**: the list in three groups, in the order a host needs them: seated now, coming,
  finished, each under a heading with its count of bookings and guests.
- **`setView`**: switches the view, from the tabs on a desk or the list of views on a phone.
- **`measure`**: measures the height of the header and of the phone's bottom bar, so that what sticks below the
  header (group headings, the map) and a row scrolled into view land just under it.
- **`setSection`**, **`setTime`**: choose a section, choose a time. A section is remembered for the next visit,
  except one chosen by the page itself.
- **`applyShow`**: applies the three show-or-hide options (chairs, extra chairs, seat counts) as classes.
- **`act`**: what each button on a row does: guests up or down (the law decides whether the change is made or
  waits for a bigger table), move, keep, arrival, stay, choose table, cancel, save, discard.
- **`RO`**: the message shown when someone tries to edit while History shows the past.
- **`day`**: one day back, one day on, or today.
- **`knobs`**: the sizes a person can tune by eye when the page is opened with `?tune=1`: text size, row size,
  list width. Inside the tuner, **`mk`** makes a button, **`json`** collects the settings and **`store`** saves
  them.

Words, counts and the form of a booking:

- **`many`**: a number with its word, singular for one: "1 booking", "2 bookings".
- **`tallied`**: the same, with the number marked so that `tally` can count it up or down.
- **`sum`**: the guests of a list of bookings added up.
- **`choosing`**: whom a tap on a green table serves now: the booking being moved, the new one, or nobody.
- **`lookAt`**: turns the page to a booking's day and, if the clock is outside its stay, to its arrival.
- **`setAside`**: keeps a named, unfinished new booking when something else is opened.
- **`newBooking`**: brings the kept booking back, or starts a fresh one.
- **`chip`**: one choice as a button, marked when it is the chosen one.
- **`arrivalHTML`**: the arrival as hour buttons and minute buttons; a full hour is pale.
- **`inHour`**: the slot with the same minutes in another hour.
- **`stayHTML`**: the − and + for the length of the stay.
- **`tablesFor`**: the best tables as buttons; the one taken for the party is marked.
- **`cut`**: splits a piece of the form into its controls, so that each rises in its turn.
- **`more`**: wraps those controls and numbers them for the rise.
- **`draftMsg`**: the line under the form: ready to save, or what is still missing.
- **`scrollbarWidth`**: measures how wide a scrollbar is, so that its room is kept free while the page has none.
- **`measureBars`**: measures the header and the bar at the lower edge of a phone, so that the page leaves room for them.
- **`book`**: saves the form as a booking, says so, and opens its row.
- **`seatNow`**: books the party for the present time without a name, as a walk-in.
- **`shorter`**: the longest stay shorter than the one asked for, at least an hour, that still finds a table.
- **`offersHTML`**: when nothing fits, the buttons for the next free time and for a shorter stay.
- **`otherDays`**: the search results found on other days than the one shown.
- **`paceHTML`**: the arrivals strip: guests arriving in each quarter-hour of the next two hours.
- **`stateText`**: the words under a name: due, late by so many minutes, seated, finished.
- **`actsHTML`**: the buttons on a row: arrived, no-show, guests left.
- **`btn`**: one of those buttons, with a spoken name that says whose it is.
- **`noteHTML`**: the field for a note about the visit.
- **`evText`**: one event of the history in words.
- **`undo`**: takes back the last change, says which one and shows it.

Making a change visible (all of it off when the device asks for reduced motion):

- **`still`**: whether motion is off now.
- **`news`**: the event made since the last drawing, also one from another tab.
- **`keyOf`**: the name under which a row is found again after a redraw.
- **`movers`**: the rows that may glide.
- **`places`**: where each of them stands, and what it says, before a redraw.
- **`view_`**: the view and day now drawn; rows only glide within one.
- **`words`**: the time, guests and table that a row shows.
- **`flow`**: lets rows glide from their old place to the new one and lights what changed.
- **`near`**: whether a row is close enough to the screen to be worth moving.
- **`lit`**: a short highlight on one element.
- **`tally`**: counts numbers from the old value to the new one.
- **`showOnPlan`**: after a change, lets the tables swell and the chairs fill in turn.
- **`on`**: whether a booking is running at the time on the clock, so the plan can show it.
- **`mid`**: the middle of a set of tables, where a moving party starts or ends.
- **`travel`**: the number of guests moving across the plan from the old table to the new one.
- **`focusKey`**: remembers which button had the keyboard's focus.
- **`refocus`**: gives it back after a redraw.

### `src/home/home.html`

The front page, `index.html`. It draws the plan twice: at the top with a clock, and beside the six steps of a booking.

- **`$`**: finds an element of the page by its id. **`count`**: writes a number with its word, "1 guest", "2 guests".
- **`hm`**: a slot as a time of day. **`slotAt`**: the slot at a given part of the opening hours. **`span`**: a booking's
  time in words, "19:30 to 21:30".
- **`suggest`**: the reservation engine's suggestions, kept to tables that are drawn on the plan.
- **`sampleEvening`**: makes the invented evening. It first finds a table for the caller of the story, if possible one
  where a further guest needs an extra chair, then seats the other parties by the engine's suggestions.
- **`makePlan`**: draws a plan and gives it three abilities: **`fly`** moves the camera to a frame, **`show`** marks the
  taken tables and fills as many chairs as there are guests, **`trim`** takes away tables that the edge would cut.
  Inside it, **`view`** writes the camera's frame to the picture, and **`frame`** is one picture of the flight.
- **`box`**: the edges of a set of tables with their chairs. **`frame`** (the one outside `makePlan`): the same with a
  margin, as a camera frame.
- **`sectionOf`**: the section of a table. **`tablesOf`**: the drawn tables of a section that have a seat count.
- **`readable`**: the frame for a phone: a section whose table numbers are large enough to read, or else a close-up of one
  table and its neighbours. Inside it, **`px`** is the size of a table number in a frame, and **`keep`** holds the
  close-up inside the house.
- **`setTime`**: sets the clock of the opening plan, and with it the plan and the counts. **`describe`**: says who has the
  chosen table. **`say`**: one booking in words. **`pick`**: chooses a table, or lets it go. **`play`**: lets the evening
  run, or stops it; **`tick`** is one picture of it.
- **`booked`**: the sample evening with the caller's booking in it.
- **`STEPS`**: the six steps: their words, and what the plan and the slip under it show.
- **`setStep`**: brings up one step. **`follow`**: finds the step being read from the scroll position. **`wholePx`**: how
  large a table number is when the story's plan shows the whole house.
- **`row`**: one row of the table of totals.
- **`drawOne`**: writes the example entry of the venue file and draws its table with the floor engine. **`plain`**: makes a
  drawn table a mere picture, not a button.
- **`fit`**: chooses the frames for the size of the screen, and says in words what part of the house is shown.

### `tools/build.mjs`

The build: venue file and sources in, the front page and three app pages out, each self-contained (`dist/`).

- **`src`**: reads a source file.
- **`js`**: writes data so that it can sit safely inside a page's script.
- **`fill`**: replaces each placeholder in a source (such as `__VENUE__`) with its content, and stops with an
  error if a placeholder is missing.
- **`FONT_FACES`**: the two typefaces of the design: Instrument Serif (numbers and titles) and IBM Plex Sans
  (text).
- **`fontsStyle`**: puts the typefaces into the page itself, so no font is fetched from the network. Inside it,
  **`face`** writes one typeface.
- **`REPO`**: where the guide is read; the front page links to its files there.
- **`inlineModule`**: puts an engine into a page as one constant (`Engine`, `FloorEngine`), and refuses an
  engine that imports anything.
- **`buildPages`**: makes `floor.html`, `reservations.html`, `app.html` and the front page `index.html`.
  `reservations.html` and `app.html` are the same page; `app.html` carries the venue's name as its title. Inside
  it, **`bookings`** writes that page with a given title.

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
- **`still`**: the floor-numbers check waits until the plan's camera has landed (its view unchanged for `STILL_FRAMES` frames) before it measures, so a slow machine does not catch it in flight.
- **`tick`** (inside `still`): reads the plan's view once a frame and counts how many frames in a row it stayed the same.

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

Drives the reservation page like a person: every view at every width, the totals panel at every time, a
booking, a move, two undos, history, the safety checks, and on `app.html` the plan's marks and the counts per
section at every second time of the day.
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
- **`busyAt`**: the `app.html` check sets a time and finds a drawn table that is taken then.
- **`one`**: books a single guest, so that every view can be read for a wrong plural.
- **`wide`**: the scrollbar's width, where the header ends and where the content's edges stand, and whether the page is long.
- **`x`**: one edge of one element, in whole pixels.
- **`fresh`**: empties the book and sets the page to the present time, before each case of the evening check.
- **`book`**: books the first table that fits, through the page's own save.
- **`stateOf`**: the words under the name in one row, read by the evening check.

### `checks/tutorial.mjs`

Plays the tour as a test, in its fast mode (no motion), on `app.html` and `reservations.html` at 1440, 1100, 390
and 844 px wide, by pressing Next as a person would. Where the pointer waits, the element under its tip must be the
one it is about to click. Before and after each click, the element the tour points at must have a size, be shown,
have its middle on screen and have nothing on top of it (the tour's own words included); on a desk the words must
cover no table of the plan; the step's own expected result must follow; and after the tour the browser's storage
must be as it was. Back is tried once: after the sample booking is saved, Back must take the booking out of the list
again and return to Save, waiting for its click. Inside that test, **`rows`** counts the bookings in the list. Then it checks the faults the user saw: the floor page's table card and totals cover no table,
and choosing a table on a phone held sideways opens the section of the best table with the instruction on top.

- **`record`**: notes one check's summary and failures.
- **`open`**: opens a page at one size, with motion switched off and the network shut.
- **`probe`**: puts into the page the test of whether an element can be seen and used, and whether the pointer's
  tip lies on what it is about to click. Inside it, **`name`** names an element in a failure message.
- **`stored`**: the browser's storage as text, to compare before and after the tour.

The check `welcome` opens each page at each size as a first visitor, four times. The panel must show with both
buttons usable and no sideways overflow. Skip, Esc and a press elsewhere must each close it and leave nothing where it
was, and a booking must then go through New booking and Save booking. "Show me how" must start the tour, which Next
then takes to its end, and How to use must start it again. After a reload the panel must not come back. Inside it, **`bad`** notes one failure of that visit.

### `checks/home.mjs`

Checks the front page as a visitor meets it: every link, the plan against the sample bookings, the law, each step of the
story reached by scrolling, the totals against the venue file, the wheel, and that reduced motion stops all motion.

- **`record`**: notes one check's summary and failures.
- **`open`**: opens the front page at a given size, with motion off unless asked otherwise.
- **`n`**, **`b`**, **`v`**: small helpers inside the page: the number of chairs drawn, a button of the example, the
  camera's frame.

### `checks/visitor.mjs`

The checks open the pages with `?tour=off`, the link that never offers the tour, so the first visit's panel does not
lie over what they test. Writing the stored answer before the page runs was tried and made the two-tab check flaky:
the second tab sometimes read the browser's storage before the first tab's write had reached it.
`checks/tutorial.mjs` opens the pages as a first visitor on purpose, to test the panel.

- **`returning`**: makes every page the checks open get `?tour=off`; keeps the plain way to open a context as
  `firstVisit`. Inside it, **`off`** adds the query to an address and **`wrap`** makes a page's `goto` use it.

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

### `backend/connect.mjs`

- **`connect`**: adds the server store, the "Test system" label and the waiting cover to a built bookings page.
- **`start`**: runs in the browser: waits for the server's notebook, fills an empty one with the demo bookings, then opens the page.
- **`once`**: replaces one spot of the page and stops the build if that spot is missing or doubled.

### `backend/adapter/store.mjs`

- **`remoteStore`**: the server version of `Store`: the same `key`, `get` and `set`, with the notebook kept on the server.
- **`call`**: one request to the server; an ended sign-in counts as "signed out".
- **`view`**: the notebook as the page sees it: accepted lines, then lines still on their way.
- **`key`**: the name each thing is stored under.
- **`readNew`**: reads the lines the page does not have yet.
- **`pull`**: the same, one reading at a time.
- **`pullQuietly`**: the same, without complaint when the network is gone.
- **`send`**: sends waiting changes one by one.
- **`message`**: a change in the form the server wants.
- **`refused`**: takes back a change the server rejected and tells the page.
- **`listen`**: keeps the live connection that says "something changed".
- **`signedOut`**: stops and tells the page that the sign-in has ended.
- **`changed`**: tells the page that the notebook changed.
- **`tell`**: raises an event the page can react to.
- **`reload`**: loads the page again.
- **`wait`**: pauses for some milliseconds.
- **`ridOf`**: which booking a line is about.
- **`newOp`**: a fresh id for one change, so that sending it twice counts once.

### `backend/src/index.mjs`

- **`route`**: finds out who asks and whether they may, then hands the request on.
- **`publicRoute`**: the two things that need no staff sign-in: a guest's private link and the (switched off) booking form.

### `backend/src/auth.mjs`

- **`signedIn`**: checks the sign-in token and returns the address, or refuses.
- **`member`**: looks the address up among the venue's members and checks the role.
- **`keysOf`**: fetches Cloudflare's public keys used to check tokens.

### `backend/src/bookings.mjs`

- **`append`**: adds one line to the notebook if the law allows it.
- **`decide`**: says whether a change is allowed now.
- **`statements`**: everything one change writes, as one indivisible step.
- **`readLog`**: the lines after a given number, with names filled in.
- **`clock`**: today's date and time slot at the venue.
- **`dayQuery`**: asks for one day's live bookings.
- **`asLive`**: turns them into the form the engine reads.
- **`asBooking`**: one database row as a booking.
- **`nameless`**: a booking without its name.
- **`same`**: whether two things are identical.
- **`named`**: puts names back into a line.
- **`sql`**: prepares one database command.

### `backend/src/guests.mjs`

- **`record`**: everything stored about one guest, and why.
- **`erase`**: deletes a name; a booking still to come is cancelled with it.
- **`eraseOld`**: the daily deletion of old names.
- **`makeLink`**: makes a guest's private link.
- **`linkStatements`**: the database commands for such a link.
- **`guestOf`**: which booking a link opens.
- **`adminEntry`**: one line in the second notebook, about names and access.
- **`hex`**: bytes written as text.
- **`fingerprint`**: the one-way fingerprint of a link's secret.

### `backend/src/public.mjs`

- **`bookPublic`**: a guest's own booking, when that form is switched on.
- **`human`**: asks Cloudflare whether the sender is a person.

### `backend/src/staff.mjs`

- **`list`**: who may sign in.
- **`add`**: adds a member.
- **`change`**: changes a role or removes a member, never the last owner.

### `backend/src/validate.mjs`

- **`note`**: cleans and checks an optional note of at most 140 characters.
- **`change`**: reads a change sent by a screen, allowed fields only.
- **`booking`**: reads one booking, the name kept apart.
- **`id`**: checks an id.
- **`whole`**: checks a whole number.
- **`date`**: checks a calendar date.
- **`name`**: cleans and checks a name.
- **`email`**: checks an address.
- **`role`**: checks a role.
- **`bad`**: refuses a field.

### `backend/src/http.mjs`

- **`json`**: an answer with the security headers.
- **`refuse`**: an answer that says no, and why.
- **`checkOrigin`**: refuses changes sent by other websites.
- **`readJson`**: reads a request body up to 8 kB.
- **`limit`**: counts requests per minute.

### `backend/src/doorbell.mjs`

- **`doorbell`**: finds the venue's doorbell, the object that tells open screens "changed".
- **`ring`**: rings it; a failure only delays the screens.

### `backend/src/errors.mjs`

- **`newRef`**: a short reference number for a refused request.
- **`routeOf`**: the request's path with everything personal removed.
- **`note`**: writes one line about a refused or failed request, a few a minute at most.
- **`forget`**: deletes lines older than 30 days.

### `backend/src/backup.mjs`

- **`backup`**: the whole book of one venue as one file, for the owner.

### `backend/restore.mjs`

- **`restoreSql`**: turns a backup file into database commands.
- **`literal`**: writes one value safely into such a command.

### `backend/release.mjs`

- **`refusal`**: says why a commit may not go online: not on main, or checks not green.
- **`ask`**: one question to GitHub.
- **`deployConfig`**: adds the database id and the address switch to the configuration.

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
