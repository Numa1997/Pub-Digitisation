/* The doorbell: one small object per venue that every open staff screen is connected to. After a change it tells all
   of them "something changed", and they read the log. It stores nothing and never carries booking data, so losing it
   costs a delay of at most one slow poll and never a booking. */
import { DurableObject } from "cloudflare:workers";

/* ---- tunable constants ---- */
const MAX_SCREENS = 100;                 // connections per venue
const CHANGED = "changed";               // the only message ever sent, besides the answer to a ping

class Doorbell extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));   // answered without waking the object
  }
  fetch() {
    if (this.ctx.getWebSockets().length >= MAX_SCREENS) return new Response(null, { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);    // the object may sleep while the connection stays open
    return new Response(null, { status: 101, webSocket: client });
  }
  ring() { for (const ws of this.ctx.getWebSockets()) try { ws.send(CHANGED); } catch { /* that screen is gone */ } }
  webSocketMessage(ws) { ws.close(1008, "nothing to say here"); }
}

const doorbell = (env, venue) => (env.DOORBELL_JURISDICTION ? env.DOORBELL.jurisdiction(env.DOORBELL_JURISDICTION) : env.DOORBELL).getByName(venue);
/* ring after a change; a failure is logged and otherwise ignored: the change is already stored, and every screen also asks by itself */
async function ring(env, venue) {
  try { await doorbell(env, venue).ring(); } catch (e) { console.error(JSON.stringify({ event: "doorbell-failed", venue, reason: e.message })); }
}

export { Doorbell, doorbell, ring };
