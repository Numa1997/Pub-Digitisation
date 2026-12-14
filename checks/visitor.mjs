// The checks open the bookings pages with ?tour=off, the link that never offers the tour, so the first visit's panel
// does not lie over what they test. Setting the stored answer instead (an init script writing localStorage before
// the page runs) made the two-tab storage check flaky: the second tab sometimes read the browser's storage before the
// first tab's write had reached it. checks/tutorial.mjs opens the pages as a first visitor on purpose, to test the panel.

/* every page that a context of this browser opens gets ?tour=off added to a file address that has no query */
export function returning(browser) {
  const newContext = browser.newContext.bind(browser);
  const off = url => /^file:/.test(url) && !url.includes("?") ? url + "?tour=off" : url;
  const wrap = page => { const goto = page.goto.bind(page); page.goto = (url, o) => goto(off(url), o); return page; };
  browser.firstVisit = newContext;   // a context with nothing changed, for the test of the panel
  browser.newContext = async o => {
    const ctx = await newContext(o), newPage = ctx.newPage.bind(ctx);
    ctx.newPage = async () => wrap(await newPage());
    return ctx;
  };
  browser.newPage = async o => { const ctx = await browser.newContext(o), page = await ctx.newPage(); page.on("close", () => ctx.close()); return page; };
  return browser;
}
