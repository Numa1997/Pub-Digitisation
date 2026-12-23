# Bookings on Cloudflare

This page says what it takes to run the bookings on Cloudflare, so that several screens see the same book. Cloudflare is a company that runs websites and small server programs for you. Prices and limits were read on 23 December 2026. Times are Berlin time.

Each statement of fact carries a link, a file or a command. The links were read through Cloudflare's documentation search on that day and could not be opened from the computer this page was written on. **Inference** marks a conclusion drawn from facts, **Opinion** marks a recommendation.

## In half a page

**Where it stands.** The server program and the server version of the bookings pages are written and tested on a developer's computer (folder `backend/`, command `npm test`). A test system is online on the owner's Cloudflare account, behind a sign-in for one person, with invented names only. The published pages on GitHub still keep their bookings in each browser.

**What changes for the staff.** They open one address and sign in with a one-time code sent to their e-mail. A booking made on one screen appears on the others. If two people take the same table at once, the second is told why the booking was not saved. The pages need the internet, which the GitHub pages do not once they are open.

**What it costs.** Expected nothing a month on the free plan for one pub (Inference, see part 3). The paid plan is 5 US dollars a month. An own web address costs extra once a year.

**What the owner decides.** Whether to go online at all, the plan, the web address, who may sign in with which role, how many days names are kept, and whether guests may book themselves.

**What comes first.** A test system that only one person can reach, filled with invented names. Real guests come only after the legal points in part 5 are confirmed.

## 1. Designs

Three designs were compared.

**A. The server program and a database, screens ask every few seconds.** The server program is called a *Worker*. The database is *D1*, Cloudflare's SQL database, where SQL is the usual language for asking a database questions. It is the simplest design. Its weak point is that asking uses up free requests. Five screens asking every 5 seconds for 14 hours make 50,400 requests a day out of 100,000, shared by the whole account (Inference, arithmetic).

**B. One *Durable Object* per pub holds everything.** A Durable Object is a small program with its own storage that exists once. It pushes changes to the screens. It needs its own backup and restore code.

**C. Built, and recommended (Opinion).** D1 is the only place the book is kept. A very small Durable Object per pub, the *doorbell*, tells open screens "something changed", and they read the database. Screens also ask every 60 seconds, so a broken doorbell costs a delay and never a booking. The strongest argument against it is that it has two moving parts where B has one. Cloudflare itself advises a Durable Object when code must decide on what it just read ([D1 guidance](https://developers.cloudflare.com/d1/best-practices/query-d1/)).

**Why two screens cannot double-book.** Every occupied table and quarter hour is one row in a table called `claims`, and the database allows only one such row (`backend/migrations/0001_event_log.sql`). The row is written together with the booking in one step, which either happens completely or not at all ([D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/)). The second screen loses and is told the reason.

## 2. Security

*Cloudflare Access* is a sign-in wall. It is attached to the Worker itself, so every address the Worker ever has is behind it ([Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)). The Worker checks the signed pass that Access adds a second time, before every page, file and request, and refuses everybody while that check is not set up (`backend/src/auth.mjs`). No switch in the code skips it.

| Threat | Countermeasure |
| --- | --- |
| A stranger reads or changes bookings | Access in front, and the second check in the Worker |
| A removed member keeps working | Membership is read on every request |
| Somebody does more than their role allows | Every route names the role it needs (`backend/src/index.mjs`, `auth.mjs`) |
| Another website sends requests for a signed-in person | The Worker checks where a change comes from |
| Oversized or odd input | Only named fields are read, at most 8 kB (`http.mjs`, `validate.mjs`) |
| Robots on a public booking form | The form is off. When on, it needs a robot check and allows 10 requests a minute per visitor |
| Somebody guesses a guest's private link | The link holds 128 random bits, only its fingerprint is stored, and it expires |
| History is rewritten | The database refuses to change or delete log rows. A person who controls the Cloudflare account could remove that rule, so protect the account with two-factor sign-in |
| A password leaks from the code | The code holds none. The only secret, for the robot check, is stored in Cloudflare ([secrets](https://developers.cloudflare.com/workers/configuration/secrets/)) |
| Data is lost or damaged | The database can be set back 7 days on the free plan and 30 on the paid plan ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)). The owner can also download the whole book at `/api/venues/pub/backup`. That file holds names, so keep it private |
| Forged sign-ins cause load | Cloudflare's public keys are fetched again at most once a minute |
| Untested code goes online | Only a version that is part of the main line of the code, with green checks, can be released (`backend/release.mjs`) |

**Looking up a fault.** Every refused or failed request gets a short reference number, shown with the error. The database keeps that number, the time, the path and the reason for 30 days, with no names, at most 20 lines a minute (`backend/src/errors.mjs`).

## 3. Cost

| Part | Free | Paid | Source |
| --- | --- | --- | --- |
| Worker | 100,000 requests a day, reset at 01:00 in winter and 02:00 in summer | from 5 US dollars a month for the account, 10 million requests, then 0.30 per million | [pricing](https://developers.cloudflare.com/workers/platform/pricing/) |
| D1 | 5 million rows read and 100,000 written a day, 5 GB | 25 billion read and 50 million written a month, then 0.001 and 1.00 per million | [pricing](https://developers.cloudflare.com/d1/platform/pricing/) |
| Durable Object | 100,000 requests a day | 1 million, then 0.15 per million | [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) |
| The pages themselves | free and unlimited | free and unlimited | [billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) |
| Access sign-in | up to 50 people, payment details asked but not charged | | [setup](https://developers.cloudflare.com/cloudflare-one/setup/) |
| Robot check (*Turnstile*) | 20 widgets | | [plans](https://developers.cloudflare.com/turnstile/plans/) |

One booking writes about 20 to 40 rows, so one pub stays far inside the free limits (Inference). Opinion, for real use take the paid plan for the 30 days of restore. The paid plan can be capped with a [spending limit](https://developers.cloudflare.com/workers/platform/spend-management/).

One known limit (Inference). A page reads the whole log when it opens. At 50 bookings a day that is about 36,500 lines a year, so a summary of old lines is needed within the first year (task C9).

## 4. Transparency and deletion

The *log* is the list of every change, never rewritten. It records what happened, when, and which member did it by a number, with no names. Staff read it in the pages. A guest with a private link sees what is stored about them, why, when it is deleted, and every change to their booking.

Names, and the optional note of at most 140 characters on a booking, are kept in a separate list, so they can be deleted while the log stays whole. Deleting a name deletes the note too. The log records only that a note changed. Deleting a name of a booking still to come also cancels that booking. A deleted name cannot be written back.

Every day at about 05:15 in winter, 06:15 in summer, names older than 30 days are deleted. The 30 is a placeholder until the owner sets it.

A database restore brings deleted names back. Before restoring, export the lines marked `erase` from `admin_log`, and delete those names again afterwards.

The pages keep the server's log in memory only, so no guest's name stays on a shared computer.

## 5. Legal points

**Every point below needs confirmation by a lawyer or data protection adviser.** The relevant law is the GDPR, the European data protection regulation.

- The legal basis for storing a guest's name.
- How long names may be kept.
- Whether a booking without a name (random number, date, table, number of guests) counts as anonymous.
- A data processing agreement with Cloudflare.
- The wording of the privacy notice.
- That deleted names stay recoverable for 7 or 30 days through Time Travel.
- Storing staff e-mail addresses.
- Whether the EU setting is enough. It fixes where D1 stores and runs, not where the Worker runs ([data location](https://developers.cloudflare.com/d1/configuration/data-location/)).

Only the guest's name and the optional note are stored, no telephone number or e-mail address. A note can hold sensitive facts, such as an allergy, so the adviser should look at it. The owner decides whether that is enough.

## 6. Tasks and commands

### Who is next

| Step | Who | What | Waits for |
| --- | --- | --- | --- |
| 1 | done | Server program and server pages (C1, C2) | |
| 2 | done | The owner said yes to the test system (U1, U9) | |
| 3 | done | Database, Worker, sign-in wall, address, first owner (C3, C4, C5) | |
| 4 | owner | Sign in once with the e-mail code | step 3 |
| 5 | Claude | Trial with invented names, a restore and a way-back exercise (C6) | step 4 |
| 6 | owner | Plan, web address, staff list, legal points (U2, U3, U6, U7) | step 5 |
| 7 | Claude | Real use (C7), then optionally the public form (C8) and the yearly summary (C9) | step 6 |

### The owner's tasks

**U1. Choose the design.** Say yes to C, or ask for A or B. Costs nothing. Works if the next message names a design. Unlocks C1 to C5.

**U2. Choose the plan.** Free, or Paid at 5 US dollars a month. The exact clicks for upgrading could not be verified in Cloudflare's documentation. The area in the dashboard (the Cloudflare website after signing in) is [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages). Works if the plan shown for the account is the one chosen. Not needed for the test system.

**U3. Choose a web address.** Either a domain already in the account, or a new one at [Register domains](https://dash.cloudflare.com/?to=/:account/registrar/register), search, **Purchase**, **Complete purchase** ([guide](https://developers.cloudflare.com/registrar/get-started/register-domain/)). Sold at cost, about 9 to 11 US dollars a year for `.com` or `.dev`. Works if the domain appears in the account. Unlocks real use under your own name. Not needed for the test system, which uses a free `workers.dev` address.

**U4. Switch on Zero Trust**, the part of Cloudflare that holds the sign-in wall. In the dashboard open Zero Trust, choose a team name, pick the Free plan and enter payment details ([setup](https://developers.cloudflare.com/cloudflare-one/setup/)). Costs nothing up to 50 people. Works if the Zero Trust overview opens. Unlocks the sign-in wall.

**U5. Protect the account.** **My Profile**, **Authentication**, set up two-factor sign-in ([guide](https://developers.cloudflare.com/fundamentals/user-profiles/2fa/)). Costs nothing. Works if the next sign-in asks for a second factor.

**U6. Confirm the retention days and the legal points**, and sign the processing agreement. Costs the adviser's fee. Works if the answers are written down. Unlocks real guests (C7).

**U7. List the staff**, each with e-mail address and role. A *host* reads and changes bookings, a *manager* also handles guest records, an *owner* also manages staff. Give the list privately, never in this repository. Unlocks C7.

**U8. Only if guests should book themselves.** Open [Turnstile](https://dash.cloudflare.com/?to=/:account/turnstile), **Add widget**, give it the web address ([guide](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/)). Costs nothing. Works if a site key and a secret are shown. Unlocks C8. Never paste the secret into a chat or this repository.

**U9. Say yes to each change of the account.** One yes per step.

### Claude's tasks

| Task | Needs | Action and result | Check | Undo | Your yes |
| --- | --- | --- | --- | --- | --- |
| C1, done | | The bookings page accepts a server store and shows why a change was refused | `npm test`, `make check` | revert the pull request | no |
| C2, done | C1 | `npm run backend:site` makes the server copy of the pages, marked "Test system" | `backend/test/pages.test.mjs` | revert | no |
| C3, done | U1, U9 | Create the database `floor-plan` in the EU (`npx wrangler d1 create floor-plan --jurisdiction=eu`). The EU setting can only be chosen at creation | the database list shows it with EU | delete the empty database | yes |
| C4, done | C3, U4 | Release the Worker with its address switched off, add the sign-in wall, give the Worker the team name and application tag as secrets, then switch the address on | a request without sign-in shows only the sign-in, and `/api/version` equals the released version | disable the address | yes |
| C5, done | C4 | Enter the first owner directly in the database | `/api/me` after sign-in | delete the member row | yes |
| C6 | C5 | Trial with invented names on two devices, one restore | the same booking on both | | yes |
| C7 | C6, U6, U7 | Real use | first real booking | switch off, see below | yes |
| C8 | C7, U8 | Public booking form on | a test booking from outside | set `PUBLIC_BOOKING` to `off` | yes |
| C9 | C7 | Summary of old log lines and a weekly export | restore from the export | revert | yes |

*Wrangler* is Cloudflare's command line tool. Add `--config backend/wrangler.jsonc` to each command. Nothing that names the account is committed here. The database id is a build setting called `D1_DATABASE_ID`, and the address is on only while the build setting `WORKERS_DEV` is `on`.

### Releasing a new version

A merge into the main line never goes online by itself. Cloudflare builds only the branch called `online` ([Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)). A release is one deliberate command, `git push origin <version>:refs/heads/online`, where `<version>` is a commit of main whose checks are green. The build command is `npm ci && npm run backend:site`, the deploy command is `node backend/release.mjs`. It refuses anything else. A release counts as done only when `/api/version`, opened after signing in, shows that commit. A build that was merely accepted proves nothing.

### Going back

Code. `npx wrangler rollback` returns to the previous version ([rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)). It does not undo changes to the database.

Data. Set the database back with Time Travel, or restore a downloaded backup into an empty database with `node backend/restore.mjs pub-backup.json > restore.sql` and `npx wrangler d1 execute DB --file restore.sql`. A test proves that a restored backup occupies exactly the same tables and times (`backend/test/backend.test.mjs`).

## What was learned from an earlier small app

The owner already runs a small private app behind the same kind of sign-in.

| Lesson | Here | Test that proves it |
| --- | --- | --- |
| Check the sign-in pass in the program too: signature, sender, audience, expiry, 30 s clock difference | kept | "without a valid sign-in nothing is answered" |
| A missing setting closes the app | kept | "as delivered, nobody gets in" |
| Changes only from the app's own pages, every field checked, errors show no internals | kept | "a request made by another website is refused", "input that is not a booking is refused" |
| A downloadable backup | kept | "a backup restored into an empty database" |
| Sign-in wall on the whole program, not on one address | improved | step 3, by request without sign-in |
| Pages and files are checked like requests | improved | "every file and path needs the sign-in" |
| No local shortcut that skips the check | improved, none exists | the tests sign their own passes |
| Forged passes cannot force constant key fetches | improved | "unknown key ids do not make the keys be fetched again" |
| A release is a deliberate step, only with green checks | improved | "only a commit on main with green checks is released" |
| The app says which version it runs | improved | `/api/version` |
| History is never overwritten | improved | "nobody can rewrite it" |
| Every fault can be looked up | improved | "a refusal gets a reference number" |

## Change log of the account

| Date | Change | How to undo |
| --- | --- | --- |
| 23 December 2026 | D1 database `floor-plan` created, EU | delete the database |
| 23 December 2026 | Worker `floor-plan-backend` created, address and previews off | delete the Worker |
| 23 December 2026 | Access application `floor-plan` on the Worker, one allow policy for one person, 24 h | delete the application (disable the address first) |
| 23 December 2026 | Repository connected to Workers Builds, one trigger for the branch `online` | delete the trigger |
| 23 December 2026 | Branch `online` created, first release: three database migrations, the server program and pages, the Durable Object | roll back, or delete the Worker |
| 23 December 2026 | The two sign-in secrets set | delete them, the Worker then refuses everything |
| 23 December 2026 | First owner entered in the database | delete the member row |
| 23 December 2026 | Address switched on, previews off, build settings `D1_DATABASE_ID` and `WORKERS_DEV` set | disable the address, see below |

## How to switch it off within a minute

1. Open [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) and select `floor-plan-backend`.
2. Go to **Settings**, then **Domains & Routes**.
3. On `workers.dev` click **Disable** and confirm ([guide](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)).

The address stops answering. The database keeps its data. The next release switches the address on again unless the build setting `WORKERS_DEV` is removed first. To stop new deployments as well, open **Settings**, **Builds**, **Disconnect** ([guide](https://developers.cloudflare.com/workers/ci-cd/builds/)).

## Commands on a developer's computer

`npm test` runs the server tests without any account. `npm run backend:site` collects the pages the Worker serves. `make check` runs every check.
