// Collects what the Worker serves as static files into backend/.site: the built pages, the guest's page and the
// security headers.  Usage: npm run backend:site   (it builds the pages first)
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../tools/venue.mjs";
import { fontsStyle } from "../tools/build.mjs";

const SITE = join(ROOT, "backend/.site");
rmSync(SITE, { recursive: true, force: true });
mkdirSync(SITE, { recursive: true });
for (const page of ["index.html", "floor.html", "reservations.html", "app.html"]) cpSync(join(ROOT, "dist", page), join(SITE, page));
cpSync(join(ROOT, "backend/public"), SITE, { recursive: true });
writeFileSync(join(SITE, "guest.html"), readFileSync(join(SITE, "guest.html"), "utf8").replace("<!--FONTS-->", fontsStyle));
console.log("backend/.site is ready");
