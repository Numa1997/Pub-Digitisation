// Turns a built bookings page into the server copy: it adds the server store (adapter/store.mjs), a "Test system"
// label in the header, and a cover that stays until the server's log has arrived, so that nothing typed is lost.

/* ---- tunable constants ---- */
const LABEL = "Test system";

/* runs in the browser after the page has started on its own storage */
async function start() {
  const cover = document.getElementById("cover"), app = document.getElementById("app");
  app.inert = true;
  addEventListener("store:signed-out", () => { cover.textContent = "You are signed out. Load the page again to sign in."; cover.hidden = false; app.inert = true; });
  try {
    const store = await Adapter.remoteStore({ venue: VENUE.id, local: { ...Store } });
    localStorage.removeItem(Store.key(LOG_KEY));              // the copy the page made before the server answered
    Object.assign(Store, store);
    resync();
    /* an empty server is filled once with the invented demo bookings */
    if (!LOG.length) { LOG = demo(); save(); }
    V.s0 = startSlot(fold(LOG.length)); checkLaw(); App.render();
    cover.hidden = true; app.inert = false;
  } catch (e) {
    cover.textContent = "The server did not answer. Load the page again.";
  }
}

const STYLE = `<style>
#cover{position:fixed;inset:0;z-index:999;display:grid;place-items:center;padding:24px;text-align:center;background:#f4efe6;color:#222;font:600 17px "IBM Plex Sans",sans-serif}
#cover[hidden]{display:none}
.testmark{border:2px solid currentColor;border-radius:6px;padding:4px 10px;font-weight:600;white-space:nowrap}
</style>`;

export function connect(html, adapter) {
  const once = (text, find, put) => { if (text.split(find).length !== 2) throw new Error(`expected exactly one ${find}`); return text.replace(find, () => put); };
  let out = once(html, '<span class="grow"></span>\n    <select id="viewSel"', `<span class="testmark">${LABEL}</span>\n    <span class="grow"></span>\n    <select id="viewSel"`);
  out = once(out, "</head>", STYLE + "\n</head>");
  return once(out, "</body>", `<div id="cover">Connecting to the server…</div>\n<script>\n${adapter}\n(${start})();\n</script>\n</body>`);
}
