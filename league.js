/* Quad League — shared slow-draft league. Rules and projections come from engine.js;
   the league itself (teams, picks, prospects, scores) lives in the database and is read
   with league_state() every 15 seconds. Your team code is your login: it is saved in
   this browser, and you can type it into the installed app. */
(function(){
"use strict";
const E = window.QuadEngine, C = window.QuadClock, SPORTS = E.SPORTS, CFG = window.QL_CONFIG || {};
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const f0 = v => { const r = Math.round(v); return (r === 0 ? 0 : r).toLocaleString(); };
const f1 = v => (Math.round(v * 10) / 10).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ord = n => n + (["th","st","nd","rd"][((n%100)-20)%10] || ["th","st","nd","rd"][n%100] || "th");
const norm = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
function toast(msg){ const t = $("toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add("hidden"), 3500); }

/* ---------- database ---------- */
async function rpc(fn, args){
  const r = await fetch(`${CFG.url}/rest/v1/rpc/${fn}`, { method: "POST",
    // legacy anon keys are JWTs and go in both headers; new "publishable" keys go in apikey only
    headers: Object.assign({ "content-type": "application/json", "content-profile": "quad", "accept-profile": "quad", apikey: CFG.anonKey }, /^eyJ/.test(CFG.anonKey || "") ? { authorization: `Bearer ${CFG.anonKey}` } : {}),
    body: JSON.stringify(args || {}) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.message || j.hint)) || `Server error ${r.status}`);
  return j;
}

/* ---------- saved codes (this device) ---------- */
const KEY = "quadleague.codes";
const codes = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch(e){ return []; } };
function saveCode(x){ const a = codes().filter(c => c.code !== x.code); a.unshift(x); try { localStorage.setItem(KEY, JSON.stringify(a.slice(0, 20))); } catch(e){} }
function forget(code){ try { localStorage.setItem(KEY, JSON.stringify(codes().filter(c => c.code !== code))); } catch(e){} }
const teamCode = lid => (codes().find(c => c.league_id === lid && !c.commish) || {}).code || null;
const commishCode = lid => (codes().find(c => c.league_id === lid && c.commish) || {}).code || null;

/* ---------- routing ---------- */
let route = { name: "home" }, poller = null, ticker = null;
function parseRoute(){
  const h = location.hash.replace(/^#\/?/, "").split("/");
  if (h[0] === "join" && h[1]) return { name: "join", code: h[1] };
  if (h[0] === "league" && h[1]) return { name: "league", id: h[1], tab: h[2] || "draft" };
  if (h[0] === "create") return { name: "create" };
  return { name: "home" };
}
window.addEventListener("hashchange", () => go());
function go(){
  route = parseRoute(); clearInterval(poller); clearInterval(ticker); poller = ticker = null;
  if (!CFG.url || !CFG.anonKey){ $("cfg-missing").classList.remove("hidden"); }
  if (route.name === "join") return joinCode(route.code);
  if (route.name === "create") return renderCreate();
  if (route.name === "league") return openLeague(route.id);
  renderHome();
}

/* ---------- home ---------- */
function renderHome(){
  $("h-team").textContent = ""; $("h-phase").textContent = "Home";
  const mine = codes();
  $("view").innerHTML = `
    <div class="panel"><h2>Your leagues</h2>
      ${mine.length ? `<div class="tw"><table><tbody>${mine.map(c => `<tr><td><a href="#/league/${esc(c.league_id)}">${esc(c.league || "League")}</a></td>
        <td class="pos">${c.commish ? "commissioner" : esc(c.team || "team " + (c.slot + 1))}</td><td class="pos mono">${esc(c.code)}</td>
        <td><button class="mini" data-forget="${esc(c.code)}">Forget</button></td></tr>`).join("")}</tbody></table></div>`
      : `<p>No leagues on this device yet.</p>`}
    </div>
    <div class="panel"><h2>Join a league</h2>
      <p>Enter the 8-character team code your commissioner sent you. It works in the browser and in the installed app.</p>
      <div class="row"><input type="text" id="j-code" maxlength="8" placeholder="e.g. K7M2QX9P" style="text-transform:uppercase;width:160px">
        <button class="act primary" id="j-go">Join</button><span class="err" id="j-err"></span></div>
    </div>
    <div class="panel"><h2>Start a league</h2><p>Set the rules, get a link for every team, and send them out. You become the commissioner.</p>
      <a class="act primary" href="#/create" style="display:inline-block;text-decoration:none">Create a league</a></div>
    <p class="hint">Install it: on iPhone, Share → Add to Home Screen; on Android, the browser menu → Install app. Then open it and enter your team code once.</p>`;
  $("j-go").onclick = () => { const c = $("j-code").value.trim().toUpperCase(); if (c) location.hash = "#/join/" + c; };
  $("j-code").onkeydown = e => { if (e.key === "Enter") $("j-go").click(); };
  document.querySelectorAll("[data-forget]").forEach(b => b.onclick = () => { forget(b.dataset.forget); renderHome(); });
}
async function joinCode(code){
  $("view").innerHTML = `<div class="panel"><p>Checking code…</p></div>`;
  try {
    const w = await rpc("whoami", { p_code: code });
    if (!w) throw new Error("That code doesn't match any team or league.");
    const st = await rpc("league_state", { p_league: w.league_id });
    saveCode({ code: code.toUpperCase(), league_id: w.league_id, slot: w.slot, commish: w.commish, league: st.league.name,
               team: w.commish ? null : (st.teams[w.slot] || {}).name });
    location.replace(`#/league/${w.league_id}/${w.commish ? "league" : "draft"}`);
  } catch(e){
    $("view").innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p><a href="#/">Back</a></div>`;
  }
}

/* ---------- create ---------- */
function localInput(d){ const z = new Date(d - d.getTimezoneOffset() * 60e3); return z.toISOString().slice(0, 16); }
function renderCreate(){
  $("h-phase").textContent = "New league";
  const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(20, 0, 0, 0);
  $("view").innerHTML = `<div class="panel"><h2>Create a league</h2>
    <div class="settings">
      <label class="fld">League name <input type="text" id="c-name" maxlength="60" value="Quad League 2027"></label>
      <label class="fld">Teams <input type="number" id="c-teams" min="2" max="16" step="1" value="12" style="width:90px"></label>
      <label class="fld">Shared bench <select id="c-bench"><option>16</option><option selected>18</option><option>20</option></select></label>
      <label class="fld">Calendar <select id="c-cal"><option value="A" selected>Calendar year · Jan 1–Dec 31, 2027</option><option value="C">NFL to NFL</option><option value="B">NFL to World Series</option></select></label>
      <label class="fld">Pick clock <select id="c-clock"><option value="1">1 hour</option><option value="4">4 hours</option><option value="8">8 hours</option><option value="12" selected>12 hours</option><option value="24">24 hours</option></select></label>
      <label class="fld">Draft opens <input type="datetime-local" id="c-start" value="${localInput(start)}"></label>
    </div>
    <div class="checks">
      <label class="chk"><input type="checkbox" id="c-night" checked><span>Pause the clock overnight<em>Midnight to 8am Eastern doesn't count against anyone's clock.</em></span></label>
      <label class="chk"><input type="checkbox" id="c-catcher" checked><span>Dedicated MLB catcher slot<em>C · INF×2 · OF×3 · P×4</em></span></label>
      <label class="chk"><input type="checkbox" id="c-kickers"><span>Kickers package<em>A K slot replaces the third FLEX; two kicker rounds after the main draft.</em></span></label>
      <label class="chk"><input type="checkbox" id="c-coaches"><span>Coaches package<em>Fill a sport's 10-man lineup and you draft that sport's coach (team) next; first to fill a lineup picks first. Bonus points on how his team does.</em></span></label>
    </div>
    <h3 style="margin-top:18px">After the draft</h3>
    <div class="settings">
      <label class="fld">Roster moves <select id="c-tx"><option value="none" selected>None: straight best ball</option><option value="waivers">Waivers</option><option value="trades">Trades</option><option value="both">Waivers and trades</option></select></label>
      <label class="fld" id="c-wv-l">Waiver order <select id="c-wv"><option value="faab">FAAB (blind bidding)</option><option value="inverse">Inverse standings</option></select></label>
      <label class="fld" id="c-faab-l">FAAB budget ($) <input type="number" id="c-faab" min="0" max="100000" step="1" value="1000" style="width:110px"></label>
    </div>
    <p class="hint" id="c-note" style="margin-top:12px"></p>
    <div class="row" style="margin-top:12px"><button class="act primary" id="c-go">Create league</button><span class="err" id="c-err"></span></div></div>`;
  const note = () => {
    const st = createSettings(), R = E.roundsFor(st);
    const tx = st.tx, w = tx.mode === "waivers" || tx.mode === "both";
    $("c-wv-l").classList.toggle("hidden", !w); $("c-faab-l").classList.toggle("hidden", !w || tx.waiver !== "faab");
    $("c-note").textContent = `${R} rounds × ${st.teams} teams = ${R * st.teams} picks. ` + (tx.mode === "none" ? "Straight best ball: no trades or waivers after the draft."
      : `${w ? (tx.waiver === "faab" ? `Waivers by blind FAAB bid ($${tx.faab} each)` : "Waivers by inverse standings") : ""}${tx.mode === "both" ? " and trades" : tx.mode === "trades" ? "Trades" : ""} after the draft.`);
  };
  ["c-teams","c-bench","c-kickers","c-coaches","c-tx","c-wv","c-faab"].forEach(id => $(id).oninput = $(id).onchange = note); note();
  $("c-go").onclick = async () => {
    $("c-go").disabled = true; $("c-err").textContent = "";
    try {
      const st = createSettings(); if (!(st.teams >= 2 && st.teams <= 16)) throw new Error("Teams must be 2 to 16.");
      const plan = E.draftPlan(st, st.seed).map(x => x.t);
      const r = await rpc("create_league", { p_name: $("c-name").value, p_settings: st, p_plan: plan, p_clock: +$("c-clock").value,
        p_pause: $("c-night").checked, p_start: new Date($("c-start").value).toISOString() });
      saveCode({ code: r.commish_code, league_id: r.league_id, slot: null, commish: true, league: $("c-name").value });
      location.hash = `#/league/${r.league_id}/league`;
      toast("League created. Send each team its link from this page.");
    } catch(e){ $("c-err").textContent = e.message; $("c-go").disabled = false; }
  };
}
function createSettings(){
  return { seed: Math.floor(Math.random() * 1e9), teams: +$("c-teams").value, bench: +$("c-bench").value, calendar: $("c-cal").value,
           catcherSlot: $("c-catcher").checked, kickers: $("c-kickers").checked, coaches: $("c-coaches").checked, coachEarned: true, startWeek: 1, transactions: false,
           tx: { mode: $("c-tx").value, waiver: $("c-wv").value, faab: Math.max(0, Math.floor(+$("c-faab").value || 0)) } };
}

/* ---------- league data ---------- */
let L = null;   // {id, st (server state), settings, pool, byId, all, coaches, val, plan, rosters, me, commish, deadline, ...}
async function openLeague(id){
  if (!L || L.id !== id){ L = { id }; $("view").innerHTML = `<div class="panel"><p>Loading league…</p></div>`; }
  try { await refresh(true); } catch(e){ $("view").innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p><a href="#/">Back</a></div>`; return; }
  poller = setInterval(poll, 15000);
  ticker = setInterval(tick, 1000);
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && L && route.name === "league") refresh().catch(() => {}); });

// Poll a tiny fingerprint; download the full league only when something changed (or once a minute for the clock).
async function poll(){
  if (document.visibilityState !== "visible" || !L) return;
  try { const rev = await rpc("league_rev", { p_league: L.id }); if (rev !== L.rev){ L.rev = rev; await refresh(true); } else tick(); } catch(e){}
}
async function refresh(force){
  const st = await rpc("league_state", { p_league: L.id });
  if (!st || !st.league) throw new Error("League not found.");
  const sig = JSON.stringify([st.picks.length, st.writeins.length, st.teams, st.league, st.scores.length, st.holdings.length, st.claims.length, st.trades.map(t => t.status)]);
  L.skew = new Date(st.now) - Date.now();
  if (!force && sig === L.sig){ tick(); return; }
  const first = !L.st || L.st.writeins.length !== st.writeins.length || L.seed !== st.league.settings.seed;
  L.sig = sig; L.st = st; L.seed = st.league.settings.seed;
  L.settings = Object.assign({ startWeek: 1, transactions: false }, st.league.settings);
  L.code = teamCode(L.id); L.cc = commishCode(L.id);
  L.me = L.code ? (codes().find(c => c.code === L.code) || {}).slot : null;
  if (first) buildPool();
  L.plan = E.draftPlan(L.settings, L.settings.seed);
  // rosters right now come from holdings: drafted players, minus moves that have happened, plus arrivals
  const nowT = Date.now() + L.skew, on = h => (h.since === null || +new Date(h.since) <= nowT) && (h.until === null || +new Date(h.until) > nowT);
  L.rosters = Array.from({ length: L.settings.teams }, () => []);
  // during the draft the server sends no holdings (rosters are just the picks)
  const holds = st.holdings.length ? st.holdings : st.picks.map(p => ({ slot: p.slot, id: p.id, since: null, until: null }));
  for (const h of holds) if (on(h)) L.rosters[h.slot].push(h.id);
  L.pendingIn = st.holdings.filter(h => h.since !== null && +new Date(h.since) > nowT);
  L.pendingOut = st.holdings.filter(h => h.until !== null && +new Date(h.until) > nowT);
  L.taken = new Set(st.picks.map(p => p.id).concat(st.holdings.filter(h => h.until === null || +new Date(h.until) > nowT).map(h => h.id)));
  L.tx = L.settings.tx || { mode: "none" };
  // on the clock: the next snake pick (same rule as ql_clock). Coach picks are free picks outside the
  // snake: a team that fills a sport's lineup takes that sport's coach whenever it's first in line.
  const np = st.picks.filter(p => (p.kind || "player") === "player").length;
  L.owed = (st.league.owed || []).slice().sort((a, b) => a.n - b.n);
  L.coachLine = {}; for (const o of L.owed) if (!L.coachLine[o.sport]) L.coachLine[o.sport] = o;
  L.n = st.picks.length; L.np = np; L.total = L.plan.length;
  L.slotNow = np < L.plan.length ? L.plan[np] : null;
  L.done = !L.slotNow && !L.owed.length;
  L.started = Date.now() + L.skew >= +new Date(st.league.draft_start);
  L.deadline = !L.slotNow || st.league.paused ? null : C.deadline(new Date(st.picks.length ? +new Date(st.league.clock_from) : Math.max(+new Date(st.league.clock_from), +new Date(st.league.draft_start))), +st.league.clock_hours, st.league.pause_overnight);
  if (L.code && L.me !== null && L.me !== undefined){ try { L.mine = await rpc("my_team", { p_code: L.code }); } catch(e){} }
  // keep the saved names fresh for the home list
  const saved = codes().find(c => c.code === L.code || c.code === L.cc);
  if (saved){ saved.league = st.league.name; if (!saved.commish) saved.team = (st.teams[saved.slot] || {}).name; saveCode(saved); }
  render();
  maybeAutoPick();
}
/* Keep the draft moving: when the team on the clock has auto-draft on, any league member's
   open browser makes its pick (the server checks the team really is on auto-draft, and a
   race between two browsers just fails one of them). The 10-minute job covers the rest. */
let autoBusy = false;
async function maybeAutoPick(){
  if (autoBusy || L.done || !L.started || L.st.league.paused || !(L.code || L.cc)) return;
  // free coach picks for teams on full auto that are first in line
  const co = Object.values(L.coachLine).find(o => (L.st.teams[o.slot] || {}).auto === "full");
  if (co){ const c = bestCoach(co.sport); if (c){ autoBusy = true; try { await rpc("auto_coach_for", { p_code: L.code || L.cc, p_slot: co.slot, p_coach: c.id }); } catch(e){} autoBusy = false; refresh(true).catch(() => {}); return; } }
  const sl = L.slotNow; if (!sl) return;
  const team = L.st.teams[sl.t]; if (!team || team.auto === "off") return;
  const p = suggest(sl.t, false, team.aq || [], team.auto === "full"); if (!p) return;
  autoBusy = true;
  await new Promise(r => setTimeout(r, 400 + Math.random() * 1600));
  try { await rpc("auto_pick_for", { p_code: L.code || L.cc, p_player: p.id, p_n: L.np, p_completes: completesFor(sl.t, p) }); } catch(e){}
  autoBusy = false;
  refresh(true).catch(() => {});
}
const bestCoach = sp => L.coaches.filter(c => c.sport === sp && !L.taken.has(c.id)).sort((a, b) => E.coachEV(b) - E.coachEV(a))[0];
// Can this browser take the coach pick for sport sp right now? Returns the team slot, else null.
function coachTurn(sp){
  const o = L.coachLine[sp]; if (!o) return null;
  if (L.me === o.slot && L.code) return o.slot;
  return L.cc ? o.slot : null;
}
async function takeCoach(id){
  const c = L.byId.get(id), slot = coachTurn(c.sport); if (slot === null) return;
  try {
    if (L.me === slot && L.code) await rpc("make_coach_pick", { p_code: L.code, p_coach: id });
    else await rpc("commish_coach_pick", { p_code: L.cc, p_slot: slot, p_coach: id });
    toast(`${teamName(slot)} takes ${c.name} (${c.sport} coach).`);
  } catch(e){ toast(e.message); }
  await refresh(true);
}
function nextSeasonStart(sp){ const s = E.CALENDARS[L.settings.calendar].weeks[sp]; return s.length > 1 ? s[s.length - 1][0] : E.CALENDARS[L.settings.calendar].len + 1; }
function buildPool(){
  const pool = E.parseSnapshot(window.QuadSnapshot);
  E.prepareLeague(pool, window.QuadSnapshot);             // loads calendars before prospects need them
  for (const w of L.st.writeins){
    if (!pool[w.sport] || pool[w.sport].some(p => p.id === w.id)) continue;
    pool[w.sport].push(Object.assign({}, w, { pos: (w.pos || []).slice(), prospect: true, startWeek: w.startMode === "now" ? 0 : nextSeasonStart(w.sport) }));
  }
  E.prepareLeague(pool, window.QuadSnapshot);
  L.pool = pool;
  L.coaches = SPORTS.flatMap(sp => E.coachesFrom(window.QuadSnapshot)[sp]);
  L.byId = new Map(); for (const sp of SPORTS) for (const p of pool[sp]) L.byId.set(p.id, p); for (const c of L.coaches) L.byId.set(c.id, c);
  L.all = SPORTS.flatMap(sp => pool[sp]).filter(p => L.settings.kickers || !E.isK(p));
  L.val = E.makeValuer(pool, L.settings);
  const v = L.val; L.sorted = L.all.slice().sort((a,b) => v.vor(b) - v.vor(a));
  L.ovr = new Map(); L.sorted.filter(p => !E.isK(p)).forEach((p, i) => L.ovr.set(p.id, i + 1));
  L.srank = new Map(); for (const sp of SPORTS) pool[sp].slice().sort((a,b) => v.proj(b) - v.proj(a)).forEach((p, i) => L.srank.set(p.id, i + 1));
  L.bound = { vor: v.vor, slack: 4 * 0.01 * Math.max(...L.all.map(p => v.proj(p))) };
  L.scorer = E.botScorer(v, L.settings, L.settings.seed, 0, 0);
}
const roster = t => (L.rosters[t] || []).map(id => L.byId.get(id) || { id, name: id.split(":").slice(1).join(":"), sport: id.split(":")[0], pos: ["?"], team: "", missing: true });
const teamName = t => (L.st.teams[t] || {}).name || `Team ${t + 1}`;
const mainLeft = t => E.mainRounds(L.settings) - roster(t).filter(p => !p.coach && !E.isK(p)).length;
function legal(t, p){
  const sl = L.slotNow; if (!sl || !p || L.taken.has(p.id) || p.missing) return false;
  if (sl.phase === "K") return E.isK(p);
  if (sl.phase === "C") return !!p.coach && p.sport === sl.sport;
  return E.canTake(p, E.rosterState(roster(t), L.settings), L.settings, mainLeft(t));
}
// The engine's pick for team t right now: a queue first (if given), then best fit on the board.
function suggest(t, useQueue, queue, useBoard = true){
  const sl = L.slotNow; if (!sl) return null;
  const q = queue || (useQueue && L.mine && t === L.me ? L.mine.queue : null);
  for (const id of q || []){ const p = L.byId.get(id); if (legal(t, p)) return p; }
  if (!useBoard) return null;
  if (sl.phase !== "main") return E.chooseSpecial((sl.phase === "K" ? L.all : L.coaches).filter(p => !L.taken.has(p.id)), sl.phase, sl.sport, L.val);
  return E.choosePick(L.sorted.filter(p => !L.taken.has(p.id)), roster(t), L.settings, mainLeft(t), L.scorer, L.bound);
}
const canPickNow = () => L.started && !L.done && !L.st.league.paused && ((L.me !== null && L.me !== undefined && L.slotNow.t === L.me) || !!L.cc);
const pickingFor = () => L.slotNow ? L.slotNow.t : -1;
// Sport whose lineup this pick fills (earns a coach pick with the coaches package), else null.
const completesFor = (t, p) => E.completesLineup(roster(t).filter(x => !x.coach), p, L.settings);
async function draft(id){
  const p = L.byId.get(id), t = pickingFor();
  if (!legal(t, p)) return toast("That pick isn't legal for this roster.");
  try {
    const c = completesFor(t, p);
    if (L.me === t && L.code) await rpc("make_pick", { p_code: L.code, p_player: id, p_n: L.np, p_completes: c });
    else if (L.cc) await rpc("commish_pick", { p_code: L.cc, p_player: id, p_n: L.np, p_completes: c });
    else return;
    if (c && L.settings.coaches){ boardSport = "C:" + c; toast(`${teamName(t)} filled the ${c} lineup: free ${c} coach pick. The next team is on the clock.`); }
    else toast(`Drafted ${p.name}.`);
  } catch(e){ toast(e.message); }
  await refresh(true);
}
async function saveTeam(patch){
  try { L.mine = await rpc("set_team", Object.assign({ p_code: L.code, p_name: null, p_auto: null, p_queue: null, p_watch: null }, patch)); }
  catch(e){ toast(e.message); }
  await refresh(true);
}

/* ---------- player helpers ---------- */
const injTitle = i => `${i.status}${i.ret ? ", expected back " + i.ret : ""}`;
const who = p => `${esc(p.name)}${p.team ? ` <span class="club">${esc(p.team)}</span>` : ""}` +
  (p.prospect ? ` <span class="tag pro" title="Prospect added by a team; projection is theirs">prospect</span>` : "") +
  (p.inj ? ` <span class="tag inj" title="${esc(injTitle(p.inj))}">${p.inj.status === "Injured Reserve" ? "IR" : esc(p.inj.status.replace(/-Day-IL/, "d IL"))}</span>` : "");
const shortName = n => { const w = n.split(" "); return w.length > 1 ? `${w[0][0]}. ${w.slice(1).join(" ")}` : n; };
function slotFill(t, sp){
  const v = L.val, mine = roster(t).filter(p => p.sport === sp && !p.coach && !p.missing), used = new Set();
  return E.expandSlots(sp, L.settings).map(sl => {
    const p = mine.filter(x => !used.has(x.id) && x.pos.some(q => sl.elig.includes(q))).sort((a,b) => v.proj(b) - v.proj(a))[0];
    if (p) used.add(p.id); return { slot: sl.name, p };
  });
}
function fmtLeft(ms){
  if (ms <= 0) return "0:00";
  const h = Math.floor(ms / 3600e3), m = Math.floor(ms % 3600e3 / 60e3), s = Math.floor(ms % 60e3 / 1e3);
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}:${String(s).padStart(2, "0")}`;
}
const when = d => new Date(d).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/* ---------- render ---------- */
function render(){
  const TABS = [["draft","Draft"],["teams","Teams"]].concat(L.tx.mode !== "none" ? [["moves","Moves"]] : []).concat([["standings","Standings"],["rules","Rules"],["league","League"]]);
  const tab = route.tab || "draft", lg = L.st.league;
  $("h-team").innerHTML = `${esc(lg.name)}${L.me !== null && L.me !== undefined ? ` · <b>${esc(teamName(L.me))}</b>` : L.cc ? " · <b>commissioner</b>" : " · watching"}`;
  $("h-phase").textContent = L.done ? "Draft complete" : !L.started ? "Draft opens " + when(lg.draft_start) : lg.paused ? "Draft paused" : `Pick ${L.np + 1} of ${L.total}`;
  $("view").innerHTML = `<nav role="tablist">${TABS.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${k === tab}">${l}</button>`).join("")}</nav><div id="tab"></div>`;
  document.querySelectorAll("nav [data-tab]").forEach(b => b.onclick = () => { location.hash = `#/league/${L.id}/${b.dataset.tab}`; });
  ({ draft: renderDraft, teams: renderTeams, moves: renderMoves, standings: renderStandings, rules: renderRules, league: renderLeagueTab }[tab] || renderDraft)();
  tick();
}
function tick(){
  const el = $("clock-t"); if (!el || !L || !L.st) return;
  const now = Date.now() + (L.skew || 0), lg = L.st.league;
  if (!L.started){ el.textContent = fmtLeft(+new Date(lg.draft_start) - now); if (+new Date(lg.draft_start) <= now) refresh(true).catch(() => {}); return; }
  if (!L.deadline){ el.textContent = "—"; return; }
  const left = +L.deadline - now; el.textContent = left > 0 ? fmtLeft(left) : "time's up";
  $("clock").classList.toggle("late", left <= 0);
  const sleeping = lg.pause_overnight && C.asleep(now);
  $("clock-n").textContent = left > 0 ? `${sleeping ? "clock paused overnight · " : ""}due ${when(L.deadline)}` : "auto-pick runs within about 15 minutes";
}

function renderDraft(){
  const lg = L.st.league, sl = L.slotNow, onMe = sl && L.me === sl.t, T = L.settings.teams;
  const rec = canPickNow() ? suggest(pickingFor(), true) : null;
  const where = sl ? (sl.phase === "C" ? `${sl.sport} coach pick (earned by filling the ${sl.sport} lineup)` : `Round ${sl.round + 1}${sl.phase === "K" ? " (kickers)" : ""}`) + ` · pick ${L.np + 1} of ${L.total}` : "";
  const mineState = L.me !== null && L.me !== undefined ? E.rosterState(roster(L.me), L.settings) : null;
  let until = null; if (L.me !== null && L.me !== undefined && !L.done) for (let k = L.np; k < L.plan.length; k++) if (L.plan[k].t === L.me){ until = k - L.np; break; }
  $("tab").innerHTML = `
    <div class="panel clock ${onMe ? "me" : ""}" id="clock">
      ${L.done ? `<b>Draft complete.</b><span class="hint">Scores post every Tuesday on the Standings tab.</span>`
      : !L.started ? `<span class="hint">Draft opens ${esc(when(lg.draft_start))}</span><b class="t" id="clock-t"></b>`
      : `<span><span class="hint">On the clock</span><br><b style="font-size:17px">${esc(teamName(sl.t))}</b>${onMe ? ` <span class="tag NFL">you</span>` : ""}</span>
         <span><span class="hint">${esc(where)}</span><br><b class="t" id="clock-t"></b></span>
         <span class="hint" id="clock-n"></span>${lg.paused ? `<b class="bd">Paused by the commissioner</b>` : ""}
         ${!onMe && until !== null ? `<span class="hint">Your next pick: ${until === 0 ? "now" : `in ${until} pick${until === 1 ? "" : "s"}`}</span>` : ""}`}
    </div>
    ${rec ? `<div class="panel rec"><span class="hint">${onMe ? "Best pick for you" : "Commissioner: pick for " + esc(teamName(sl.t))}</span><span class="big">${who(rec)}</span>
      <span class="tag ${rec.sport}">${rec.sport}</span><span class="hint">${rec.coach ? esc(rec.club) : `${rec.sport} #${L.srank.get(rec.id)} · overall #${L.ovr.get(rec.id) || "–"} · proj ${f0(L.val.proj(rec))}`}</span>
      <button class="act primary" data-pick="${esc(rec.id)}">Draft ${esc(rec.name)}</button></div>` : ""}
    ${L.settings.coaches && L.owed.length ? coachPanel() : ""}
    ${L.mine && !L.done ? myLists() : ""}
    <div class="panel gridpanel"><div class="row" style="justify-content:space-between;margin-bottom:8px"><h3 style="margin:0">Draft board</h3>
      <span class="legend"><span class="sw s-NFL"></span>NFL <span class="sw s-NBA"></span>NBA <span class="sw s-NHL"></span>NHL <span class="sw s-MLB"></span>MLB</span></div>
      <div class="gridwrap" id="d-gridwrap"><table class="grid" id="d-grid"></table></div></div>
    <div class="cols draftcols">
      <div class="panel"><div class="row" style="justify-content:space-between;margin-bottom:10px"><h3 style="margin:0">Available</h3>
        <div class="row"><input type="search" id="d-search" placeholder="Player or club (PHI)" style="width:170px" value="${esc(boardQ)}">
        <select id="d-rank"><option value="vor">Overall value</option><option value="fit">Best for my roster</option><option value="proj">Projected points</option></select></div></div>
        <div class="row" style="margin-bottom:10px"><div class="sportbtns" id="draftsports" style="margin:0"></div><select id="d-filter" aria-label="Position"></select></div>
        <div class="tw scroll"><table id="d-board"></table></div></div>
      <div class="panel"><h3>${L.me !== null && L.me !== undefined ? "My roster" : "Rosters"} <span class="hint">${mineState ? `${mineState.required} starting spots open` : ""}</span></h3>
        ${L.me !== null && L.me !== undefined ? `<div id="d-slots"></div>` : `<p class="hint">Open the Teams tab to see any roster.</p>`}</div>
    </div>
    <div class="panel"><h3>Pick log</h3><div class="tw scroll" style="max-height:260px"><table id="d-log"></table></div></div>
    ${renderProspectForm()}`;
  renderGrid(); renderBoard(); if (L.me !== null && L.me !== undefined) renderSlots(L.me, "d-slots"); renderLog();
  document.querySelectorAll("[data-pick]").forEach(b => b.onclick = () => draft(b.dataset.pick));
  wireLists();
  document.querySelectorAll(".panel [data-coach]").forEach(b => b.onclick = () => takeCoach(b.dataset.coach));
  document.querySelectorAll("[data-coachtab]").forEach(b => b.onclick = () => { boardSport = "C:" + b.dataset.coachtab; renderBoard(); });
  wireProspects();
}
/* Free coach picks: owed in the order lineups were filled, one line per sport. */
function coachPanel(){
  const mine = SPORTS.filter(sp => coachTurn(sp) !== null && L.coachLine[sp]);
  const rows = SPORTS.filter(sp => L.coachLine[sp]).map(sp => { const o = L.coachLine[sp], waiting = L.owed.filter(x => x.sport === sp && x !== o).map(x => teamName(x.slot));
    const due = C.deadline(new Date(o.at), +L.st.league.clock_hours, L.st.league.pause_overnight);
    return `<p style="margin:3px 0;font-size:13px"><span class="tag ${sp}">${sp}</span> <b>${esc(teamName(o.slot))}</b> picks a coach now <span class="pos">(auto-picked ${esc(when(due))} if not)</span>${waiting.length ? ` <span class="pos">· then ${waiting.map(esc).join(", ")}</span>` : ""}</p>`; }).join("");
  const pick = mine.map(sp => `<div style="margin-top:10px"><span class="hint">${L.me === L.coachLine[sp].slot ? "Your" : esc(teamName(L.coachLine[sp].slot)) + "'s"} ${sp} coach (free pick)</span><div class="row" style="margin-top:4px">` +
    L.coaches.filter(c => c.sport === sp && !L.taken.has(c.id)).sort((a, b) => E.coachEV(b) - E.coachEV(a)).slice(0, 6)
      .map(c => `<button class="mini" data-coach="${esc(c.id)}" title="${esc(c.club)} · expected bonus ${f0(E.coachEV(c))}">${esc(c.team)} · ${esc(c.name)}</button>`).join(" ") +
    ` <button class="mini" data-coachtab="${sp}">All ${sp} coaches</button></div></div>`).join("");
  return `<div class="panel${mine.length ? " rec" : ""}" style="display:block"><h3>Coach picks</h3>${rows}${pick}</div>`;
}
/* My queue (picks I'd take, in order; auto-draft uses it) and watchlist (players I'm
   tracking, no order). Both drop players as soon as anyone drafts them. */
const AUTO_HELP = { off: "You make every pick. If your clock runs out, the computer takes your top queued player, else the best fit.",
  queue: "When you're up and a queued player is still there, he's taken right away. Queue empty: you pick, or the clock runs.",
  full: "When you're up, the computer picks right away: your queue first, then the best player on the rankings that fits your roster (it fills open starting slots instead of stacking one position)." };
function myLists(){
  const row = (id, i, list) => { const p = L.byId.get(id); if (!p) return "";
    const up = list === "queue" ? `<button class="mini" data-up="${i}" ${i ? "" : "disabled"} title="Move up">↑</button> ` : `<button class="mini" data-toq="${esc(id)}" title="Add to queue">+Q</button> `;
    return `<div class="qrow"><span class="pos">${list === "queue" ? i + 1 : "★"}</span><span>${who(p)} <span class="tag ${p.sport}">${p.sport}</span> <span class="pos">${p.pos.join("/")} · ovr ${L.ovr.get(p.id) || "–"}</span></span>
      <span>${up}<button class="mini" data-rm${list === "queue" ? "q" : "w"}="${esc(id)}" title="Remove">✕</button></span></div>`; };
  const q = (L.mine.queue || []).filter(id => !L.taken.has(id)), w = (L.mine.watch || []).filter(id => !L.taken.has(id));
  return `<div class="cols"><div class="panel"><div class="row" style="justify-content:space-between;margin-bottom:6px"><h3 style="margin:0">Queue <span class="hint">${q.length}</span></h3>
      <label class="fld" style="flex-direction:row;align-items:center;gap:8px">Auto-draft <select id="q-auto">${[["off","Off"],["queue","Queue auto"],["full","Full auto"]].map(([v, l]) => `<option value="${v}"${L.mine.auto === v ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
      <p class="hint" style="margin:0 0 6px">${esc(AUTO_HELP[L.mine.auto] || "")}</p>
      ${q.map((id, i) => row(id, i, "queue")).join("") || `<p class="hint" style="margin:0">Empty. Tap +Q on a player to line him up.</p>`}</div>
    <div class="panel"><h3>Watchlist <span class="hint">${w.length}</span></h3>
      ${w.map((id, i) => row(id, i, "watch")).join("") || `<p class="hint" style="margin:0">Empty. Tap ☆ on a player to watch him.</p>`}</div></div>`;
}
function wireLists(){
  const qa = $("q-auto"); if (qa) qa.onchange = () => saveTeam({ p_auto: qa.value });
  const q = () => (L.mine.queue || []).filter(id => !L.taken.has(id));
  document.querySelectorAll("[data-up]").forEach(b => b.onclick = () => { const a = q(), i = +b.dataset.up; [a[i-1], a[i]] = [a[i], a[i-1]]; saveTeam({ p_queue: a }); });
  document.querySelectorAll("[data-rmq]").forEach(b => b.onclick = () => saveTeam({ p_queue: q().filter(id => id !== b.dataset.rmq) }));
  document.querySelectorAll("[data-rmw]").forEach(b => b.onclick = () => saveTeam({ p_watch: (L.mine.watch || []).filter(id => id !== b.dataset.rmw) }));
  document.querySelectorAll("[data-toq]").forEach(b => b.onclick = () => saveTeam({ p_queue: q().concat([b.dataset.toq]) }));
}
let boardSport = "ALL", boardQ = "", boardPos = "", boardRank = "vor";
function renderBoard(){
  const sl = L.slotNow, t = pickingFor(), v = L.val;
  if (sl && sl.phase === "K") boardSport = "K"; else if (boardSport === "K") boardSport = "ALL";
  const tabs = ["ALL", ...SPORTS].concat(L.settings.kickers ? ["K"] : []).concat(L.settings.coaches ? SPORTS.map(x => "C:" + x) : []);
  $("draftsports").innerHTML = tabs.map(x => `<button data-sp="${x}" aria-pressed="${boardSport === x}">${x === "ALL" ? "All" : x === "K" ? "Kickers" : x.startsWith("C:") ? x.slice(2) + " coaches" : x}</button>`).join("");
  $("draftsports").querySelectorAll("button").forEach(b => b.onclick = () => { boardSport = b.dataset.sp; boardPos = ""; renderBoard(); });
  const sportSel = SPORTS.includes(boardSport) ? boardSport : null;
  const posOpts = sportSel ? [...new Set(L.pool[sportSel].flatMap(p => p.pos))].filter(x => L.settings.kickers || x !== "K").sort() : [];
  $("d-filter").innerHTML = `<option value="">All positions</option>` + posOpts.map(p => `<option${p === boardPos ? " selected" : ""}>${p}</option>`).join("");
  $("d-filter").disabled = !sportSel; $("d-rank").value = boardRank;
  $("d-filter").onchange = () => { boardPos = $("d-filter").value; renderBoard(); };
  $("d-rank").onchange = () => { boardRank = $("d-rank").value; renderBoard(); };
  $("d-search").oninput = () => { boardQ = $("d-search").value; renderBoard(); };
  const q = norm(boardQ.trim()), club = q && SPORTS.some(sp => window.QuadSnapshot.teams[sp].some(c => c.toLowerCase() === q));
  const pickable = canPickNow(), inQ = new Set(L.mine ? L.mine.queue : []), inW = new Set(L.mine ? L.mine.watch : []);
  const act = p => p.coach ? (coachTurn(p.sport) !== null && !L.taken.has(p.id) ? `<button class="mini" data-coach="${esc(p.id)}">Take</button>` : "") :
    (pickable && legal(t, p) ? `<button class="mini" data-pick="${esc(p.id)}">Draft</button> ` : "") +
    (L.mine && !p.coach && !L.done ? (inQ.has(p.id) ? `<span class="pos" title="In your queue">Q</span> ` : `<button class="mini" data-q="${esc(p.id)}" title="Add to my queue">+Q</button> `) +
      (inW.has(p.id) ? `<button class="mini" data-unw="${esc(p.id)}" title="Remove from watchlist">★</button>` : `<button class="mini" data-w="${esc(p.id)}" title="Add to watchlist">☆</button>`) : "");
  if (boardSport.startsWith("C:")){
    const sp = boardSport.slice(2), rp = E.rankP(sp), N = E.PLAYOFF_N[sp], pct = x => Math.round(100 * x) + "%";
    const list = L.coaches.filter(c => c.sport === sp && !L.taken.has(c.id) && (!q || norm(c.name).includes(q) || norm(c.team) === q)).sort((a,b) => E.coachEV(b) - E.coachEV(a));
    $("d-board").innerHTML = `<thead><tr><th></th><th>Coach</th><th>Club</th><th class="n">Record</th><th class="n">Playoffs</th><th class="n">Title</th></tr></thead><tbody>` +
      list.map(c => `<tr><td>${act(c)}</td><td>${esc(c.name)}</td><td>${esc(c.team)}</td><td class="n pos">${c.record.w}-${c.record.l}${c.record.otl ? "-" + c.record.otl : ""}</td><td class="n">${pct(rp[c.teamIdx][N])}</td><td class="n">${pct(rp[c.teamIdx][1])}</td></tr>`).join("") + `</tbody>`;
  } else {
    const st = E.rosterState(roster(t >= 0 ? t : 0), L.settings);
    const key = boardRank === "proj" ? (p => v.proj(p)) : boardRank === "fit" && L.me !== null && L.me !== undefined ? (p => E.fitValue(p, E.rosterState(roster(L.me), L.settings), v, L.settings)) : (p => v.vor(p));
    const list = L.all.filter(p => !L.taken.has(p.id) && (boardSport === "ALL" ? !E.isK(p) : boardSport === "K" ? E.isK(p) : p.sport === boardSport) && (!boardPos || p.pos.includes(boardPos)) &&
      (!q || (club ? norm(p.team || "") === q : norm(p.name).includes(q)))).sort((a,b) => key(b) - key(a)).slice(0, 150);
    $("d-board").innerHTML = `<thead><tr><th></th><th class="n">Ovr</th><th>Player</th><th>Rank</th><th class="n" title="Projected games this league year">G</th><th class="n">Proj</th><th class="n hide-s">VOR</th><th class="n hide-s" title="ESPN average draft position in his sport">ADP</th></tr></thead><tbody>` +
      (list.map(p => `<tr><td>${act(p)}</td><td class="n pos">${L.ovr.get(p.id) || "–"}</td><td>${who(p)}</td><td><span class="tag ${p.sport}">${p.sport} ${L.srank.get(p.id)}</span> <span class="pos">${p.pos.join("/")}</span></td>
        <td class="n pos">${Math.round(v.games(p))}</td><td class="n">${f0(v.proj(p))}</td><td class="n hide-s">${f0(v.vor(p))}</td><td class="n pos hide-s">${p.adp ? f1(p.adp) : "–"}</td></tr>`).join("")
        || `<tr><td colspan="8">No available player matches.</td></tr>`) + `</tbody>`;
  }
  $("d-board").querySelectorAll("[data-pick]").forEach(b => b.onclick = () => draft(b.dataset.pick));
  $("d-board").querySelectorAll("[data-coach]").forEach(b => b.onclick = () => takeCoach(b.dataset.coach));
  $("d-board").querySelectorAll("[data-q]").forEach(b => b.onclick = () => saveTeam({ p_queue: (L.mine.queue || []).concat([b.dataset.q]) }));
  $("d-board").querySelectorAll("[data-w]").forEach(b => b.onclick = () => saveTeam({ p_watch: (L.mine.watch || []).concat([b.dataset.w]) }));
  $("d-board").querySelectorAll("[data-unw]").forEach(b => b.onclick = () => saveTeam({ p_watch: (L.mine.watch || []).filter(id => id !== b.dataset.unw) }));
}
let gridScrolled = -1;
function renderGrid(){
  const T = L.settings.teams, rounds = [], byPlan = new Map(), coachOf = {};
  L.plan.forEach((sl, k) => { (rounds[sl.round] ||= { sl, first: k, picks: new Array(T) }).picks[sl.t] = k; });
  let k = 0; for (const x of L.st.picks){ if ((x.kind || "player") === "coach") coachOf[x.slot + "|" + x.id.split(":")[0]] = x; else byPlan.set(k++, x); }
  const onPlan = L.slotNow ? L.np : -1, owedKey = new Set(L.owed.map(o => o.slot + "|" + o.sport));
  const cell = (x, now, mine, label) => { const p = x ? (L.byId.get(x.id) || { name: x.id.split(":").pop(), sport: x.id.split(":")[0], pos: [] }) : null;
    const cls = ["cell", p ? "s-" + p.sport : "", now ? "now" : "", mine ? "mine" : ""].join(" ");
    return `<td class="${cls}" title="${p ? esc(p.name) + (x.auto ? " (auto-pick)" : "") : label}">${p ? `<b>${esc(shortName(p.name))}</b><i>${p.coach ? "HC" : p.pos.join("/")} · ${esc(p.team || "")}${x.auto ? " · auto" : ""}</i>` : `<i class="pk">${now ? "on the clock" : label}</i>`}</td>`; };
  const head = `<thead><tr><th class="rd">Rd</th>${[...Array(T).keys()].map(t => `<th class="${t === L.me ? "mine" : ""}" title="${esc(teamName(t))}">${esc(teamName(t))}</th>`).join("")}</tr></thead>`;
  let body = rounds.map((r, ri) => `<tr data-r="${ri}"${r.sl.phase !== "main" ? ' class="special"' : ""}><th class="rd">${r.sl.phase === "main" ? ri + 1 : r.sl.phase === "K" ? "K" : r.sl.sport + " HC"}</th>` +
    r.picks.map((n, t) => cell(byPlan.get(n), n === onPlan, t === L.me, `${ri + 1}.${String(n - r.first + 1).padStart(2, "0")}`)).join("") + `</tr>`).join("");
  if (L.settings.coaches) body += SPORTS.map(sp => `<tr class="special" data-r="c${sp}"><th class="rd">${sp} HC</th>` +
    [...Array(T).keys()].map(t => cell(coachOf[t + "|" + sp], owedKey.has(t + "|" + sp), t === L.me, "fill lineup")).join("") + `</tr>`).join("");
  $("d-grid").innerHTML = head + `<tbody>${body}</tbody>`;
  const r = L.slotNow ? String(L.slotNow.round) : null;
  if (r !== null && gridScrolled !== r){ const row = $("d-grid").querySelector(`tr[data-r="${r}"]`), wrap = $("d-gridwrap"); if (row) wrap.scrollTop = Math.max(0, row.offsetTop - wrap.clientHeight / 2); gridScrolled = r; }
}
function renderSlots(t, el){
  $(el).innerHTML = `<div class="slotgrid all">` + SPORTS.map(sp => { const fill = slotFill(t, sp);
    return `<div><div class="slothead"><span class="tag ${sp}">${sp}</span><span class="hint">${fill.filter(x => x.p).length}/${fill.length}</span></div>` +
      fill.map(x => `<div class="slotrow"><span class="sn">${x.slot}</span><span${x.p ? "" : ' class="empty"'}>${x.p ? who(x.p) : "empty"}</span><span class="pos">${x.p ? f0(L.val.proj(x.p)) : ""}</span></div>`).join("") + `</div>`; }).join("") + `</div>` +
    (() => { const used = new Set(SPORTS.flatMap(sp => slotFill(t, sp).filter(x => x.p).map(x => x.p.id))), rest = roster(t).filter(p => !used.has(p.id));
      return `<h3 style="margin-top:14px">Bench & extras <span class="hint">${rest.filter(p => !p.coach && !E.isK(p)).length}/${L.settings.bench} bench</span></h3><p style="font-size:13px">${rest.map(p => `${who(p)} <span class="pos">${p.coach ? p.sport + " HC" : p.sport + " " + p.pos.join("/")}</span>`).join(" · ") || "None yet."}</p>`; })();
}
function renderLog(){
  $("d-log").innerHTML = `<thead><tr><th class="n">#</th><th>Team</th><th>Player</th><th>When</th></tr></thead><tbody>` +
    (L.st.picks.slice().reverse().slice(0, 100).map(x => { const p = L.byId.get(x.id) || { name: x.id, sport: "", pos: [] };
      return `<tr class="${x.slot === L.me ? "me" : ""}"><td class="n pos">${x.n + 1}</td><td>${esc(teamName(x.slot))}</td><td>${who(p)} <span class="tag ${p.sport}">${p.sport}</span>${x.auto ? ' <span class="pos">auto</span>' : ""}</td><td class="pos">${esc(when(x.at))}</td></tr>`; }).join("")
     || `<tr><td colspan="4">No picks yet.</td></tr>`) + `</tbody>`;
}

/* ---------- prospects ----------
   Type a college player's name and sport; the site finds him on ESPN (college or pro) and
   fills in position, school and his ESPN id. ESPN keeps that id when he turns pro, so once
   he plays in his pro league the scoring job picks up his games automatically. */
const ESPN_SPORT = { NFL: ["football", ["college-football", "nfl"]], NBA: ["basketball", ["mens-college-basketball", "nba"]],
  NHL: ["hockey", ["mens-college-hockey", "nhl"]], MLB: ["baseball", ["college-baseball", "mlb"]] };
function mapPos(sp, raw){
  raw = String(raw || "").toUpperCase();
  if (sp === "NFL") return ({ QB: "QB", RB: "RB", FB: "RB", WR: "WR", TE: "TE", K: "K", PK: "K", ATH: "WR" })[raw] || null;
  if (sp === "NBA") return ({ G: "PG/SG", PG: "PG/SG", SG: "PG/SG", F: "SF/PF", SF: "SF/PF", PF: "SF/PF", C: "C", "G-F": "SG/SF", "F-C": "PF/C" })[raw] || null;
  if (sp === "NHL") return ({ C: "C", LW: "LW", RW: "RW", D: "D", G: "G", F: "C", W: "LW" })[raw] || null;
  return ({ P: "P", SP: "P", RP: "P", RHP: "P", LHP: "P", C: "C", "1B": "1B", "2B": "2B", "3B": "3B", SS: "SS", OF: "OF", LF: "OF", CF: "OF", RF: "OF", DH: "1B", IF: "2B", INF: "2B", UT: "2B" })[raw] || null;
}
async function espnFind(sp, name){
  const [path, leagues] = ESPN_SPORT[sp];
  const r = await fetch(`https://site.web.api.espn.com/apis/common/v3/search?query=${encodeURIComponent(name)}&limit=25&type=player`).then(x => x.json());
  const hits = (r.items || []).filter(it => leagues.includes(it.league)).slice(0, 6);
  return Promise.all(hits.map(async it => {
    let pos = null, team = ((it.teamRelationships || [])[0] || {}).displayName || "", year = "";
    try { const d = await fetch(`https://site.web.api.espn.com/apis/common/v3/sports/${path}/${it.league}/athletes/${it.id}`).then(x => x.json()); const a = d.athlete || d;
      pos = (a.position || {}).abbreviation; team = (a.team || {}).displayName || team; year = a.displayExperience || ""; } catch(e){}
    return { id: String(it.id), name: it.displayName, league: it.league, rawPos: pos, pos: mapPos(sp, pos), team, year };
  }));
}
let found = [], foundSel = null, foundSport = "NFL";
function renderProspectForm(){
  if (!L.code && !L.cc) return "";
  const w = L.st.writeins;
  return `<details class="panel" id="w-panel"${found.length ? " open" : ""}><summary>Prospects (${w.length}) · add a college player who isn't in the pool</summary>
    <p style="margin-top:10px">Type his name and sport and hit Find; the site looks him up on ESPN. Anyone in the league can add one and he goes on everyone's board. He scores once he plays in his pro league inside this league year.</p>
    <div class="row" style="align-items:flex-end">
      <label class="fld">Sport <select id="w-sport">${SPORTS.map(x => `<option${x === foundSport ? " selected" : ""}>${x}</option>`).join("")}</select></label>
      <label class="fld">Name <input type="text" id="w-name" maxlength="40" placeholder="e.g. Jeremiah Smith"></label>
      <button class="act" id="w-find">Find</button><span class="hint" id="w-note"></span></div>
    <div id="w-found" style="margin-top:8px"></div>
    ${w.length ? `<div class="tw" style="margin-top:10px"><table><tbody>${w.map(x => `<tr><td>${esc(x.name)} <span class="club">${esc(x.team)}</span></td><td><span class="tag ${x.sport}">${x.sport}</span> ${esc((x.pos || []).join("/"))}</td>
      <td class="pos">${x.comp ? "like " + esc((L.byId.get(x.comp) || { name: x.comp }).name) : f1(x.ppg) + " pts/g"}${x.espn ? "" : " · not linked to ESPN"}</td><td>${L.taken.has(x.id) ? `<span class="pos">drafted</span>` : `<button class="mini" data-wrm="${esc(x.id)}">Remove</button>`}</td></tr>`).join("")}</tbody></table></div>` : ""}
  </details>`;
}
function wireProspects(){
  if (!$("w-find")) return;
  $("w-sport").onchange = () => { foundSport = $("w-sport").value; found = []; foundSel = null; showFound(); };
  const showFound = () => {
    const sp = foundSport;
    $("w-found").innerHTML = found.length ? found.map((f, i) => `<label class="chk" style="margin:4px 0"><input type="radio" name="wf" value="${i}"${i === foundSel ? " checked" : ""}><span>${esc(f.name)} · ${esc(f.team || f.league)} ${f.rawPos ? "· " + esc(f.rawPos) : ""} ${f.year ? "· " + esc(f.year) : ""}${f.pos ? "" : " <em>position not recognized; pick one below</em>"}</span></label>`).join("") +
      `<div class="settings" style="margin-top:8px"><label class="fld">Position <select id="w-pos">${[...new Set(E.expandSlots(sp, L.settings).flatMap(x => x.elig))].map(p => `<option>${p}</option>`).join("")}</select></label>
       <label class="fld">Projects like (optional) <select id="w-comp"></select></label>
       <label class="fld">Or points per game (optional) <input type="number" id="w-ppg" min="0" step="0.1"></label></div>
       <div class="row" style="margin-top:8px"><button class="act primary" id="w-add">Add to the board</button><span class="hint">No projection given: he's projected like an average starter at his position.</span></div>` : "";
    if (!found.length) return;
    const pick = () => { foundSel = +((document.querySelector('input[name="wf"]:checked') || {}).value || 0); const f = found[foundSel];
      if (f && f.pos) $("w-pos").value = f.pos.split("/")[0]; fillComp(); };
    const fillComp = () => { const pos = $("w-pos").value, comps = L.pool[sp].filter(p => p.pos.includes(pos) && !p.prospect).sort((a,b) => E.weeklyValue(b) - E.weeklyValue(a)).slice(0, 80);
      $("w-comp").innerHTML = `<option value="">—</option>` + comps.map(p => `<option value="${esc(p.id)}">${esc(p.name)} ${esc(p.team)} · ${p.ppg.toFixed(1)}/g</option>`).join(""); };
    document.querySelectorAll('input[name="wf"]').forEach(r => r.onchange = pick); $("w-pos").onchange = fillComp;
    if (foundSel === null) { foundSel = 0; document.querySelector('input[name="wf"]').checked = true; } pick();
    $("w-add").onclick = async () => {
      const f = found[foundSel], pos = $("w-pos").value, id = `${sp}:${f.name}`;
      if (L.byId.has(id)) return $("w-note").textContent = "That name is already in this sport.";
      const peers = L.pool[sp].filter(p => p.pos.includes(pos) && !p.prospect).sort((a,b) => E.weeklyValue(b) - E.weeklyValue(a)), mid = peers.slice(0, 50);
      let ppg, gpw; const comp = $("w-comp").value;
      if (comp){ const c = L.byId.get(comp); ppg = c.ppg; gpw = c.gpw; }
      else if (+$("w-ppg").value > 0){ ppg = +$("w-ppg").value; gpw = mid.length ? mid[Math.floor(mid.length / 2)].gpw : 1; }
      else { const m = mid[Math.floor(mid.length / 2)] || peers[0]; ppg = m ? m.ppg : 5; gpw = m ? m.gpw : 1; }
      const player = { id, sport: sp, name: f.name, pos: [pos], ppg, gpw, twoWay: false, team: f.team || "College", espn: f.id, startMode: "next", comp };
      try { await rpc("add_writein", { p_code: L.code || L.cc, p_player: player }); toast(`${f.name} added to the board.`); found = []; foundSel = null; L.st.writeins = []; await refresh(true); }
      catch(e){ $("w-note").textContent = e.message; }
    };
  };
  $("w-find").onclick = async () => {
    const name = $("w-name").value.trim(); if (!name) return $("w-note").textContent = "Type a name.";
    $("w-note").textContent = "Searching ESPN…"; found = []; foundSel = null; foundSport = $("w-sport").value;
    try { found = await espnFind($("w-sport").value, name); $("w-note").textContent = found.length ? "" : "No match on ESPN for that sport. Check the spelling."; }
    catch(e){ $("w-note").textContent = "Couldn't reach ESPN; try again."; }
    showFound();
  };
  $("w-name").onkeydown = e => { if (e.key === "Enter") $("w-find").click(); };
  showFound();
  document.querySelectorAll("[data-wrm]").forEach(b => b.onclick = async () => { try { await rpc("remove_writein", { p_code: L.code || L.cc, p_id: b.dataset.wrm }); L.st.writeins = []; await refresh(true); } catch(e){ toast(e.message); } });
}

/* ---------- teams ---------- */
let teamSel = null;
function renderTeams(){
  const T = L.settings.teams; if (teamSel === null || teamSel >= T) teamSel = L.me !== null && L.me !== undefined ? L.me : 0;
  $("tab").innerHTML = `<div class="row" style="margin-bottom:14px"><select id="tm">${[...Array(T).keys()].map(t => `<option value="${t}"${t === teamSel ? " selected" : ""}>${esc(teamName(t))}</option>`).join("")}</select>
    <span class="hint">${roster(teamSel).length} players. Slots show who starts on projected points; best ball re-picks the lineup every week from who actually scored.</span></div>
    ${pendingHtml(teamSel)}<div class="panel"><div id="tm-slots"></div></div>`;
  $("tm").onchange = () => { teamSel = +$("tm").value; renderTeams(); };
  renderSlots(teamSel, "tm-slots");
}

/* ---------- standings (from real weekly scores) ---------- */
function tally(){
  const T = L.settings.teams, cal = L.settings.calendar, bySport = Array.from({ length: T }, () => [0,0,0,0]), weeks = {};
  const open = new Set();
  for (const r of L.st.scores){ const si = SPORTS.indexOf(r.sport); if (si < 0) continue; bySport[r.slot][si] += +r.pts; (weeks[r.w] ||= Array.from({ length: T }, () => [0,0,0,0]))[r.slot][si] += +r.pts; if (!r.final) open.add(r.w); }
  const played = Object.keys(weeks).map(Number).filter(w => !open.has(w)), last = played.length ? Math.max(...played) : 0;
  const weekly = new Array(T).fill(0), wins = new Array(T).fill(0), all4 = new Array(T).fill(0), podium = new Array(T).fill(0), medals = Array.from({ length: T }, () => ({}));
  for (const w of played){
    const live = SPORTS.filter(sp => E.scoringLive(sp, w, cal)), tot = weeks[w].map(r => r.reduce((a,b) => a + b, 0)), top = tot.indexOf(Math.max(...tot));
    if (Math.max(...tot) > 0){ weekly[top] += E.BONUS.weeklyPerSport * live.length; wins[top]++; }
    if (live.length === 4) weeks[w].forEach((r, t) => { if (r.every(v => v > 0)) all4[t] += E.BONUS.allFour; });
  }
  SPORTS.forEach((sp, si) => {
    const order = [...Array(T).keys()].sort((a,b) => bySport[b][si] - bySport[a][si]), end = Math.max(...E.weekRange(sp, cal));
    if (last >= end && !open.size) E.BONUS.podium.forEach((b, i) => { podium[order[i]] += b; medals[order[i]][sp] = i + 1; });
  });
  const base = bySport.map(r => r.reduce((a,b) => a + b, 0)), total = base.map((v, t) => v + weekly[t] + all4[t] + podium[t]);
  return { bySport, weekly, wins, all4, podium, medals, total, rank: [...Array(T).keys()].sort((a,b) => total[b] - total[a]), last, weeks, open };
}
function renderStandings(){
  if (!L.st.scores.length){
    const w1 = new Date(E.CALENDARS[L.settings.calendar].start + "T12:00:00Z");
    $("tab").innerHTML = `<div class="panel"><h2>Standings</h2><p>No scores yet. NBA, NHL and MLB weeks run Monday to Sunday and NFL weeks Tuesday to Monday. Real scores from ESPN box scores update every morning; a week is final once its last game is in. League week 1 starts ${esc(w1.toDateString())}.</p></div>`;
    return;
  }
  const t = tally(), T = L.settings.teams;
  $("tab").innerHTML = `<div class="panel"><h2>Standings</h2><p class="hint">Through week ${t.last}. Medals: podium bonus paid when a sport's season ends.</p>
    <div class="tw"><table><thead><tr><th class="n">#</th><th>Team</th>${SPORTS.map(s => `<th class="n">${s}</th>`).join("")}<th class="n">Bonus</th><th class="n">Total</th></tr></thead><tbody>` +
    t.rank.map((tm, i) => `<tr class="${tm === L.me ? "me" : ""}"><td class="n">${i + 1}</td><td>${esc(teamName(tm))}</td>${SPORTS.map((sp, si) => `<td class="n">${f0(t.bySport[tm][si])}${t.medals[tm][sp] ? ` <span class="medal m${t.medals[tm][sp]}">${ord(t.medals[tm][sp])}</span>` : ""}</td>`).join("")}
      <td class="n pos">${f1(t.weekly[tm] + t.all4[tm] + t.podium[tm])}</td><td class="n big">${f0(t.total[tm])}</td></tr>`).join("") + `</tbody></table></div></div>
    <div class="panel"><div class="row" style="justify-content:space-between;margin-bottom:10px"><h3 style="margin:0">Week by week</h3>
      <select id="wk">${Object.keys(t.weeks).map(Number).sort((a,b) => b - a).map(w => `<option value="${w}"${w === weekSel ? " selected" : ""}>Week ${w}${t.open.has(w) ? " (in progress)" : ""}</option>`).join("")}</select></div>
      <div id="wk-body"><p class="hint">Loading…</p></div></div>`;
  if (!t.weeks[weekSel]) weekSel = Math.max(...Object.keys(t.weeks).map(Number));
  $("wk").value = String(weekSel); $("wk").onchange = () => { weekSel = +$("wk").value; renderWeek(t); }; renderWeek(t);
}
let weekSel = 0;
async function renderWeek(t){
  const w = weekSel, T = L.settings.teams; let det = [];
  try { det = await rpc("week_detail", { p_league: L.id, p_week: w }); } catch(e){}
  if (weekSel !== w || !$("wk-body")) return;
  const row = t.weeks[w], order = [...Array(T).keys()].sort((a,b) => row[b].reduce((x,y) => x + y, 0) - row[a].reduce((x,y) => x + y, 0));
  const lu = (slot, sp) => { const d = det.find(x => x.slot === slot && x.sport === sp); return d && d.lineup ? d.lineup.filter(f => f.id).map(f => `${esc((L.byId.get(f.id) || { name: f.id.split(":")[1] }).name)} ${f1(f.pts)}`).join(" · ") : ""; };
  const mineT = L.me !== null && L.me !== undefined ? L.me : order[0];
  $("wk-body").innerHTML = `<div class="tw"><table><thead><tr><th>Team</th>${SPORTS.map(s => `<th class="n">${s}</th>`).join("")}<th class="n">Week</th></tr></thead><tbody>` +
    order.map(tm => `<tr class="${tm === L.me ? "me" : ""}"><td>${esc(teamName(tm))}</td>${row[tm].map(v => `<td class="n">${v ? f1(v) : "·"}</td>`).join("")}<td class="n big">${f1(row[tm].reduce((a,b) => a + b, 0))}</td></tr>`).join("") + `</tbody></table></div>
    <h3 style="margin-top:14px">${esc(teamName(mineT))}'s lineups</h3>` + SPORTS.map(sp => { const x = lu(mineT, sp); return x ? `<p style="font-size:13px"><span class="tag ${sp}">${sp}</span> ${x}</p>` : ""; }).join("");
}

/* ---------- rules ---------- */
function renderRules(){
  const st = L.settings, cal = st.calendar, B = E.BONUS;
  const slots = sp => E.slotTable(sp, st).map(([n, c]) => c > 1 ? `${n}×${c}` : n).join(" · ");
  $("tab").innerHTML = `<div class="panel"><h2>How this league works</h2>
    <p>One snake draft for all four sports: 10 starters per sport and a ${st.bench}-man bench shared across all four (${E.roundsFor(st)} rounds). ${txRules()}</p>
    <p>${esc(E.CALENDARS[cal].label)}. NBA, NHL and MLB weeks run Monday to Sunday; NFL weeks run Tuesday to Monday. Whoever on your roster scored the most that week fills your starting slots automatically. Playoff games count for players whose club is still playing.</p>
    <div class="tw"><table><tbody>${SPORTS.map(sp => `<tr><td><span class="tag ${sp}">${sp}</span></td><td style="white-space:normal">${slots(sp)}</td></tr>`).join("")}</tbody></table></div></div>
    <div class="scoregrid">${SPORTS.map(sp => `<div class="sc"><div class="head"><span class="tag ${sp}">${sp}</span><span class="hint">${sp === "NFL" ? "standard (0.5 PPR)" : "÷ " + E.divisorFor(sp, st)}</span></div>
      <table><tbody>${E.NATIVE[sp].filter(([l]) => st.kickers || !/^(FG|Extra point|Missed FG)/.test(l)).map(([l, v]) => `<tr><td>${l}</td><td class="n">${v > 0 ? "+" : ""}${v}</td></tr>`).join("")}</tbody></table></div>`).join("")}</div>
    <div class="panel"><p>Football is the yardstick. Every other sport scores its standard values, then is divided by the number shown so each sport decides about a quarter of the title.</p>
    <h3>Bonuses</h3><p>Podium in each sport when its season ends: +${B.podium.join(" / +")}. Weekly high score: +${B.weeklyPerSport} per sport playing that week.${E.allFourWeeks(st).length ? ` Scoring in all four sports in week ${E.allFourWeeks(st).join(" or ")}: +${B.allFour}.` : ""}${st.coaches ? " Coaches: once you fill a sport's 10-man lineup, your next pick is that sport's coach (team); whoever fills a lineup first picks first. Coach bonuses are scored from how his team does (scoring to be set)." : ""}</p></div>`;
}

/* ---------- moves: waivers and trades ---------- */
const W = window.QuadWeeks, sportOf = id => id.split(":")[0];
const day = t => new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
function txRules(){
  const tx = L.tx, w = tx.mode === "waivers" || tx.mode === "both", tr = tx.mode === "trades" || tx.mode === "both";
  if (tx.mode === "none") return "No trades or waivers: the roster you draft is your season.";
  return (w ? `Waivers: ${tx.waiver === "faab" ? `blind FAAB bids from a $${tx.faab} budget (ties go to the team lower in the standings)` : "the team lowest in the standings wins"}. A claim is decided when the added player's week ends; the swap happens at the end of the later of the two players' weeks, so the dropped player plays out his week and the new one counts from his sport's next full week. ` : "") +
    (tr ? "Trades: same number of players each way; each player moves when his sport's week ends." : "");
}
function pendingHtml(t){
  const ins = L.pendingIn.filter(h => h.slot === t), outs = L.pendingOut.filter(h => h.slot === t);
  if (!ins.length && !outs.length) return "";
  const nm = id => esc((L.byId.get(id) || { name: id.split(":")[1] }).name);
  return `<div class="panel"><h3>Pending moves</h3>${ins.map(h => `<p style="margin:2px 0;font-size:13px">In: ${nm(h.id)} <span class="tag ${sportOf(h.id)}">${sportOf(h.id)}</span> <span class="pos">joins ${esc(day(h.since))}</span></p>`).join("")}
    ${outs.map(h => `<p style="margin:2px 0;font-size:13px">Out: ${nm(h.id)} <span class="tag ${sportOf(h.id)}">${sportOf(h.id)}</span> <span class="pos">leaves ${esc(day(h.until))}</span></p>`).join("")}</div>`;
}
let mvSport = "NBA", mvQ = "";
function renderMoves(){
  const tx = L.tx, wv = tx.mode === "waivers" || tx.mode === "both", tr = tx.mode === "trades" || tx.mode === "both", me = L.me, isMe = me !== null && me !== undefined;
  if (!L.done){ $("tab").innerHTML = `<div class="panel"><h2>Moves</h2><p>${esc(txRules())}</p><p>Waivers and trades open when the draft is done.</p></div>`; return; }
  const nm = id => esc((L.byId.get(id) || { name: id.split(":")[1] }).name);
  const myIds = isMe ? L.rosters[me].filter(id => !L.pendingOut.some(h => h.id === id && h.slot === me)) : [];
  const movable = id => { const p = L.byId.get(id); return p && !p.coach; };
  let html = `<div class="panel"><h2>Moves</h2><p>${esc(txRules())}</p>${isMe && wv && tx.waiver === "faab" ? `<p><b>FAAB left: $${(L.st.teams[me] || {}).faab}</b></p>` : ""}</div>`;
  if (isMe) html += pendingHtml(me);
  if (isMe && wv){
    const fas = L.pool[mvSport].filter(p => !L.taken.has(p.id) && !p.coach && (L.settings.kickers || !E.isK(p)) && (!mvQ || norm(p.name).includes(norm(mvQ)))).sort((a,b) => L.val.vor(b) - L.val.vor(a)).slice(0, 60);
    html += `<div class="panel"><h3>Waiver claim</h3>
      <div class="row" style="margin-bottom:8px"><select id="mv-sport">${SPORTS.map(x => `<option${x === mvSport ? " selected" : ""}>${x}</option>`).join("")}</select>
        <input type="search" id="mv-q" placeholder="Search free agents" value="${esc(mvQ)}" style="width:170px"></div>
      <div class="row" style="margin-bottom:8px;align-items:flex-end">
        <label class="fld">Add <select id="mv-add">${fas.map(p => `<option value="${esc(p.id)}">${esc(p.name)} ${esc(p.team)} ${p.pos.join("/")} · ${f0(L.val.proj(p))} proj</option>`).join("") || `<option value="">No free agents match</option>`}</select></label>
        <label class="fld">Drop <select id="mv-drop">${myIds.filter(movable).map(id => L.byId.get(id)).sort((a,b) => SPORTS.indexOf(a.sport) - SPORTS.indexOf(b.sport) || L.val.proj(a) - L.val.proj(b)).map(p => `<option value="${esc(p.id)}">${p.sport} · ${esc(p.name)} · ${f0(L.val.proj(p))} proj</option>`).join("")}</select></label>
        ${tx.waiver === "faab" ? `<label class="fld">Bid $ <input type="number" id="mv-bid" min="0" step="1" value="0" style="width:90px"></label>` : ""}
        <button class="act primary" id="mv-claim">Submit claim</button></div>
      <p class="hint" id="mv-when"></p>
      ${(L.mine && L.mine.claims && L.mine.claims.length) ? `<h3 style="margin-top:12px">Your pending claims</h3>` + L.mine.claims.map(c => `<p style="margin:2px 0;font-size:13px">Add ${nm(c.add)}, drop ${nm(c.drop)}${tx.waiver === "faab" ? ` · $${c.bid}` : ""} <button class="mini" data-cx="${c.id}">Cancel</button></p>`).join("") : ""}</div>`;
  }
  if (tr){
    const T = L.settings.teams, others = [...Array(T).keys()].filter(t => t !== me);
    const open = L.st.trades.filter(x => x.status === "proposed" || x.status === "accepted");
    const line = x => `${esc(teamName(x.from))} gives ${x.give.map(nm).join(", ")} · ${esc(teamName(x.to))} gives ${x.get.map(nm).join(", ")}`;
    html += `<div class="panel"><h3>Trades</h3>` + (open.length ? open.map(x => `<p style="font-size:13px;margin:4px 0">${line(x)} <span class="pos">${x.status === "accepted" ? "accepted · players move when their week ends" : "offered " + esc(day(x.at))}</span>
        ${x.status === "proposed" && x.to === me ? `<button class="mini" data-ta="${x.id}">Accept</button> <button class="mini" data-tr="${x.id}">Reject</button>` : ""}
        ${x.status === "proposed" && x.from === me ? `<button class="mini" data-tc="${x.id}">Cancel</button>` : ""}
        ${L.cc ? `<button class="mini" data-tv="${x.id}">Veto</button>` : ""}</p>`).join("") : `<p class="hint">No open offers.</p>`);
    if (isMe){
      const tt = others.includes(+(window._tt)) ? +window._tt : others[0], theirs = (L.rosters[tt] || []).filter(id => movable(id) && !L.pendingOut.some(h => h.id === id));
      const opts = ids => ids.map(id => L.byId.get(id)).sort((a,b) => SPORTS.indexOf(a.sport) - SPORTS.indexOf(b.sport) || L.val.proj(b) - L.val.proj(a)).map(p => `<option value="${esc(p.id)}">${p.sport} · ${esc(p.name)} ${p.pos.join("/")}</option>`).join("");
      html += `<h3 style="margin-top:14px">Offer a trade</h3><div class="row" style="align-items:flex-start">
        <label class="fld">With <select id="tr-to">${others.map(t => `<option value="${t}"${t === tt ? " selected" : ""}>${esc(teamName(t))}</option>`).join("")}</select></label>
        <label class="fld">You give <select id="tr-give" multiple size="8" style="min-width:220px">${opts(myIds.filter(movable))}</select></label>
        <label class="fld">You get <select id="tr-get" multiple size="8" style="min-width:220px">${opts(theirs)}</select></label></div>
        <div class="row" style="margin-top:8px"><button class="act" id="tr-send">Send offer</button><span class="hint">Same number of players each way (1-5). Ctrl/Cmd-click to pick several.</span></div>`;
    }
    html += `</div>`;
  }
  const log = L.st.claims.map(c => ({ at: c.at, h: `${esc(teamName(c.slot))} ${c.status === "won" ? `claimed ${nm(c.add)}${c.note ? " (" + esc(c.note) + ")" : ""}, dropped ${nm(c.drop)}` : c.status === "lost" ? `missed on ${nm(c.add)}: ${esc(c.note || "")}` : `claim for ${nm(c.add)} failed: ${esc(c.note || "")}`}` }))
    .concat(L.st.trades.filter(x => ["done", "rejected", "failed"].includes(x.status)).map(x => ({ at: x.decided || x.at, h: `Trade ${x.status === "done" ? "done" : x.status}${x.note ? " (" + esc(x.note) + ")" : ""}: ${esc(teamName(x.from))} gave ${x.give.map(nm).join(", ")} to ${esc(teamName(x.to))} for ${x.get.map(nm).join(", ")}` })))
    .sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 60);
  html += `<div class="panel"><h3>League moves</h3>${log.length ? log.map(x => `<p style="font-size:13px;margin:3px 0"><span class="pos">${esc(day(x.at))}</span> ${x.h}</p>`).join("") : `<p class="hint">None yet.</p>`}</div>`;
  $("tab").innerHTML = html;
  // wiring
  const when = () => { const a = $("mv-add") && $("mv-add").value, d = $("mv-drop") && $("mv-drop").value; if (!a || !d) return;
    const now = Date.now() + L.skew, decide = W.nextBoundary(sportOf(a), now), at = W.execTime([sportOf(a), sportOf(d)], now);
    const plays = W.nextBoundary(sportOf(a), at - 1) === at ? at : W.nextBoundary(sportOf(a), at);
    const raw = id => (L.byId.get(id) || { name: id.split(":")[1] }).name;
    $("mv-when").textContent = `If this claim wins: decided ${day(decide)}; ${raw(d)} plays through ${day(at - 864e5)}; ${raw(a)} counts from the ${sportOf(a)} week starting ${day(plays)}.`; };
  if ($("mv-sport")){ $("mv-sport").onchange = () => { mvSport = $("mv-sport").value; renderMoves(); }; $("mv-q").oninput = () => { mvQ = $("mv-q").value; clearTimeout(renderMoves.t); renderMoves.t = setTimeout(renderMoves, 300); };
    $("mv-add").onchange = $("mv-drop").onchange = when; when();
    $("mv-claim").onclick = async () => { try { L.mine = await rpc("submit_claim", { p_code: L.code, p_add: $("mv-add").value, p_drop: $("mv-drop").value, p_bid: $("mv-bid") ? Math.floor(+$("mv-bid").value || 0) : 0 }); toast("Claim submitted."); renderMoves(); } catch(e){ toast(e.message); } }; }
  document.querySelectorAll("[data-cx]").forEach(b => b.onclick = async () => { try { L.mine = await rpc("cancel_claim", { p_code: L.code, p_id: +b.dataset.cx }); renderMoves(); } catch(e){ toast(e.message); } });
  const ans = (id, a) => rpc("answer_trade", { p_code: L.code, p_id: id, p_answer: a }).then(() => toast(a === "accept" ? "Trade accepted. Players move when their week ends." : "Done."), e => toast(e.message)).then(() => refresh(true));
  document.querySelectorAll("[data-ta]").forEach(b => b.onclick = () => ans(+b.dataset.ta, "accept"));
  document.querySelectorAll("[data-tr]").forEach(b => b.onclick = () => ans(+b.dataset.tr, "reject"));
  document.querySelectorAll("[data-tc]").forEach(b => b.onclick = () => ans(+b.dataset.tc, "cancel"));
  document.querySelectorAll("[data-tv]").forEach(b => b.onclick = () => rpc("commish_trade", { p_code: L.cc, p_id: +b.dataset.tv, p_answer: "veto" }).then(() => toast("Trade vetoed."), e => toast(e.message)).then(() => refresh(true)));
  if ($("tr-to")){ $("tr-to").onchange = () => { window._tt = $("tr-to").value; renderMoves(); };
    $("tr-send").onclick = async () => { const sel = id => [...$(id).selectedOptions].map(o => o.value);
      try { await rpc("propose_trade", { p_code: L.code, p_to: +$("tr-to").value, p_give: sel("tr-give"), p_get: sel("tr-get") }); toast("Offer sent."); await refresh(true); } catch(e){ toast(e.message); } }; }
}

/* ---------- league tab (settings, your team, commissioner) ---------- */
async function renderLeagueTab(){
  const lg = L.st.league, me = L.me !== null && L.me !== undefined;
  $("tab").innerHTML = `<div class="panel"><h2>${esc(lg.name)}</h2>
      <p>${L.settings.teams} teams · ${esc(E.CALENDARS[L.settings.calendar].label)} · ${E.roundsFor(L.settings)} rounds · ${L.settings.bench}-man bench · ${+lg.clock_hours}-hour pick clock${lg.pause_overnight ? ", paused midnight–8am ET" : ""} · draft opens ${esc(when(lg.draft_start))}
      ${L.settings.kickers ? " · kickers" : ""}${L.settings.coaches ? " · coaches" : ""}</p><p class="hint">${esc(txRules())}</p></div>
    ${me ? `<div class="panel"><h3>Your team</h3><div class="row"><input type="text" id="me-name" maxlength="28" value="${esc(teamName(L.me))}"><button class="act" id="me-save">Rename</button>
      <span class="hint">Team code <b class="mono">${esc(L.code)}</b> · enter it in the installed app to sign in there.</span></div></div>` : ""}
    ${!me && !L.cc ? `<div class="panel"><p>You're watching. Enter your team code on the home screen to pick.</p></div>` : ""}
    ${L.cc ? `<div class="panel" id="cm"><h3>Commissioner</h3><p class="hint">Loading…</p></div>` : ""}`;
  if (me) $("me-save").onclick = () => saveTeam({ p_name: $("me-name").value });
  if (!L.cc) return;
  let rows; try { rows = await rpc("commish_codes", { p_code: L.cc }); } catch(e){ $("cm").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const base = location.href.split("#")[0];
  $("cm").innerHTML = `<h3>Commissioner</h3>
    <p>Send each person their own link. Anyone with a link can pick for that team, so send them privately. Your commissioner code is <b class="mono">${esc(L.cc)}</b>; keep it to yourself.</p>
    <div class="tw"><table class="codes"><thead><tr><th>Slot</th><th>Team name</th><th>Code</th><th>Link</th></tr></thead><tbody>${rows.map(r => `<tr><td>${ord(r.slot + 1)}</td>
      <td><input type="text" data-tn="${r.slot}" maxlength="28" value="${esc(r.name)}" style="width:150px"></td><td>${esc(r.code)}</td>
      <td><button class="mini copy" data-copy="${esc(base + "#/join/" + r.code)}">Copy link</button></td></tr>`).join("")}</tbody></table></div>
    <div class="row" style="margin-top:10px"><button class="act" id="cm-names">Save team names</button></div>
    <h3 style="margin-top:18px">Draft controls</h3>
    <div class="settings">
      <label class="fld">Draft opens <input type="datetime-local" id="cm-start" value="${localInput(new Date(lg.draft_start))}"></label>
      <label class="fld">Pick clock (hours) <input type="number" id="cm-clock" min="0.25" max="72" step="0.25" value="${+lg.clock_hours}"></label>
    </div>
    <div class="checks"><label class="chk"><input type="checkbox" id="cm-night" ${lg.pause_overnight ? "checked" : ""}><span>Pause the clock overnight (midnight–8am ET)</span></label></div>
    <div class="row" style="margin-top:10px"><button class="act" id="cm-save">Save draft settings</button>
      <button class="act" id="cm-pause">${lg.paused ? "Resume draft" : "Pause draft"}</button>
      <button class="act" id="cm-undo" ${L.n ? "" : "disabled"}>Undo last pick</button></div>
    <p class="hint" style="margin-top:8px">While you're signed in as commissioner, the Draft tab lets you make the pick for whichever team is on the clock.</p>`;
  document.querySelectorAll("[data-copy]").forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast("Link copied."); } catch(e){ prompt("Copy this link:", b.dataset.copy); } });
  const cu = async (patch, msg) => { try { await rpc("commish_update", { p_code: L.cc, p_patch: patch }); toast(msg); } catch(e){ toast(e.message); } await refresh(true); };
  $("cm-names").onclick = () => { const names = {}; document.querySelectorAll("[data-tn]").forEach(i => names[i.dataset.tn] = i.value); cu({ team_names: names }, "Team names saved."); };
  $("cm-save").onclick = () => cu({ draft_start: new Date($("cm-start").value).toISOString(), clock_hours: +$("cm-clock").value, pause_overnight: $("cm-night").checked }, "Draft settings saved.");
  $("cm-pause").onclick = () => cu({ paused: !lg.paused }, lg.paused ? "Draft resumed; the clock restarts now." : "Draft paused.");
  $("cm-undo").onclick = async () => { if (!confirm("Undo the last pick?")) return; try { await rpc("commish_undo", { p_code: L.cc }); toast("Last pick undone."); } catch(e){ toast(e.message); } await refresh(true); };
}

document.addEventListener("DOMContentLoaded", go);
})();
