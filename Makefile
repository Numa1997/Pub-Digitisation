# make build: the three pages into dist/.  make check: unit tests, then every check (builds first).  make shots: screenshots into shots/.
.PHONY: build check test shots venue
build:
	node tools/build.mjs
# The docs and the worked example of docs/new-venue.md come first: the last run leaves the pub's pages in dist/.
check: test
	node checks/docs.mjs
	node checks/run.mjs docs/example/venue.json
	node checks/run.mjs
	node checks/reservations.mjs
# Unit tests of the reservation engine (node --test).
test:
	node --test "test/*.test.mjs"
shots: build
	node checks/shots.mjs
# Remake venues/pub/venue.json from source/ (overwrites edits made to it since).
venue:
	node tools/make-venue.mjs
