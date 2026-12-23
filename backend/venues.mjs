/* The venues this backend serves. One line per venue: the same file the pages are built from, so page and server
   always apply the same tables, seats and hours. */
import pub from "../venues/pub/venue.json" with { type: "json" };

const VENUES = [pub];
export { VENUES };
