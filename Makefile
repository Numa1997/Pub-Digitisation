# make build: the three pages into dist/.  make check: every check (builds first).  make shots: screenshots into shots/.
.PHONY: build check shots venue
build:
	node tools/build.mjs
check:
	node checks/run.mjs
shots: build
	node checks/shots.mjs
# Remake venues/pub/venue.json from source/ (overwrites edits made to it since).
venue:
	node tools/make-venue.mjs
