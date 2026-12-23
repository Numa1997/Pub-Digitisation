/* ======================================================================
   CORE of the reservation page: the engine and the venue, storage, the event log,
   the demo log and the law in words.
   ====================================================================== */
/* the reservation engine (src/engine/engine.mjs), the floor engine (src/floor/engine.mjs) and the shared
   floor drawing (src/floor/draw.mjs), and the venue's venue.json, all put in by the build */
__ENGINE__
__FLOOR__
const VENUE = __VENUE__;
const EM = Engine.model(VENUE);
const DELTA=EM.slotMinutes, OPEN=EM.open, S=EM.S;  // slots from venue.json hours
/* T: the tables drawn on the plan (index i), as the floor engine lays them out. The engine indexes every table of the venue (index t). */
const LAY=FloorEngine.layout(VENUE);
const T=LAY.tables.filter(x=>x.placed).map(x=>({id:x.id,kind:x.kind,cx:x.body.cx,cy:x.body.cy})), N=T.length, idx=Object.fromEntries(T.map((t,i)=>[t.id,i]));
const tOf=T.map(t=>EM.index[t.id]);
const cap=tOf.map(t=>EM.c[t]);                    // c: regular seats (0 while not given)
const ext=tOf.map(t=>EM.e[t]);                    // e: extra chairs
const capX=tOf.map(t=>EM.maxGuests[t]);           // most guests a table takes alone: c + e unless the venue sets less
const hm=s=>Engine.slotClock(EM,s);
const iso=d=>new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
const addDays=(s,k)=>Engine.shiftDate(s,k);
/* the working day: a venue open past midnight keeps the evening's date until it closes */
const clockNow=()=>{const d=new Date();return {date:iso(d),minutes:d.getHours()*60+d.getMinutes()};};
const nowDay=()=>{const c=clockNow();return Engine.businessDay(EM,c.date,c.minutes);};
const today=()=>nowDay().date;
const nowSlot=()=>nowDay().slot;                  // -1 while the venue is closed
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const $=id=>document.getElementById(id);
const longDate=d=>new Date(d+"T12:00:00").toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"});
const shortDate=d=>new Date(d+"T12:00:00").toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"});

/* ---- storage: the one place that knows where data is kept. Today the browser's localStorage, one key
   per venue; a backend (Cloudflare Workers with D1, or Firebase) replaces these three functions. ---- */
const Store={
  key:k=>`reservations.${VENUE.id}.${k}`,
  get(k,def){try{const v=localStorage.getItem(Store.key(k));return v===null?def:JSON.parse(v);}catch(e){return def;}},
  set(k,v){try{localStorage.setItem(Store.key(k),JSON.stringify(v));}catch(e){}},
};
/* ---- the event log: the only stored booking data ----
   The log only grows. Before every change the page reads the stored log again (another tab may have added to it),
   checks the change against that, and only then writes; a change made in another tab arrives through the
   browser's storage event. So two open pages never overwrite each other's bookings. */
let LOG=[];
const LOG_KEY="log.v1";
const save=()=>Store.set(LOG_KEY,LOG);
const load=()=>Store.get(LOG_KEY,null);
const ridOf=e=>e.type==="move"?e.to.rid:e.p.rid;
/* take the stored log if it holds more than this page has: it then holds this page's events and others'.
   A shared store (Store.shared, a server) is the authority instead: its log replaces ours whenever it differs from the
   one taken last, also when it is shorter (a refused change) or as long (a deleted name). */
let SEEN=null;
function sync(){const stored=load(); if(!Array.isArray(stored)) return false;
  if(Store.shared){ if(SEEN&&stored.length===SEEN.length&&stored.every((e,i)=>e===SEEN[i])) return false; SEEN=stored; LOG=stored.slice(); return true;}
  if(stored.length>LOG.length){LOG=stored;return true;} return false;}
/* drop what this page holds and take the shared log as it stands */
function resync(){SEEN=null; sync();}
function append(e){LOG.push({...e,at:new Date().toISOString()});save();}

/* ---- state = partial sum of the log ---- */
const fold=k=>Engine.fold(LOG,k);
/* ---- occupancy O[t][s] for one date, as rows of the drawn tables, with who holds each cell ---- */
function occupancy(live,date){
  const F=Engine.occupancy(EM,live,date), O=tOf.map(t=>F.subarray(t*S,(t+1)*S)), who=Array.from({length:N},()=>new Array(S).fill(null));
  for(const p of live.values()){ if(p.date!==date) continue;
    for(const id of p.tables){const i=idx[id]; if(i===undefined) continue; for(let s=Math.max(0,p.start);s<p.start+p.len&&s<S;s++) who[i][s]=p;}}
  return {O,who};}
/* ---- suggestions from the engine: {ids, waste, extraChairs}, best first ---- */
const fits=(live,date,start,len,n,ignore,near)=>Engine.suggest(EM,live,{date,start,len,n,ignore,near}).filter(x=>x.ids.every(id=>idx[id]!==undefined));
/* undo appends the inverse event, if the law allows the state it brings back */
function undoLast(){sync(); const k=Engine.undoTarget(LOG); if(k<0) return false; const inv={...Engine.inverse(LOG[k]),undo:k}, p=Engine.added(inv);
  if(p&&!Engine.law(EM,fold(LOG.length),p).ok) return false;
  append(inv); return true;}

/* ---- demo log: invented names, placed by the engine on whatever tables the venue has ----
   Parties arrive through the evening part of the day; each takes the engine's first suggestion. One booking is
   then moved and one cancelled, so History has something to show. Nothing here names a table or a time. */
const DEMO={
  names:["Murphy","Schneider","O'Brien","Weber","Kelly","Fischer","Byrne","Hoffmann","Walsh","Becker","Doyle","Klein"],
  sizes:[4,2,6,3,2,4,5,2,4,3,2,4],
  perDay:[9,2,1],                // bookings today, tomorrow, the day after
  from:.4, to:.75,               // arrivals spread over this part of the opening hours (fractions of the day)
  stayMinutes:120,
};
function demo(){
  const days=DEMO.perDay.map((_,k)=>addDays(today(),k)), stay=Math.max(1,Math.min(S,Math.round(DEMO.stayMinutes/DELTA)));
  const log=[], t0=Date.now()-36e5*6, L=new Map(); let k=0;
  const ev=(type,b)=>{log.push({type,...b,at:new Date(t0+log.length*11e5).toISOString()});};
  const drawnFits=(q)=>Engine.suggest(EM,L,q).filter(x=>x.ids.every(id=>idx[id]!==undefined));
  days.forEach((date,d)=>{ for(let j=0;j<DEMO.perDay[d];j++,k++){
    const n=DEMO.sizes[k%DEMO.sizes.length], span=Math.max(0,S-stay), start=Math.round(span*(DEMO.from+(DEMO.to-DEMO.from)*j/Math.max(1,DEMO.perDay[d]-1)));
    const f=drawnFits({date,start,len:stay,n})[0]; if(!f) continue;
    const p={rid:"d"+(k+1),name:DEMO.names[k%DEMO.names.length],n,date,tables:f.ids,start,len:stay}; L.set(p.rid,p); ev("book",{p}); }});
  const mine=[...L.values()].filter(p=>p.date===days[0]);
  if(mine.length>2){ const p=mine[1], to=drawnFits({date:p.date,start:p.start,len:p.len,n:p.n,ignore:p.rid}).find(x=>x.ids.join()!==p.tables.join());
    if(to){const q={...p,tables:to.ids}; L.set(q.rid,q); ev("move",{from:p,to:q});}
    const c=mine[mine.length-1]; L.delete(c.rid); ev("cancel",{p:c}); }
  /* parties that came an hour ago or more are marked as here, later ones are still due */
  const ns=nowSlot(), hour=Math.round(60/DELTA);
  /* a move, as at the door: the server copy takes "arrived" from a change, not from a new booking */
  [...L.values()].filter(p=>p.date===days[0]&&p.start<=ns-hour).forEach(p=>{const q={...p,arrived:true}; L.set(q.rid,q); ev("move",{from:p,to:q});});
  return log;}

/* ---- shared actions used by every template ---- */
/* the law from the engine, in words; the first reason is the one shown */
const REASON={
  "no-table":()=>"Choose a table.",
  "unknown-table":r=>`There is no table ${r.table}.`,
  "table-twice":()=>"A table is chosen twice.",
  "seats-unknown":r=>`Table ${r.table} has no seat count yet.`,
  "not-combinable":r=>`Tables ${r.tables.join(" + ")} are not a combination listed for this venue.`,
  "no-guests":()=>"Add the number of guests.",
  "too-few":r=>`These tables take ${r.min} guests at least; this party is ${r.n}.`,
  "too-many":r=>`${r.chairs} ${r.chairs===1?"seat":"seats"}${r.extra?` and ${r.extra} extra`:""} for ${r.n} guests. Add a table.`,
  "outside-hours":()=>"The time is outside opening hours.",
  "no-date":()=>"Choose a day.",
  "taken":r=>{const c=r.clashes[0];return `Table ${c.tables.join("+")} is taken by ${c.by.name}, ${hm(c.from)}–${hm(c.to)}.`;},
};
function validate(L,D){
  const v=Engine.law(EM,L,D);
  if(!v.ok){const r=v.reasons[0];return {ok:false,bad:r.code!=="no-table"&&r.code!=="no-guests",msg:REASON[r.code](r),reasons:v.reasons};}
  if(!String(D.name||"").trim()) return {ok:false,msg:"Add a name."};
  return {ok:true,msg:"",extraChairs:v.extraChairs};
}
/* a reservation id no other page or device will draw: time, then 48 random bits */
const newRid=()=>"r"+Date.now().toString(36)+Array.from(crypto.getRandomValues(new Uint16Array(3)),x=>x.toString(36).padStart(4,"0")).join("");
/* the two fields a booking carries only when there is something to say: arrived (the party is here) and a note
   about the visit. Both are absent otherwise, so logs written before them load unchanged. */
const NOTE_MAX=140;
const WALK_IN="Walk-in";                    // the name a party without a booking is kept under; it is here by definition
function extras(p,from){ const note=String(from.note||"").trim().slice(0,NOTE_MAX);
  delete p.note; delete p.arrived; if(from.arrived) p.arrived=true; if(note) p.note=note; return p; }
function commit(D){                       // book (new) or move (existing); returns the stored reservation or null
  sync(); const L=fold(LOG.length);
  const p=extras({rid:D.rid||newRid(),name:String(D.name).trim(),n:D.n,date:D.date,tables:[...D.tables],start:D.start,len:D.len},D);
  if(!validate(L,p).ok) return null;
  if(D.rid){const from=L.get(D.rid); if(!from) return null; if(JSON.stringify(from)!==JSON.stringify(p)) append({type:"move",from,to:p});}
  else append({type:"book",p});
  return p;
}
function cancelRes(rid,why){sync(); const p=fold(LOG.length).get(rid); if(p) append(why?{type:"cancel",p,why}:{type:"cancel",p}); return p;}
/* the parties that never came on a day: cancellations marked so, and not taken back since */
function noShows(date){ const back=new Set(LOG.filter(e=>Number.isInteger(e.undo)).map(e=>e.undo)); return LOG.filter((e,k)=>e.why==="noshow"&&e.p.date===date&&!back.has(k)); }
/* finished, here, due or upcoming, by the working day; while closed, before opening is upcoming and after closing is done.
   "Here" is what somebody has said (arrived); the clock alone only says that a party is due. */
function statusOf(p){ const d=nowDay(); if(p.date<d.date) return "done"; if(p.date>d.date) return "upcoming";
  const ns=d.slot>=0?d.slot:(clockNow().minutes>=OPEN?S:-1); if(ns>=p.start+p.len) return "done"; if(p.arrived||p.name===WALK_IN) return "seated"; if(ns>=p.start) return "due"; return "upcoming"; }
/* minutes since the arrival time of a booking of the running day */
const lateMinutes=p=>(clockNow().minutes-EM.open-p.start*DELTA+2880)%1440;
function dayList(L,date){return [...L.values()].filter(p=>p.date===date).sort((a,b)=>a.start-b.start||a.name.localeCompare(b.name));}
function peakOf(rho){let m=0,at=0;rho.forEach((v,s)=>{if(v>m){m=v;at=s;}});return {m,at};}
function evLine(e){const p=e.type==="move"?e.to:e.p;return {sign:{book:"+",cancel:"−",move:"→"}[e.type],label:e.why==="noshow"?"No-show":{book:"Booked",cancel:"Cancelled",move:"Moved"}[e.type],p,from:e.from};}
const clampS=s=>Math.max(0,Math.min(S-1,s));

/* ---- stored bookings that break the law now (the venue file changed a seat count, or an old log): they are
   listed in a warning and kept, never dropped, so nobody loses a booking without seeing it ---- */
let BROKEN=[];
function checkLaw(){BROKEN=Engine.audit(EM,fold(LOG.length));}
const brokenText=x=>`${x.p.name}, ${shortDate(x.p.date)} ${hm(x.p.start)}, table ${x.p.tables.join(" + ")}: ${REASON[x.reasons[0].code](x.reasons[0])}`;

/* ---- page state ---- */
let V={date:today(), s0:0, asOf:null};
/* the time the page opens on: now while open, else the first arrival of the day, else opening time */
function startSlot(L){const n=nowSlot(); if(n>=0) return n; const first=dayList(L,V.date)[0]; return first?first.start:0;}
const live=()=>fold(V.asOf===null?LOG.length:V.asOf);
const frozen=()=>V.asOf!==null;
function render(){checkLaw();App.render();}
const TOAST_MS=4000;                       // a note stays long enough to read a full sentence
function toast(m){const t=$("toast");t.textContent=m;t.classList.add("on");clearTimeout(t._h);t._h=setTimeout(()=>t.classList.remove("on"),TOAST_MS);}
