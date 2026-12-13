/* ======================================================================
   SHARED CORE  (identical in all three templates)
   Geometry, the event log, the occupancy tensor, the law, suggestions,
   the demo log and a minimal plan renderer.
   ====================================================================== */
const LAYOUT = __LAYOUT__;
const DELTA=15, OPEN=11*60, S=56;                 // 15-min slots, 11:00 → 01:00 (tunable)
const CAP={table:4, round:4, stool:1};            // TOY seat counts, not confirmed
/* Real seat counts given by the user (Nov 2026): table → [seats, extra chairs that can be added].
   Tables not listed here (bar stools 100–190, outside 11–84) keep the toy count above. */
const SEATS=__SEATS__;   /* [chairs, extra chairs] per table, from venue.json (build: tools/legacy.mjs) */
const T=LAYOUT.tables, N=T.length, idx=Object.fromEntries(T.map((t,i)=>[t.id,i]));
const cap=T.map(t=>SEATS[t.id]?SEATS[t.id][0]:CAP[t.kind]);          // c: regular seats
const ext=T.map(t=>SEATS[t.id]?SEATS[t.id][1]:0);                    // e: extra chairs
const capX=cap.map((c,i)=>c+ext[i]);                                  // c + e: most a table can hold
const ZONES=LAYOUT.zones, zoneName=Object.fromEntries(ZONES.map(z=>[z.id,z.name]));
const hm=s=>{const m=(OPEN+s*DELTA)%1440;return String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0");};
const iso=d=>new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
const today=()=>iso(new Date());
const addDays=(s,k)=>{const d=new Date(s+"T12:00:00");d.setDate(d.getDate()+k);return iso(d);};
const nowSlot=()=>{const d=new Date(),m=d.getHours()*60+d.getMinutes();return m<OPEN?-1:Math.floor((m-OPEN)/DELTA);};
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const $=id=>document.getElementById(id);
const longDate=d=>new Date(d+"T12:00:00").toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"});
const shortDate=d=>new Date(d+"T12:00:00").toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"});

/* ---- the event log: the only stored thing (shared by all templates) ---- */
const KEY="reservations.toy.log.v1";
let LOG=[];
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(LOG));}catch(e){}};
const load=()=>{try{return JSON.parse(localStorage.getItem(KEY)||"null");}catch(e){return null;}};
const ridOf=e=>e.type==="move"?e.to.rid:e.p.rid;
function append(e){LOG.push({...e,at:new Date().toISOString()});save();}

/* ---- state = partial sum of the log ---- */
function fold(k){const live=new Map();
  for(const e of LOG.slice(0,k)){ if(e.type==="book") live.set(e.p.rid,e.p); if(e.type==="cancel") live.delete(e.p.rid); if(e.type==="move") live.set(e.to.rid,e.to); }
  return live;}
/* ---- occupancy tensor O[t][s] = Σ_r u_r[t] v_r[s] for one date ---- */
function occupancy(live,date){
  const O=Array.from({length:N},()=>new Int16Array(S)), who=Array.from({length:N},()=>new Array(S).fill(null));
  for(const p of live.values()){ if(p.date!==date) continue;
    for(const id of p.tables){const t=idx[id]; for(let s=p.start;s<p.start+p.len&&s<S;s++){O[t][s]++;who[t][s]=p;}}}
  return {O,who};}
/* ---- the law: uᵀ O v = 0 ---- */
function overlap(live,p,ignore){const out=[];
  for(const q of live.values()){ if(q.rid===ignore||q.date!==p.date) continue;
    const common=q.tables.filter(id=>p.tables.includes(id)); if(!common.length) continue;
    const a=Math.max(p.start,q.start), b=Math.min(p.start+p.len,q.start+q.len); if(a<b) out.push({q,common,from:a,to:b}); }
  return out;}
/* ---- contractions of O ---- */
function covers(live,date){const r=new Array(S).fill(0);for(const p of live.values()) if(p.date===date) for(let s=p.start;s<p.start+p.len&&s<S;s++) r[s]+=p.n;return r;}
function zoneLoad(live,date){            // Z×S matrix: share of a zone's tables occupied in each slot
  const {O}=occupancy(live,date), M={};
  for(const z of ZONES){const ids=T.map((t,i)=>t.zone===z.id?i:-1).filter(i=>i>=0);
    M[z.id]=Array.from({length:S},(_,s)=>ids.reduce((a,i)=>a+(O[i][s]>0),0)/ids.length);}
  return M;}
/* ---- suggestion: min waste c·u − n  s.t. uᵀOw = 0, c·u ≥ n ---- */
function fits(live,date,start,len,n,ignore){
  const {O,who}=occupancy(live,date);
  const free=t=>{for(let s=start;s<start+len&&s<S;s++) if(O[t][s]&&who[t][s].rid!==ignore) return false;return true;};
  const out=[];
  // an extra chair costs half a wasted seat, so a table that fits without one is preferred
  for(let t=0;t<N;t++) if(capX[t]>=n&&free(t)) out.push({ids:[T[t].id],waste:cap[t]>=n?cap[t]-n:.5*(n-cap[t])});
  if(!out.length) for(let a=0;a<N;a++) for(let b=a+1;b<N;b++){
    if(T[a].zone!==T[b].zone||T[a].kind==="stool"||T[b].kind==="stool") continue;
    if(Math.hypot(T[a].cx-T[b].cx,T[a].cy-T[b].cy)>62) continue;
    const cc=cap[a]+cap[b]; if(capX[a]+capX[b]>=n&&free(a)&&free(b)) out.push({ids:[T[a].id,T[b].id],waste:cc>=n?cc-n:.5*(n-cc)}); }
  const outside=x=>T[idx[x.ids[0]]].zone==="outside"?1:0;
  out.sort((x,y)=>x.waste-y.waste||outside(x)-outside(y)||(+x.ids[0])-(+y.ids[0]));
  return out;}
function undoLast(){const e=LOG[LOG.length-1]; if(!e) return false; const L=fold(LOG.length); let inv=null;
  if(e.type==="book") inv={type:"cancel",p:e.p};
  if(e.type==="cancel"&&!overlap(L,e.p,null).length) inv={type:"book",p:e.p};
  if(e.type==="move"&&!overlap(L,e.from,e.to.rid).length) inv={type:"move",from:e.to,to:e.from};
  if(inv){append(inv);return true;} return false;}

/* ---- demo log ---- */
function demo(){
  const d0=today(), d1=addDays(d0,1), d2=addDays(d0,2), t0=Date.now()-36e5*6; let k=0;
  const ev=(type,b)=>({type,...b,at:new Date(t0+(k++)*11e5).toISOString()});
  const P=(rid,name,n,date,tables,start,len)=>({rid,name,n,date,tables,start,len});
  return [
    ev("book",{p:P("d1","Murphy",4,d0,["210"],28,8)}), ev("book",{p:P("d2","Schneider",2,d0,["320"],30,6)}),
    ev("book",{p:P("d3","O'Brien",8,d0,["540"],32,10)}), ev("book",{p:P("d4","Weber",3,d0,["470"],26,8)}),
    ev("book",{p:P("d5","Kelly",2,d0,["150","140"],34,6)}),
    ev("move",{from:P("d2","Schneider",2,d0,["320"],30,6),to:P("d2","Schneider",2,d0,["330"],32,6)}),
    ev("book",{p:P("d6","Fischer",4,d0,["13"],24,8)}), ev("cancel",{p:P("d4","Weber",3,d0,["470"],26,8)}),
    ev("book",{p:P("d7","Byrne",6,d1,["280","290"],30,8)}), ev("book",{p:P("d8","Hoffmann",4,d0,["300"],36,8)}),
    ev("book",{p:P("d9","Walsh",2,d0,["220"],34,6)}), ev("book",{p:P("d10","Becker",4,d0,["680"],30,8)}),
    ev("book",{p:P("d11","Doyle",5,d1,["630","640"],34,10)}), ev("book",{p:P("d12","Klein",2,d2,["440"],32,6)}),
  ];}

/* ---- minimal plan renderer: thin walls, soft rooms, tables as tiles ----
   opts: {wall: multiplier for wall thickness, labels: bool, onTable(i), showOutside: bool}
   returns {svg, tEl[], sub[]}  (sub = small second line inside wide tables) */
const NS="http://www.w3.org/2000/svg";
const el=(tag,a,p)=>{const e=document.createElementNS(NS,tag);for(const k in a)e.setAttribute(k,a[k]);p&&p.appendChild(e);return e;};
const pts=P=>P.map(p=>p.join(",")).join(" ");
function drawPlan(svg,opts={}){
  const w=opts.wall??.35, g=n=>el("g",{class:n},svg);
  const vb=LAYOUT.meta.viewBoxExpanded; svg.setAttribute("viewBox",(opts.viewBox||[vb[0]+30,vb[1]+30,vb[2]-35,vb[3]-30]).join(" "));
  const out=g("p-out"); const [ox,oy,ow,oh]=LAYOUT.outsideArea; el("rect",{x:ox,y:oy,width:ow,height:oh,rx:10,class:"p-outside"},out);
  const rooms=g("p-rooms"); LAYOUT.rooms.forEach(r=>el("polygon",{points:pts(r.points),class:r.service?"p-service":"p-room"},rooms));
  const walls=g("p-walls"); LAYOUT.walls.forEach(x=>el("polyline",{points:pts(x.pts),"stroke-width":Math.max(1,x.t*w),class:"p-wall"},walls));
  LAYOUT.piers.forEach(([x,y,ww,hh])=>el("rect",{x,y,width:ww,height:hh,class:"p-pier"},walls));
  const doors=g("p-doors"); LAYOUT.doors.forEach(d=>d.leaves.forEach(f=>{const [hx,hy]=f.hinge,[lx,ly]=f.latch,[px,py]=f.open,r=Math.hypot(px-hx,py-hy);
    const sw=((lx-hx)*(py-hy)-(ly-hy)*(px-hx))>0?1:0; el("path",{d:`M${lx},${ly} A${r},${r} 0 0 ${sw} ${px},${py}`,class:"p-door"},doors);}));
  const B=LAYOUT.bar, bar=g("p-bar"); el("rect",{x:B.x,y:B.y,width:B.w,height:B.h,rx:8},bar); el("text",{x:B.x+B.w/2,y:B.y+B.h/2},bar).textContent="BAR";
  if(opts.labels!==false){const lb=g("p-labels"); LAYOUT.rooms.forEach(r=>{if(r.name) el("text",{x:r.label[0],y:r.label[1]},lb).textContent=r.name;});}
  const SZ=LAYOUT.meta.sizes, tg=g("p-tables"), tEl=[], sub=[];
  T.forEach((t,i)=>{const gg=el("g",{class:`tb ${t.kind}`},tg);
    if(t.kind==="table"){const [ww,hh]=t.rot?[SZ.table.short,SZ.table.long]:[SZ.table.long,SZ.table.short];el("rect",{x:t.cx-ww/2,y:t.cy-hh/2,width:ww,height:hh,rx:opts.rx??5,class:"sh"},gg);}
    else el("circle",{cx:t.cx,cy:t.cy,r:SZ[t.kind].d/2,class:"sh"},gg);
    const wide=t.kind==="table"&&!t.rot;
    el("text",{x:t.cx,y:t.cy-(wide&&opts.sub?3.5:0),class:"id"},gg).textContent=t.id;
    sub.push(wide&&opts.sub?el("text",{x:t.cx,y:t.cy+6,class:"sub"},gg):null);
    if(opts.onTable) gg.addEventListener("click",ev=>{ev.stopPropagation();opts.onTable(i,gg);});
    tEl.push(gg);});
  return {tEl,sub};
}

/* ---- shared actions used by every template ---- */
function validate(L,D){
  const seats=D.tables.reduce((a,id)=>a+cap[idx[id]],0), clash=D.tables.length?overlap(L,D,D.rid):[];
  if(!D.tables.length) return {ok:false,msg:"Choose a table."};
  if(clash.length) return {ok:false,bad:true,msg:`Table ${clash[0].common.join("+")} is taken by ${clash[0].q.name}, ${hm(clash[0].from)}–${hm(clash[0].to)}.`};
  if(seats<D.n) return {ok:false,bad:true,msg:`${seats} ${seats===1?"seat":"seats"} for ${D.n} guests. Add a table.`};
  if(!String(D.name||"").trim()) return {ok:false,msg:"Add a name."};
  return {ok:true,msg:""};
}
function commit(D){                       // book (new) or move (existing); returns the stored reservation or null
  const L=fold(LOG.length);
  const p={rid:D.rid||"r"+Date.now().toString(36)+Math.floor(Math.random()*99),name:String(D.name).trim(),n:D.n,date:D.date,tables:[...D.tables],start:D.start,len:D.len};
  if(!validate(L,p).ok) return null;
  if(D.rid){const from=L.get(D.rid); if(!from) return null; if(JSON.stringify(from)!==JSON.stringify(p)) append({type:"move",from,to:p});}
  else append({type:"book",p});
  return p;
}
function cancelRes(rid){const p=fold(LOG.length).get(rid); if(p) append({type:"cancel",p}); return p;}
function statusOf(p){ if(p.date<today()) return "done"; if(p.date>today()) return "upcoming";
  const ns=nowSlot(); if(ns>=p.start+p.len) return "done"; if(ns>=p.start) return "seated"; return "upcoming"; }
function dayList(L,date){return [...L.values()].filter(p=>p.date===date).sort((a,b)=>a.start-b.start||a.name.localeCompare(b.name));}
function peakOf(rho){let m=0,at=0;rho.forEach((v,s)=>{if(v>m){m=v;at=s;}});return {m,at};}
function evLine(e){const p=e.type==="move"?e.to:e.p;return {sign:{book:"+",cancel:"−",move:"→"}[e.type],label:{book:"Booked",cancel:"Cancelled",move:"Moved"}[e.type],p,from:e.from};}
const clampS=s=>Math.max(0,Math.min(S-1,s));

/* ---- shell state shared by the three templates ---- */
let V={date:today(), s0:(()=>{const n=nowSlot();return n>=0&&n<S-8?n:34;})(), asOf:null};
const live=()=>fold(V.asOf===null?LOG.length:V.asOf);
const frozen=()=>V.asOf!==null;
const SKINS={}, SKIN_NAMES=["Command","Ledger","Host"];
let skin=1; try{skin=+(localStorage.getItem("reservations.skin")||1);}catch(e){}
function render(){SKINS[skin].render();}
function setSkin(n){skin=n;document.body.dataset.skin=n;try{localStorage.setItem("reservations.skin",n);}catch(e){}
  document.querySelectorAll("[data-skin-btn]").forEach(b=>b.setAttribute("aria-pressed",+b.dataset.skinBtn===n));render();}
function toast(m){const t=$("toast");t.textContent=m;t.classList.add("on");clearTimeout(t._h);t._h=setTimeout(()=>t.classList.remove("on"),2400);}
