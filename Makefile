# make build: the front page and the three app pages into dist/.  make check: unit tests, then every check (builds first).  make shots: screenshots into shots/.
.PHONY: build check test shots venue
build:
	node tools/build.mjs
# The pub's pages go to dist/; every other venue builds into dist/check/<id>/, so the order does not matter.
# The worked example of docs/new-venue.md and test/fixtures/minimal (no optional drawing parts) prove nothing is the pub's.
check: test
	node checks/docs.mjs
	node checks/run.mjs
	node checks/reservations.mjs
	node checks/tutorial.mjs
	node checks/home.mjs
	node checks/run.mjs docs/example/venue.json
	node checks/reservations.mjs docs/example/venue.json
	node checks/tutorial.mjs docs/example/venue.json
	node checks/home.mjs docs/example/venue.json
	node checks/run.mjs test/fixtures/minimal/venue.json
	node checks/reservations.mjs test/fixtures/minimal/venue.json
	node checks/tutorial.mjs test/fixtures/minimal/venue.json
	node checks/home.mjs test/fixtures/minimal/venue.json
# Unit tests of the engines, and the backend on Cloudflare's local runtime (no account needed).
test:
	node --test --test-concurrency=1 --test-timeout=180000 "test/*.test.mjs" "backend/test/*.test.mjs"
shots: build
	node checks/shots.mjs
# Remake venues/pub/venue.json from source/ (overwrites edits made to it since).
venue:
	node tools/make-venue.mjs
