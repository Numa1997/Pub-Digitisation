// Collects what the Worker serves as static files into backend/.site: the built pages, the guest's page and the
// security headers. The bookings pages get the server store and a "Test system" label; dist/ stays as it is.  Usage: npm run backend:site   (it builds the pages first)
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../tools/venue.mjs";
import { fontsStyle, inlineModule } from "../tools/build.mjs";
import { connect } from "./connect.mjs";

const SITE = join(ROOT, "backend/.site");
rmSync(SITE, { recursive: true, force: true });
mkdirSync(SITE, { recursive: true });
for (const page of ["index.html", "floor.html"]) cpSync(join(ROOT, "dist", page), join(SITE, page));
for (const page of ["reservations.html", "app.html"]) writeFileSync(join(SITE, page), connect(readFileSync(join(ROOT, "dist", page), "utf8"), inlineModule("backend/adapter/store.mjs", "Adapter")));
cpSync(join(ROOT, "backend/public"), SITE, { recursive: true });
writeFileSync(join(SITE, "guest.html"), readFileSync(join(SITE, "guest.html"), "utf8").replace("<!--FONTS-->", fontsStyle));
console.log("backend/.site is ready");
