/* The venues of the tests: the pub, and a small second venue to prove that one never sees the other. */
import pub from "../../venues/pub/venue.json" with { type: "json" };
import cafe from "../../test/fixtures/minimal/venue.json" with { type: "json" };

const VENUES = [pub, cafe];
export { VENUES };
