# Backend: preparation only

Nothing here is deployed, and the published pages do not use it: they keep their bookings in the browser. This folder holds
a server for the bookings that runs on this computer, so that it can be tested before anybody decides to switch it on.

- `migrations/`: the database. `events` is the append-only log (book, cancel, move) without names; `claims` has one row per
  occupied table and slot, and its primary key makes a double booking impossible; names live in `guests` and can be deleted.
- `src/`: the Worker, Cloudflare's name for the server program. `index.mjs` lists every route with the right it needs.
  The law is not written again: `bookings.mjs` imports `src/engine/engine.mjs`.
- `adapter/store.mjs`: the storage module of the pages (`key`, `get`, `set`), kept on the server.
- `public/`: the guest's page (what is stored, why, for how long, delete) and the security headers.
- `wrangler.jsonc`: the configuration, with placeholders marked REPLACE. As delivered it lets nobody in.
- `venues.mjs`: the venues served, read from the same `venue.json` files as the pages.

Commands, from the top of the repository:

    npm test                      # includes the backend: races, fit, access, replay, guests, adapter, pages in a browser
    npm run backend:site          # collects the static files the Worker would serve into backend/.site

The tests start Cloudflare's local runtime with a temporary database and need no account.
