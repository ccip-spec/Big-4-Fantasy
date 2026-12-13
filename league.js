/* Quad League — the site. Rules and projections come from engine.js; a real league (teams,
   picks, prospects, scores) lives in the database and is read with league_state(); a mock
   draft lives in this browser (mock.js) and answers the same calls. Your team code is your
   login: it is saved in this browser, and you can type it into the installed app. */
(function(){
"use strict";
const E = window.QuadEngine, C = window.QuadClock, W = window.QuadWeeks, M = window.QuadMock, SPORTS = E.SPORTS, CFG = window.QL_CONFIG || {};
const SNAP = window.QuadSnapshot;
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const f0 = v => { const r = Math.round(v); return (r === 0 ? 0 : r).toLocaleString(); };
const f1 = v => (Math.round(v * 10) / 10).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ord = n => n + (["th","st","nd","rd"][((n%100)-20)%10] || ["th","st","nd","rd"][n%100] || "th");
const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const ls = { get(k, d){ try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch(e){ return d; } },
             set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} } };
function toast(msg){ const t = $("toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add("hidden"), 3500); }
const when = d => new Date(d).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = t => new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const dateOnly = ds => new Date(ds + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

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
// League calls go to the database, or to the in-browser stand-in for a mock draft.
const call = async (fn, args) => L && L.mock ? M.rpc(fn, args) : rpc(fn, args);

/* ---------- saved codes (this device) ---------- */
const KEY = "quadleague.codes";
const codes = () => ls.get(KEY, []);
function saveCode(x){ const a = codes().filter(c => c.code !== x.code); a.unshift(x); ls.set(KEY, a.slice(0, 30)); }
function forget(code){ ls.set(KEY, codes().filter(c => c.code !== code)); }
const teamCode = lid => (codes().find(c => c.league_id === lid && !c.commish) || {}).code || null;
const commishCode = lid => (codes().find(c => c.league_id === lid && c.commish) || {}).code || null;

/* ---------- images: ESPN headshots, team and league logos ---------- */
const LGP = { NFL: "nfl", NBA: "nba", NHL: "nhl", MLB: "mlb" };
const COLLEGE = { NFL: "college-football", NBA: "mens-college-basketball", MLB: "college-baseball" };
const CDN = (path, w, h) => `https://a.espncdn.com/combiner/i?img=${path}&w=${w}&h=${h}`;
const LOGO_FIX = { NHL: {}, MLB: {}, NBA: {}, NFL: {} };   // our abbreviation -> ESPN logo file name, where they differ
const leagueLogo = sp => CDN(`/i/teamlogos/leagues/500/${LGP[sp]}.png`, 40, 40);
const teamLogo = (sp, abbr) => abbr ? CDN(`/i/teamlogos/${LGP[sp]}/500/${LOGO_FIX[sp][abbr] || abbr.toLowerCase()}.png`, 48, 48) : "";
const initials = n => String(n || "?").replace(/\(.*\)/, "").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();
function headSrc(p){
  if (p.coach) return teamLogo(p.sport, p.team);
  if (!p.espn) return "";
  return p.prospect && COLLEGE[p.sport] ? CDN(`/i/headshots/${COLLEGE[p.sport]}/players/full/${p.espn}.png`, 96, 70) : CDN(`/i/headshots/${LGP[p.sport]}/players/full/${p.espn}.png`, 96, 70);
}
const img = (src, cls, alt) => src ? `<img${cls ? ` class="${cls}"` : ""} src="${esc(src)}" alt="${esc(alt || "")}" loading="lazy" onerror="this.remove()">` : "";
const hs = (p, size) => `<span class="hs ${p.sport} ${size || ""}">${esc(initials(p.name))}${img(headSrc(p), "", "")}</span>`;
const lgTag = (sp, text) => `<span class="lg ${sp}">${img(leagueLogo(sp), "", sp)}${text === undefined ? sp : text}</span>`;
const tLogo = p => p.team && !p.prospect ? img(teamLogo(p.sport, p.team), "tl", p.team) : "";
const INJ_SHORT = { "Out": "OUT", "Injured Reserve": "IR", "Questionable": "Q", "Doubtful": "D", "Day-To-Day": "DTD", "Suspension": "SUSP", "10-Day-IL": "IL10", "15-Day-IL": "IL15", "60-Day-IL": "IL60", "7-Day-IL": "IL7" };
const injQ = i => /Questionable|Day-To-Day|Doubtful/.test(i.status);
const injBadge = p => p.inj ? `<span class="inj${injQ(p.inj) ? " q" : ""}" title="${esc(p.inj.status + (p.inj.ret ? ", expected back " + dateOnly(p.inj.ret) : ""))}">${esc(INJ_SHORT[p.inj.status] || p.inj.status)}</span>` : "";
const posLabel = p => p.coach ? "Head coach" : p.pos.join("/");
// A player: headshot, name (opens his card), club logo, position, injury.
const pcell = (p, extra) => `<div class="pl" data-card="${esc(p.id)}">${hs(p, "sm")}<div class="nm"><b>${esc(p.name)}</b><span>${tLogo(p)}${esc(p.coach ? p.team : p.team || "")} · ${esc(posLabel(p))} ${injBadge(p)}${p.prospect ? `<span class="tag pro">prospect</span>` : ""}${extra || ""}</span></div></div>`;
const plink = p => `<a href="javascript:void 0" data-card="${esc(p.id)}">${esc(p.name)}</a>`;
const shortName = n => { const w = n.split(" "); return w.length > 1 ? `${w[0][0]}. ${w.slice(1).join(" ")}` : n; };

/* ---------- a player universe for one set of league rules ---------- */
function posGroup(p){
  if (p.coach) return "HC";
  const P = p.pos;
  if (p.sport === "NBA") return P.some(q => q === "PG" || q === "SG") ? "G" : P.includes("C") && !P.includes("SF") ? (P.includes("PF") ? "F/C" : "C") : "F";
  if (p.sport === "NHL") return P.includes("G") ? "G" : P.includes("D") ? "D" : "F";
  if (p.sport === "MLB") return P.includes("P") && !p.twoWay ? "P" : P[0];
  return P[0];
}
function buildCtx(settings, writeins){
  const pool = E.parseSnapshot(SNAP);
  E.prepareLeague(pool, SNAP);             // loads calendars before prospects need them
  const next = sp => { const s = E.CALENDARS[settings.calendar].weeks[sp]; return s.length > 1 ? s[s.length - 1][0] : E.CALENDARS[settings.calendar].len + 1; };
  for (const w of writeins || []){
    if (!pool[w.sport] || pool[w.sport].some(p => p.id === w.id)) continue;
    pool[w.sport].push(Object.assign({}, w, { pos: (w.pos || []).slice(), prospect: true, startWeek: w.startMode === "now" ? 0 : next(w.sport) }));
  }
  E.prepareLeague(pool, SNAP);
  const X = { settings, pool, coaches: SPORTS.flatMap(sp => E.coachesFrom(SNAP)[sp]), byId: new Map(), club: {} };
  for (const sp of SPORTS){ for (const p of pool[sp]) X.byId.set(p.id, p); X.club[sp] = Object.fromEntries((SNAP.clubs[sp] || []).map(c => [c.abbr, c.name])); }
  for (const c of X.coaches) X.byId.set(c.id, c);
  X.all = SPORTS.flatMap(sp => pool[sp]).filter(p => E.hasK(settings) || !E.isK(p));
  const v = X.val = E.makeValuer(pool, settings);
  X.sorted = X.all.slice().sort((a, b) => v.vor(b) - v.vor(a));
  X.ovr = new Map(); X.sorted.forEach((p, i) => X.ovr.set(p.id, i + 1));
  X.srank = new Map(); X.prank = new Map();
  for (const sp of SPORTS){
    const list = X.all.filter(p => p.sport === sp).sort((a, b) => v.proj(b) - v.proj(a)), seen = {};
    list.forEach((p, i) => { X.srank.set(p.id, i + 1); const g = posGroup(p); seen[g] = (seen[g] || 0) + 1; X.prank.set(p.id, seen[g]); });
  }
  X.bound = { vor: v.vor, slack: 4 * 0.01 * Math.max(...X.all.map(p => v.proj(p))) };
  X.scorer = E.botScorer(v, settings, settings.seed || 1, 0, 0);
  return X;
}
const DEFAULT_SETTINGS = { seed: 1, teams: 10, bench: 18, calendar: "A", fmt: Object.assign({}, E.FMT_DEFAULT), startWeek: 1, tx: { mode: "none" } };
let G = null;                                    // the Players page outside a league
const gctx = () => G || (G = buildCtx(DEFAULT_SETTINGS, []));
const ctx = () => (route.name === "league" && L && L.pool) ? L : gctx();

/* ---------- research data (loaded on first use) ---------- */
let researchP = null;
function research(){
  if (window.QuadResearch) return Promise.resolve(window.QuadResearch);
  return researchP || (researchP = new Promise((res, rej) => { const s = document.createElement("script"); s.src = "research-data.js"; s.onload = () => res(window.QuadResearch); s.onerror = () => { researchP = null; rej(new Error("Couldn't load player stats.")); }; document.head.appendChild(s); }));
}
/* Stats follow the league's type: a calendar-year league looks at calendar years (Jan-Dec),
   a season league (NFL to NFL, NFL to World Series) at seasons. */
const kindOf = S => S && S.calendar === "A" ? "C" : "S";
// In a league still on its test year, stats are that year only (the year being replayed).
const replayPer = S => { const c = E.CALENDARS[S.calendar]; return kindOf(S) + new Date(+new Date((c.start || "2026-12-29") + "T12:00:00Z") - 350 * 864e5).getUTCFullYear(); };
const periodsFor = (R, S) => { const all = R.periods.filter(k => k[0] === kindOf(S)); if (L && L.st && S === L.settings && isReplay()){ const r = replayPer(S); if (all.includes(r)) return [r]; } return all; };
const curPeriod = (R, S) => { const ps = periodsFor(R, S || DEFAULT_SETTINGS); return ps[ps.length - 1]; };
const perLabel = k => k[0] === "C" ? k.slice(1) : k.slice(1) + " season";
function statSummary(p, st, gp){
  if (!st) return "";
  const s = k => st[k] || 0, pg = k => gp ? (s(k) / gp).toFixed(1) : "0";
  if (p.sport === "NBA") return `${pg("pts")} pts · ${pg("reb")} reb · ${pg("ast")} ast${s("stl") + s("blk") ? ` · ${(gp ? (s("stl") + s("blk")) / gp : 0).toFixed(1)} stl+blk` : ""}`;
  if (p.sport === "NHL") return p.pos.includes("G") ? `${s("w")} W · ${s("sv") + s("ga") ? (s("sv") / (s("sv") + s("ga"))).toFixed(3).replace(/^0/, "") : "–"} SV% · ${s("so")} SO`
    : `${s("g")} G · ${s("a")} A · ${s("sog")} SOG`;
  if (p.sport === "MLB"){
    const pit = s("outs") > 0 && (!p.twoWay || true), hit = s("ab") > 0, out = [];
    if (hit) out.push(`${s("ab") ? (s("h") / s("ab")).toFixed(3).replace(/^0/, "") : "–"} · ${s("hr")} HR · ${s("r")} R · ${s("rbi")} RBI · ${s("sb")} SB`);
    if (pit && s("outs")) out.push(`${Math.floor(s("outs") / 3)}.${s("outs") % 3} IP · ${s("k")} K · ${s("w")} W${s("sv") ? ` · ${s("sv")} SV` : ""} · ${(s("er") * 27 / s("outs")).toFixed(2)} ERA`);
    return out.join(" | ");
  }
  if (p.pos.includes("K")) return `${s("fgm")}/${s("fga")} FG · ${s("xpm")} XP`;
  if (p.pos.includes("QB")) return `${f0(s("pyd"))} pass yds · ${s("ptd")} TD · ${s("int")} INT${s("ryd") ? ` · ${f0(s("ryd"))} rush yds` : ""}`;
  return `${f0(s("ryd") + s("recyd"))} scrim yds · ${s("rtd") + s("rectd")} TD · ${s("rec")} rec`;
}

/* ---------- routing ---------- */
let route = { name: "home" }, poller = null, ticker = null, L = null;
function parseRoute(){
  const h = location.hash.replace(/^#\/?/, "").split("/");
  if (h[0] === "join" && h[1]) return { name: "join", code: h[1] };
  if (h[0] === "league" && h[1]) return { name: "league", id: decodeURIComponent(h[1]), tab: h[2] || "" };
  if (h[0] === "create") return { name: "create" };
  if (h[0] === "mock" && h[1] === "new") return { name: "mocknew" };
  if (h[0] === "players") return { name: "players" };
  if (h[0] === "admin") return { name: "admin" };
  return { name: "home" };
}
window.addEventListener("hashchange", () => go());
/* ---------- light / dark ---------- */
const THEMES = ["auto", "light", "dark"], THEME_LBL = { auto: "◐", light: "☀", dark: "☾" };
function applyTheme(t){ if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; const b = $("theme"); if (b){ b.textContent = THEME_LBL[t]; b.title = `Theme: ${t === "auto" ? "match this device" : t} (tap to change)`; } }
function cycleTheme(){ const cur = ls.get("quadleague.theme", "auto"), nx = THEMES[(THEMES.indexOf(cur) + 1) % 3]; ls.set("quadleague.theme", nx); applyTheme(nx); toast(nx === "auto" ? "Theme matches this device" : nx === "dark" ? "Dark mode" : "Light mode"); }
/* ---------- site admin ---------- */
const adminCode = () => ls.get("quadleague.admin", null);
async function renderAdmin(){
  $("h-phase").textContent = "Admin";
  const code = adminCode();
  if (!code){
    $("view").innerHTML = `<div class="panel"><h2>Site admin</h2><p>Enter the admin code. It's kept in this browser only.</p>
      <div class="row"><input type="password" id="ad-code" maxlength="8" style="text-transform:uppercase;width:160px" autocomplete="off"><button class="act primary" id="ad-go">Sign in</button><span class="err" id="ad-err"></span></div></div>`;
    $("ad-go").onclick = async () => { const c = $("ad-code").value.trim().toUpperCase();
      try { const w = await rpc("whoami", { p_code: c }); if (!w || !w.admin) throw new Error("That isn't the admin code."); ls.set("quadleague.admin", c); go(); } catch(e){ $("ad-err").textContent = e.message; } };
    return;
  }
  $("view").innerHTML = `<div class="lghead"><h1>Every league</h1><span class="who">Site admin · <a href="javascript:void 0" id="ad-out">sign out</a></span></div><div class="panel"><p class="hint">Loading…</p></div>`;
  $("ad-out").onclick = () => { ls.set("quadleague.admin", null); location.hash = "#/"; };
  let rows; try { rows = await rpc("admin_leagues", { p_code: code }); } catch(e){ $("view").querySelector(".panel").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  $("view").querySelector(".panel").innerHTML = rows.length ? `<div class="tw"><table><thead><tr><th>League</th><th>Teams</th><th>Draft</th><th>Created</th><th></th></tr></thead><tbody>` +
    rows.map(r => `<tr><td><b>${esc(r.name)}</b><div class="pos" style="white-space:normal">${esc((r.team_names || []).join(", "))}</div></td><td class="n">${r.teams}</td>
      <td class="pos">${r.picks >= r.total ? "complete" : r.picks ? `pick ${r.picks + 1} of ${r.total}` : "opens " + esc(when(r.draft_start))}</td><td class="pos">${esc(day(r.created))}</td>
      <td><div class="acts"><button class="mini" data-adopen="${esc(r.id)}" data-cc="${esc(r.commish_code)}" data-nm="${esc(r.name)}">Open</button><button class="mini" data-addel="${esc(r.id)}" data-nm="${esc(r.name)}">Delete</button></div></td></tr>`).join("") + `</tbody></table></div>`
    : `<p>No leagues yet.</p>`;
  document.querySelectorAll("[data-adopen]").forEach(b => b.onclick = () => { saveCode({ code: b.dataset.cc, league_id: b.dataset.adopen, slot: null, commish: true, league: b.dataset.nm }); location.hash = `#/league/${b.dataset.adopen}/draft`; });
  document.querySelectorAll("[data-addel]").forEach(b => b.onclick = async () => {
    if (prompt(`Delete "${b.dataset.nm}" and every pick, roster and score in it? This can't be undone. Type DELETE to confirm.`) !== "DELETE") return;
    try { await rpc("admin_delete_league", { p_code: code, p_league: b.dataset.addel }); ls.set(KEY, codes().filter(c => c.league_id !== b.dataset.addel)); toast("League deleted."); renderAdmin(); } catch(e){ toast(e.message); } });
}
function go(){
  const prev = route; route = parseRoute(); clearInterval(poller); clearInterval(ticker); poller = ticker = null;
  closeCard();
  if (!CFG.url || !CFG.anonKey) $("cfg-missing").classList.remove("hidden");
  $("top-players").classList.toggle("hidden", route.name === "league");
  $("top-admin").classList.toggle("hidden", !adminCode());
  if (route.name !== "league"){ $("bottomnav").classList.add("hidden"); document.body.classList.remove("hasnav"); stopChat(); }
  fillSwitcher();
  if (route.name !== "league" || (prev.name === "league" && prev.id !== route.id)) window.scrollTo(0, 0);
  if (route.name === "join") return joinCode(route.code);
  if (route.name === "create") return renderCreate(false);
  if (route.name === "mocknew") return renderCreate(true);
  if (route.name === "players") return renderPlayersPage();
  if (route.name === "admin") return renderAdmin();
  if (route.name === "league") return openLeague(route.id);
  renderHome();
}
function fillSwitcher(){
  const s = $("switcher"), mine = leagueList(), mocks = M.list();
  if (!mine.length && !mocks.length){ s.classList.add("hidden"); return; }
  s.classList.remove("hidden");
  const cur = route.name === "league" ? route.id : "";
  s.innerHTML = `<option value="">${cur ? "Home" : "My leagues…"}</option>` +
    (mine.length ? `<optgroup label="Leagues">${mine.map(x => `<option value="${esc(x.league_id)}"${x.league_id === cur ? " selected" : ""}>${esc(x.league || "League")}${x.team ? " · " + esc(x.team) : x.commish ? " · commish" : ""}</option>`).join("")}</optgroup>` : "") +
    (mocks.length ? `<optgroup label="Mock drafts">${mocks.map(m => `<option value="${esc(m.id)}"${m.id === cur ? " selected" : ""}>${esc(m.name)}</option>`).join("")}</optgroup>` : "");
  s.onchange = () => { location.hash = s.value ? `#/league/${encodeURIComponent(s.value)}` : "#/"; };
}
// One entry per league (a commissioner who also has a team sees it once).
function leagueList(){
  const by = new Map();
  for (const c of codes()){ const x = by.get(c.league_id) || { league_id: c.league_id, league: c.league }; if (c.commish) x.commish = true; else { x.team = c.team || `Team ${c.slot + 1}`; x.slot = c.slot; } by.set(c.league_id, x); }
  return [...by.values()];
}

/* ---------- home ---------- */
function draftStatus(st, slot){
  const S = st.league.settings, after = E.coachMode(S) === "after";
  const np = st.picks.filter(p => (p.kind || "player") === "player" || (after && p.kind !== "keeper")).length, total = st.league.plan.length, owed = st.league.owed || [];
  if (Date.now() < +new Date(st.league.draft_start)) return { txt: "Draft opens " + when(st.league.draft_start) };
  if (np >= total && !owed.length) return { txt: `Draft complete · ${S.teams} teams` };
  const up = slot !== null && slot !== undefined && (st.league.plan[np] === slot || owed.some(o => o.slot === slot));
  return { txt: up ? "You're on the clock" : `Drafting · pick ${Math.min(np + 1, total)} of ${total}`, up };
}
function renderHome(){
  $("h-phase").textContent = "Home";
  const mine = leagueList(), mocks = M.list();
  $("view").innerHTML = `
    <div class="sechd"><h2>My leagues</h2><a class="act" href="#/create">Create a league</a></div>
    <div class="cards">${mine.map(x => `<a class="lcard" href="#/league/${esc(x.league_id)}" data-lc="${esc(x.league_id)}">
        <span class="badge">${x.commish ? (x.team ? "commish" : "commissioner") : "team"}</span>
        <span class="nm">${esc(x.league || "League")}</span><span class="tm">${x.team ? esc(x.team) : "Commissioner"}</span><span class="st">Loading…</span></a>`).join("")
      || `<div class="lcard new" style="cursor:default">No leagues on this device yet. Join with your team code below, or create one.</div>`}</div>
    <div class="sechd"><h2>Mock drafts</h2><a class="act primary" href="#/mock/new">New mock draft</a></div>
    <div class="cards">${mocks.map(m => `<a class="lcard" href="#/league/${esc(m.id)}"><span class="badge mock">mock</span>
        <span class="nm">${esc(m.name)}</span><span class="tm">${m.teams} teams · you pick ${ord(m.me + 1)}</span>
        <span class="st">${m.done ? "Draft complete" : m.picks ? `Pick ${m.picks + 1} of ${m.total}` : "Not started"} · ${esc(day(m.created))}</span>
        <button class="mini x" data-delmock="${esc(m.id)}">Delete</button></a>`).join("")}
      <a class="lcard new" href="#/mock/new">+ Practice a draft against the computer</a></div>
    <div class="cols"><div class="panel"><h2>Join a league</h2>
      <p>Enter the 8-character team code your commissioner sent you. It works in the browser and in the installed app.</p>
      <div class="row"><input type="text" id="j-code" maxlength="8" placeholder="e.g. K7M2QX9P" style="text-transform:uppercase;width:160px">
        <button class="act primary" id="j-go">Join</button><span class="err" id="j-err"></span></div></div>
    <div class="panel"><h2>Research</h2><a class="act" href="#/players">Open Players</a></div></div>
    ${mine.length ? `<details class="panel"><summary>Saved codes on this device</summary><div class="tw" style="margin-top:8px"><table><tbody>${codes().map(c => `<tr><td>${esc(c.league || "League")}</td>
        <td class="pos">${c.commish ? "commissioner" : esc(c.team || "team " + (c.slot + 1))}</td><td class="pos mono">${esc(c.code)}</td>
        <td><button class="mini" data-forget="${esc(c.code)}">Forget</button></td></tr>`).join("")}</tbody></table></div></details>` : ""}`;
  $("j-go").onclick = () => { const c = $("j-code").value.trim().toUpperCase(); if (c) location.hash = "#/join/" + c; };
  $("j-code").onkeydown = e => { if (e.key === "Enter") $("j-go").click(); };
  document.querySelectorAll("[data-forget]").forEach(b => b.onclick = () => { forget(b.dataset.forget); go(); });
  document.querySelectorAll("[data-delmock]").forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); if (confirm("Delete this mock draft?")){ M.remove(b.dataset.delmock); go(); } });
  // live status on each league card
  for (const x of mine) rpc("league_state", { p_league: x.league_id }).then(st => {
    const el = document.querySelector(`[data-lc="${CSS.escape(x.league_id)}"] .st`); if (!el || !st) return;
    const s = draftStatus(st, x.slot); el.textContent = s.txt; el.classList.toggle("up", !!s.up);
  }).catch(() => { const el = document.querySelector(`[data-lc="${CSS.escape(x.league_id)}"] .st`); if (el) el.textContent = "Couldn't load"; });
}
async function joinCode(code){
  $("view").innerHTML = `<div class="panel"><p>Checking code…</p></div>`;
  try {
    const w = await rpc("whoami", { p_code: code });
    if (!w) throw new Error("That code doesn't match any team or league.");
    if (w.admin){ ls.set("quadleague.admin", code.toUpperCase()); location.replace("#/admin"); return; }
    const st = await rpc("league_state", { p_league: w.league_id });
    saveCode({ code: code.toUpperCase(), league_id: w.league_id, slot: w.slot, commish: w.commish, league: st.league.name,
               team: w.commish ? null : (st.teams[w.slot] || {}).name });
    location.replace(`#/league/${w.league_id}/${w.commish ? "settings" : "draft"}`);
  } catch(e){
    $("view").innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p><a href="#/">Back</a></div>`;
  }
}

/* ---------- create a league / a mock draft ---------- */
function localInput(d){ const z = new Date(d - d.getTimezoneOffset() * 60e3); return z.toISOString().slice(0, 16); }
const COACH_OPTS = [["none", "No coach bonus", ""],
  ["earned", "Right after you fill a lineup", "Fill a sport's 10-man lineup and you get a free pick of that sport's coach (team) right away. It doesn't use a turn; the next team's clock starts. First to fill a lineup picks first."],
  ["after", "After the draft", "When the main draft is done, a new random order snakes 4 rounds; each team takes one coach per sport, any order."]];
const LT_OPTS = [["redraft", "Redraft", "The league ends with the league year. Run it back by setting a new draft date."],
  ["keepers", "Keepers", "Each team keeps up to a set number of players and drafts the rest again."],
  ["dynasty", "Dynasty", "Rosters carry over every year. Rankings weigh age."]];
function renderCreate(mock){
  $("h-phase").textContent = mock ? "New mock draft" : "New league";
  const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(20, 0, 0, 0);
  const fmtBox = sp => `<div class="fmtbox ${sp}"><div class="hd">${lgTag(sp)} lineup</div>${Object.entries(E.FORMATS[sp]).map(([k, f]) =>
    `<label class="opt"><input type="radio" name="fmt-${sp}" value="${k}"${E.FMT_DEFAULT[sp] === k ? " checked" : ""}><span>${esc(f.label)}${f.note ? `<em>${esc(f.note)}</em>` : ""}</span></label>`).join("")}</div>`;
  $("view").innerHTML = `<div class="panel"><h2>${mock ? "New mock draft" : "Create a league"}</h2>
    <div class="settings">
      <label class="fld">${mock ? "Name" : "League name"} <input type="text" id="c-name" maxlength="60" value="${mock ? "Mock · " + esc(day(Date.now())) : "Quad League 2027"}"></label>
      <label class="fld">Teams <input type="number" id="c-teams" min="2" max="16" step="1" value="${mock ? 10 : 12}" style="width:90px"></label>
      ${mock ? `<label class="fld">Your draft slot <select id="c-slot"><option value="r">Random</option></select></label>
        <label class="fld">Computer pick speed <select id="c-speed"><option value="0">Instant</option><option value="350" selected>Fast</option><option value="1400">Watch every pick</option></select></label>` : ""}
      <label class="fld">Bench <select id="c-bench">${[16, 18, 20, 24, 30, 36, 40].map(n => `<option${n === 18 ? " selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="fld">Bench limit per sport <select id="c-bcap"></select></label>
      <label class="fld">Bench minimum per sport <select id="c-bmin"></select></label>
      <label class="fld">Schedule <select id="c-cal"><option value="A" selected>Full Year · Jan 1–Dec 31, 2027</option><option value="C">Seasonal Schedule · NFL to NFL</option><option value="B">Seasonal Schedule · NFL to World Series</option></select></label>
      ${mock ? "" : `<label class="fld">Pick clock <select id="c-clock"><option value="1">1 hour</option><option value="4">4 hours</option><option value="8">8 hours</option><option value="12" selected>12 hours</option><option value="24">24 hours</option></select></label>
      <label class="fld">Draft opens <input type="datetime-local" id="c-start" value="${localInput(start)}"></label>
      <label class="fld">Your team <select id="c-mine"></select></label>`}
    </div>
    ${mock ? "" : `<div class="checks"><label class="chk"><input type="checkbox" id="c-night" checked><span>Pause the clock midnight–8am ET</span></label></div>`}
    <fieldset><legend>League type</legend><div class="optrow">${LT_OPTS.map(([v, l, d], i) => `<div class="optcard"><label class="opt"><input type="radio" name="c-lt" value="${v}"${i === 0 ? " checked" : ""}><span><b>${l}</b><em>${d}</em></span></label></div>`).join("")}</div>
      ${mock ? "" : `<div class="settings" id="c-ltset" style="margin-top:10px">
        <label class="fld" id="c-keep-l">Keepers per team <input type="number" id="c-keep" min="1" max="30" step="1" value="3" style="width:90px"></label>
        <label class="fld" id="c-rook-l">Rookies <select id="c-rook"><option value="draft">Rookie draft each year</option><option value="faab">No draft: rookies join free agency</option></select></label>
        <label class="fld" id="c-rr-l">Rookie draft rounds <select id="c-rr">${[2, 3, 4, 5, 6].map(n => `<option${n === 4 ? " selected" : ""}>${n}</option>`).join("")}</select></label>
        <label class="fld" id="c-ord-l">Next year's draft order <select id="c-ord"><option value="inverse">Inverse of final standings</option><option value="random">Random</option><option value="same">Same as this year</option><option value="commish">Commissioner sets it</option></select></label>
        <label class="chk" id="c-pk-l"><input type="checkbox" id="c-pk" checked><span>Draft picks can be traded</span></label></div>`}</fieldset>
    <fieldset><legend>Starting lineups · 10 per sport</legend><div class="fmtgrid">${SPORTS.map(fmtBox).join("")}</div></fieldset>
    <fieldset><legend>Coach bonus</legend><div class="optrow">${COACH_OPTS.map(([v, l, d], i) => `<div class="optcard"><label class="opt"><input type="radio" name="c-coach" value="${v}"${i === 0 ? " checked" : ""}><span><b>${l}</b><em>${d}</em></span></label></div>`).join("")}</div></fieldset>
    ${mock ? "" : `<fieldset><legend>Roster moves after the draft</legend>
      <div class="optrow"><div class="optcard"><label class="opt"><input type="checkbox" id="c-waivers"><span><b>Waivers</b></span></label></div>
        <div class="optcard"><label class="opt"><input type="checkbox" id="c-trades"><span><b>Trades</b></span></label></div></div>
      <div class="settings" id="c-wvset" style="margin-top:10px">
        <label class="fld">Waiver order <select id="c-wv"><option value="faab">FAAB (blind bidding)</option><option value="inverse">Inverse standings</option></select></label>
        <label class="fld" id="c-faab-l">FAAB budget ($) <input type="number" id="c-faab" min="0" max="100000" step="1" value="1000" style="width:110px"></label></div>
</fieldset>`}
    <p class="hint" id="c-note" style="margin-top:14px"></p>
    <div class="row" style="margin-top:12px"><button class="act primary" id="c-go">${mock ? "Start mock draft" : "Create league"}</button><a href="#/" class="act">Cancel</a><span class="err" id="c-err"></span></div></div>`;
  const slotSel = () => { if (!mock) return; const T = Math.max(2, Math.min(16, +$("c-teams").value || 10)), cur = $("c-slot").value;
    $("c-slot").innerHTML = `<option value="r">Random</option>` + [...Array(T).keys()].map(t => `<option value="${t}"${String(t) === cur ? " selected" : ""}>${ord(t + 1)}</option>`).join(""); };
  const note = () => {
    slotSel();
    const lt = (document.querySelector('input[name="c-lt"]:checked') || {}).value || "redraft";
    if (lt !== note.lt){ if (lt === "dynasty" && note.lt !== undefined) $("c-bench").value = "36"; else if (note.lt === "dynasty") $("c-bench").value = "18"; note.lt = lt; }
    if ($("c-mine")){ const T = Math.max(2, Math.min(16, +$("c-teams").value || 2)), cur = $("c-mine").value || "0";
      $("c-mine").innerHTML = [...Array(T).keys()].map(t => `<option value="${t}">Team ${t + 1}</option>`).join("") + `<option value="-1">I'm not playing</option>`; $("c-mine").value = +cur < T ? cur : "0"; }
    const bn = +$("c-bench").value, minCap = Math.ceil(bn / 4), curCap = $("c-bcap").value;
    $("c-bcap").innerHTML = `<option value="0">No limit</option>` + [0, 1, 2, 3, 4].map(k => minCap + k).map(n => `<option value="${n}">${n}</option>`).join("");
    $("c-bcap").value = curCap && [...$("c-bcap").options].some(o => o.value === curCap) ? curCap : String(minCap + 1);
    const curMin = $("c-bmin").value || "0";
    $("c-bmin").innerHTML = [...Array(Math.min(4, Math.floor(bn / 4)) + 1).keys()].map(n => `<option value="${n}">${n ? n : "None"}</option>`).join("");
    $("c-bmin").value = [...$("c-bmin").options].some(o => o.value === curMin) ? curMin : "0";
    const st = createSettings(mock), R = E.roundsFor(st), tx = st.tx;
    if (!mock){ $("c-wvset").classList.toggle("hidden", !tx.waivers); $("c-faab-l").classList.toggle("hidden", tx.waiver !== "faab");
      const dyn = lt === "dynasty", draftNext = lt === "keepers" || (dyn && $("c-rook").value === "draft");
      $("c-ltset").classList.toggle("hidden", lt === "redraft"); $("c-keep-l").classList.toggle("hidden", lt !== "keepers");
      $("c-rook-l").classList.toggle("hidden", !dyn); $("c-rr-l").classList.toggle("hidden", !(dyn && $("c-rook").value === "draft"));
      $("c-ord-l").classList.toggle("hidden", !draftNext); $("c-pk-l").classList.toggle("hidden", !draftNext || !tx.trades); }
    $("c-note").textContent = `${R} rounds × ${st.teams} teams = ${R * st.teams} picks.`;
  };
  $("view").querySelectorAll("input,select").forEach(el => { el.addEventListener("input", note); el.addEventListener("change", note); }); note();
  $("c-go").onclick = async () => {
    $("c-go").disabled = true; $("c-err").textContent = "";
    try {
      const st = createSettings(mock); if (!(st.teams >= 2 && st.teams <= 16)) throw new Error("Teams must be 2 to 16.");
      const plan = E.draftPlan(st, st.seed).map(x => x.t), name = $("c-name").value.trim() || (mock ? "Mock draft" : "Quad League");
      if (mock){
        const me = $("c-slot").value === "r" ? Math.floor(Math.random() * st.teams) : +$("c-slot").value;
        ls.set("quadleague.mockspeed", +$("c-speed").value);
        const m = M.create({ name, settings: st, plan, me });
        location.hash = `#/league/${m.id}/draft`; return;
      }
      const r = await rpc("create_league", { p_name: name, p_settings: st, p_plan: plan, p_clock: +$("c-clock").value,
        p_pause: $("c-night").checked, p_start: new Date($("c-start").value).toISOString() });
      saveCode({ code: r.commish_code, league_id: r.league_id, slot: null, commish: true, league: name });
      const mineSlot = +$("c-mine").value; const mt = mineSlot >= 0 && (r.teams.find(x => x.slot === mineSlot) || r.teams[mineSlot]); if (mt) saveCode({ code: mt.code, league_id: r.league_id, slot: mineSlot, commish: false, league: name, team: `Team ${mineSlot + 1}` });
      location.hash = `#/league/${r.league_id}/settings`;
      toast("League created. Send each team its link from this page.");
    } catch(e){ $("c-err").textContent = e.message; $("c-go").disabled = false; }
  };
}
function createSettings(mock){
  const radio = n => (document.querySelector(`input[name="${n}"]:checked`) || {}).value;
  const fmt = Object.fromEntries(SPORTS.map(sp => [sp, radio("fmt-" + sp) || E.FMT_DEFAULT[sp]]));
  const coach = radio("c-coach") || "none";
  const waivers = !mock && $("c-waivers").checked, trades = !mock && $("c-trades").checked;
  const st = { seed: Math.floor(Math.random() * 1e9), teams: Math.floor(+$("c-teams").value), bench: +$("c-bench").value, calendar: $("c-cal").value, fmt,
    coaches: coach !== "none", startWeek: 1, transactions: false,
    tx: { mode: waivers && trades ? "both" : waivers ? "waivers" : trades ? "trades" : "none", waivers, trades,
          waiver: mock ? "faab" : $("c-wv").value, faab: mock ? 0 : Math.max(0, Math.floor(+$("c-faab").value || 0)) } };
  if (coach !== "none") st.coachMode = coach;
  st.benchCap = +$("c-bcap").value || 0;
  if (+$("c-bmin").value) st.benchMin = +$("c-bmin").value;
  st.ltype = radio("c-lt") || "redraft";
  if (st.ltype !== "redraft"){ const c = (window.QuadSnapshot.calendars || {})[st.calendar]; if (c && c.start) st.nextSeason = String(new Date(+new Date(c.start + "T12:00:00Z") + 14 * 864e5).getUTCFullYear() + 1); }
  if (!mock && st.ltype !== "redraft"){
    if (st.ltype === "keepers") st.keepers = Math.max(1, Math.min(30, Math.floor(+$("c-keep").value || 3)));
    if (st.ltype === "dynasty"){ st.rookies = $("c-rook").value; if (st.rookies === "draft") st.rookieRounds = +$("c-rr").value; }
    if (st.ltype === "keepers" || st.rookies === "draft"){ st.nextOrder = $("c-ord").value; st.pickTrades = trades && $("c-pk").checked; }
  }
  st.mainPicks = E.mainRounds(st) * st.teams;
  return st;
}

/* ---------- league data ---------- */
async function openLeague(id){
  if (!L || L.id !== id){
    L = { id, mock: M.isMock(id) }; $("view").innerHTML = `<div class="panel"><p>Loading league…</p></div>`;
  }
  try { await refresh(true); } catch(e){ $("view").innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p><a href="#/">Back</a></div>`; return; }
  if (!ADP) loadAdp().then(() => { if (here(id) && curTab() === "draft" && !editing()) render(); });
  if (!L.mock) poller = setInterval(poll, 15000);
  ticker = setInterval(tick, 1000);
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && L && route.name === "league" && !L.mock) refresh().catch(() => {}); });
// Poll a tiny fingerprint; download the full league only when something changed.
async function poll(){
  if (document.visibilityState !== "visible" || !L || L.mock) return;
  try { const rev = await rpc("league_rev", { p_league: L.id }); if (rev !== L.rev){ L.rev = rev; await refresh(false); } } catch(e){}
}
const here = id => route.name === "league" && route.id === id && L && L.id === id;
// Someone typing in a form on this tab? Then a background update waits instead of wiping it.
let lastEdit = 0;
document.addEventListener("input", e => { if (e.target.closest && e.target.closest("#view") && !e.target.closest("[data-live]")) lastEdit = Date.now(); });
const editing = () => Date.now() - lastEdit < 45000 && ["settings", "account"].includes(curTab());
async function refresh(force, quiet){
  const id = L.id;
  const st = await call("league_state", { p_league: id });
  if (!L || L.id !== id) return;                    // left this league while loading
  if (!st || !st.league) throw new Error("League not found.");
  L.skew = new Date(st.now) - Date.now();
  const rebuild = !L.st || L.st.writeins.length !== st.writeins.length || L.seed !== st.league.settings.seed;
  L.st = st; L.seed = st.league.settings.seed;
  L.settings = Object.assign({ startWeek: 1, transactions: false }, st.league.settings);
  if (!L.settings.fmt && L.settings.coaches && !L.settings.coachMode && L.settings.coachEarned === undefined) L.settings.coachEarned = true;
  if (L.mock){ L.code = M.codeOf(id); L.cc = null; L.me = (M.list().find(m => m.id === id) || {}).me; }
  else { L.code = teamCode(id); L.cc = commishCode(id); L.me = L.code ? (codes().find(c => c.code === L.code) || {}).slot : null; }
  if (L.me === undefined) L.me = null;
  if (L.settings.next && !L.mock){ let moved = false;   // this season is over: our codes now open the next one
    for (const c of codes()) if (c.league_id === id){ saveCode(Object.assign({}, c, { league_id: L.settings.next })); moved = true; }
    if (moved){ L.code = null; L.cc = null; L.me = null; } }
  if (rebuild) Object.assign(L, buildCtx(L.settings, st.writeins));
  L.plan = E.draftPlan(L.settings, L.settings.seed);
  L.cm = E.coachMode(L.settings);
  // rosters right now come from holdings: drafted players, minus moves that have happened, plus arrivals
  const nowT = Date.now() + L.skew, on = h => (h.since === null || +new Date(h.since) <= nowT) && (h.until === null || +new Date(h.until) > nowT);
  L.rosters = Array.from({ length: L.settings.teams }, () => []);
  // during the draft the server sends no holdings (rosters are just the picks)
  const holds = st.holdings.length ? st.holdings : st.picks.map(p => ({ slot: p.slot, id: p.id, since: null, until: null }));
  for (const h of holds) if (on(h)) L.rosters[h.slot].push(h.id);
  L.pendingIn = st.holdings.filter(h => h.since !== null && +new Date(h.since) > nowT);
  L.pendingOut = st.holdings.filter(h => h.until !== null && +new Date(h.until) > nowT);
  L.taken = new Set(st.picks.map(p => p.id).concat(st.holdings.filter(h => h.until === null || +new Date(h.until) > nowT).map(h => h.id)));
  L.owner = new Map(); L.rosters.forEach((ids, t) => ids.forEach(x => L.owner.set(x, t)));
  L.tx = L.settings.tx || { mode: "none" };
  // on the clock: the next pick in the order (same rule as ql_clock). "earned" coach picks are free picks
  // outside the order: a team that fills a sport's lineup takes that sport's coach when it's first in line.
  const np = st.picks.filter(p => (p.kind || "player") === "player" || (L.cm === "after" && p.kind !== "keeper")).length;
  L.owed = (st.league.owed || []).slice().sort((a, b) => a.n - b.n);
  L.coachLine = {}; for (const o of L.owed) if (!L.coachLine[o.sport]) L.coachLine[o.sport] = o;
  L.n = st.picks.length; L.np = np; L.total = L.plan.length;
  L.slotNow = np < L.plan.length ? L.plan[np] : null;
  L.done = !L.slotNow && !L.owed.length;
  L.started = Date.now() + L.skew >= +new Date(st.league.draft_start);
  L.deadline = L.mock || !L.slotNow || st.league.paused ? null : C.deadline(new Date(st.picks.length ? +new Date(st.league.clock_from) : Math.max(+new Date(st.league.clock_from), +new Date(st.league.draft_start))), +st.league.clock_hours, st.league.pause_overnight);
  if (L.code && L.me !== null){ try { L.mine = await call("my_team", { p_code: L.code }); } catch(e){} }
  if (!L || L.id !== id) return;
  await loadAvatars(st);
  if (L.done && !L.mock && !st.scores.length){ try { await weeklyData(); } catch(e){} buildReplay(); }
  if (!L || L.id !== id) return;
  if (!L.mock){ const saved = codes().find(c => c.code === L.code || c.code === L.cc);
    if (saved){ saved.league = st.league.name; if (!saved.commish) saved.team = (st.teams[saved.slot] || {}).name; saveCode(saved); } }
  if (quiet || !here(id)) return;
  if (!force && editing()){ L.stale = true; return; }
  render();
  celebrateCheck();
  pickAlert();
  maybeAutoPick();
}
/* When it becomes your pick: the tab title says so, the phone buzzes, and (if you allowed it) a
   notification shows while the site is open in the background. */
let wasUp = null;
function pickAlert(){
  const up = !!(L && !L.mock && hasMe() && L.started && !L.done && L.slotNow && L.slotNow.t === L.me && !L.st.league.paused);
  document.title = up ? "● Your pick · Quad League" : "Quad League";
  if (up && wasUp === false){
    try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch(e){}
    try { if (document.hidden && window.Notification && Notification.permission === "granted") new Notification("You're on the clock", { body: `${L.st.league.name}: pick ${L.np + 1}`, icon: "icons/icon-192.png", tag: "ql-pick" }); } catch(e){}
  }
  wasUp = up;
}
/* Keep the draft moving: when the team on the clock has auto-draft on, any league member's
   open browser makes its pick (the server checks the team really is on auto-draft, and a
   race between two browsers just fails one of them). The 10-minute job covers the rest.
   In a mock draft this is how the computer teams pick. */
let autoBusy = false;
const mockSpeed = () => ls.get("quadleague.mockspeed", 350);
function autoMove(){
  // the next automatic pick, if any: [fn, args] or null
  const co = Object.values(L.coachLine).find(o => (L.st.teams[o.slot] || {}).auto === "full");
  if (co){ const c = bestCoach(co.sport); if (c) return ["auto_coach_for", { p_code: L.code || L.cc, p_slot: co.slot, p_coach: c.id }]; }
  const sl = L.slotNow; if (!sl) return null;
  // the team on the clock is on auto-draft, or its clock ran out (then any member's open browser picks: queue first, then best fit)
  const team = L.st.teams[sl.t], expired = !L.mock && L.deadline && Date.now() + L.skew > +L.deadline + 60e3;
  if (!team || (team.auto === "off" && !expired)) return null;
  const p = suggest(sl.t, false, team.aq || [], team.auto === "full" || expired); if (!p) return null;
  return ["auto_pick_for", { p_code: L.code || L.cc, p_player: p.id, p_n: L.np, p_completes: p.coach ? null : completesFor(sl.t, p) }];
}
async function maybeAutoPick(){
  if (autoBusy || !L || L.done || !L.started || L.st.league.paused || !(L.code || L.cc)) return;
  const id = L.id;
  if (L.mock && mockSpeed() === 0){
    // instant: run every computer pick up to your turn, then draw once
    let n = 0; autoBusy = true;
    try { for (let mv; n < 3000 && (mv = autoMove()); n++){ await call(...mv); await refresh(true, true); if (!here(id)) return; } }
    catch(e){ toast(e.message); } finally { autoBusy = false; }
    if (n && here(id)){ render(); celebrateCheck(); }
    return;
  }
  const mv = autoMove(); if (!mv) return;
  autoBusy = true;
  await new Promise(r => setTimeout(r, L.mock ? mockSpeed() : 400 + Math.random() * 1600));
  try { if (here(id)) await call(...mv); } catch(e){}
  autoBusy = false;
  if (here(id)) refresh(true).catch(() => {});
}
const bestCoach = sp => L.coaches.filter(c => c.sport === sp && !L.taken.has(c.id)).sort((a, b) => E.coachEV(b) - E.coachEV(a))[0];
// Can this browser take the earned coach pick for sport sp right now? Returns the team slot, else null.
function coachTurn(sp){
  const o = L.coachLine[sp]; if (!o) return null;
  if (L.me === o.slot && L.code) return o.slot;
  return L.cc ? o.slot : null;
}
async function takeCoach(id){
  const c = L.byId.get(id); if (!c) return;
  if (L.cm === "after") return draft(id);
  const slot = coachTurn(c.sport); if (slot === null) return toast("It isn't your coach pick.");
  try {
    if (L.me === slot && L.code) await call("make_coach_pick", { p_code: L.code, p_coach: id });
    else await call("commish_coach_pick", { p_code: L.cc, p_slot: slot, p_coach: id });
    toast(`${teamName(slot)} takes ${c.name} (${c.sport} coach).`);
  } catch(e){ toast(e.message); }
  closeCard(); await refresh(true);
}
const roster = t => (L.rosters[t] || []).map(id => L.byId.get(id) || { id, name: id.split(":").slice(1).join(":"), sport: id.split(":")[0], pos: ["?"], team: "", missing: true });
const teamName = t => (L.st.teams[t] || {}).name || `Team ${t + 1}`;
const hasMe = () => L.me !== null && L.me !== undefined;
/* ---------- team pictures (downloaded only when one changes) ---------- */
let AV = { lid: null, sig: "", img: {} };
async function loadAvatars(st){
  if (L.mock) return;
  const sig = st.teams.map(t => t.av || 0).join(",");
  if (AV.lid === L.id && AV.sig === sig) return;
  try { const rows = await rpc("team_avatars", { p_league: L.id }); AV = { lid: L.id, sig, img: Object.fromEntries(rows.map(r => [r.slot, r.img])) }; } catch(e){}
}
const avSrc = t => AV.lid === L.id ? AV.img[t] : null;
const teamAv = (t, cls = "") => { const src = avSrc(t); return `<span class="tav ${cls}${src ? "" : " ini"}">${src ? `<img src="${src}" alt="">` : esc(initials(teamName(t)))}</span>`; };
const ownerOf = t => (L.st.teams[t] || {}).owner || "";
const tname = t => `<span class="tn">${teamAv(t)}<span>${esc(teamName(t))}</span></span>`;
const mainLeft = t => E.mainRounds(L.settings) - roster(t).filter(p => !p.coach && !(E.isK(p) && E.kRounds(L.settings))).length;
const coachSportsLeft = t => SPORTS.filter(sp => !roster(t).some(p => p.coach && p.sport === sp));
function legal(t, p){
  const sl = L.slotNow; if (!sl || !p || L.taken.has(p.id) || p.missing) return false;
  if (sl.phase === "K") return E.isK(p);
  if (sl.phase === "C") return !!p.coach && (sl.sport ? p.sport === sl.sport : coachSportsLeft(t).includes(p.sport));
  if (p.coach) return false;
  return E.canTake(p, E.rosterState(roster(t), L.settings), L.settings, mainLeft(t));
}
// The engine's pick for team t right now: a queue first (if given), then best fit on the board.
function suggest(t, useQueue, queue, useBoard = true){
  const sl = L.slotNow; if (!sl) return null;
  const q = queue || (useQueue && L.mine && t === L.me ? L.mine.queue : null);
  for (const id of q || []){ const p = L.byId.get(id); if (legal(t, p)) return p; }
  if (!useBoard) return null;
  if (sl.phase !== "main") return E.chooseSpecial((sl.phase === "K" ? L.all : L.coaches).filter(p => !L.taken.has(p.id)), sl.phase, sl.sport, L.val, coachSportsLeft(t));
  return E.choosePick(L.sorted.filter(p => !L.taken.has(p.id)), roster(t), L.settings, mainLeft(t), L.scorer, L.bound);
}
const canPickNow = () => L.started && !L.done && !L.st.league.paused && !!L.slotNow && ((hasMe() && L.slotNow.t === L.me && !!L.code) || !!L.cc);
const pickingFor = () => L.slotNow ? L.slotNow.t : -1;
// Sport whose lineup this pick fills (earns a coach pick with the "earned" coach bonus), else null.
const completesFor = (t, p) => E.completesLineup(roster(t).filter(x => !x.coach), p, L.settings);
async function draft(id){
  const p = L.byId.get(id), t = pickingFor();
  if (!canPickNow()) return toast("It isn't your pick.");
  if (!legal(t, p)) return toast(lockInfo(t).locked ? "You have to fill your open starting slots with your remaining picks." : "That pick isn't legal for this roster.");
  try {
    const c = p.coach ? null : completesFor(t, p);
    if (L.me === t && L.code) await call("make_pick", { p_code: L.code, p_player: id, p_n: L.np, p_completes: c });
    else if (L.cc) await call("commish_pick", { p_code: L.cc, p_player: id, p_n: L.np, p_completes: c });
    else return;
    if (c && L.cm === "earned") toast(`${teamName(t)} filled the ${c} lineup: free ${c} coach pick. The next team is on the clock.`);
    else toast(`Drafted ${p.name}.`);
  } catch(e){ toast(e.message); }
  closeCard(); await refresh(true);
}
async function saveTeam(patch){
  try { L.mine = await call("set_team", Object.assign({ p_code: L.code, p_name: null, p_auto: null, p_queue: null, p_watch: null }, patch)); }
  catch(e){ toast(e.message); }
  await refresh(true);
}
const myQueue = () => ((L.mine && L.mine.queue) || []).filter(id => !L.taken.has(id));
const myWatch = () => ((L.mine && L.mine.watch) || []).filter(id => !L.taken.has(id));
// Picks left vs open starting slots: when they're equal you can only draft players who fill one.
function lockInfo(t){
  if (t === null || t === undefined || t < 0 || !L.slotNow || L.slotNow.phase !== "main") return { locked: false, open: [], left: 0 };
  const st = E.rosterState(roster(t), L.settings), left = mainLeft(t), open = E.openSlots(st, L.settings).concat(SPORTS.flatMap(sp => Array((st.short || {})[sp] || 0).fill({ sport: sp, slot: "bench" })));
  return { locked: left > 0 && st.required >= left, open, left, required: st.required };
}

/* ---------- league page ---------- */
function tabs(){
  const t = [], drafting = !L.done;
  if (drafting) t.push(["draft", "Draft board"]);
  if (drafting && L.mine && !L.mock) t.push(["queue", "Queue"]);
  if (!L.mock) t.push(["activity", "Activity"]);
  t.push(["league", "League"], ["team", hasMe() ? "My team" : "Teams"], ["players", "Players"]);
  if (!drafting) t.push(["draft", "Draft"]);
  if (L.cc || L.mock) t.push(["settings", L.mock ? "Mock" : "Settings"]);
  return t;
}
const curTab = () => { if (!L || !L.st) return ""; const t = route.tab, ok = tabs().map(x => x[0]).concat(["account"]); return ok.includes(t) ? t : (!L.done ? "draft" : hasMe() ? "team" : "league"); };
// the header chip: your picture (opens your account), team name and where you stand
function meChip(){
  if (L.mock) return hasMe() ? `<span class="mechip">${teamAv(L.me, "md")}<span><b>${esc(teamName(L.me))}</b><small>Mock draft</small></span></span>` : "";
  if (!hasMe()) return `<span class="mechip"><span><b>${L.cc ? "Commissioner" : "Watching"}</b><small>${L.settings.teams} teams</small></span></span>`;
  const tot = scoreTotals(), place = tot ? `${ord(tot.rank.indexOf(L.me) + 1)} of ${L.settings.teams} · ${f0(tot.total[L.me])} pts` : `${L.settings.teams} teams`;
  return `<span class="mechip"><a href="#/league/${encodeURIComponent(L.id)}/account" title="Your account">${teamAv(L.me, "md")}</a><a href="#/league/${encodeURIComponent(L.id)}/team"><b>${esc(teamName(L.me))}</b><small>${place}</small></a></span>`;
}
function render(){
  if (!L || !L.st) return;
  // keep the caret where it was when a list re-draws under a search box
  const ae = document.activeElement, keep = ae && ae.id && $("view").contains(ae) ? { id: ae.id, s: ae.selectionStart, e: ae.selectionEnd } : null;
  const tab = curTab(), lg = L.st.league;
  L.stale = false;
  $("h-phase").textContent = L.done ? "" : !L.started ? "Draft opens " + when(lg.draft_start) : lg.paused ? "Draft paused" : `Pick ${Math.min(L.np + 1, L.total)} of ${L.total}`;
  $("view").innerHTML = `<div class="lghead"><h1>${esc(lg.name)}</h1>${meChip()}</div>
    ${L.settings.next ? `<div class="bindbar"><span>This season is over.</span><a class="act primary" href="#/league/${encodeURIComponent(L.settings.next)}">Go to next season</a></div>` : ""}<nav class="tabs" role="tablist">${tabs().map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${k === tab}">${l}${k === "activity" ? ` <span class="ct" data-chatct></span>` : ""}</button>`).join("")}</nav>${bindBar()}<div id="tab"></div>`;
  const ICON = { draft: "▦", queue: "☰", activity: "✉", league: "≡", team: "◉", players: "☺", settings: "⚙" };
  $("bottomnav").innerHTML = tabs().map(([k, l]) => `<button data-tab="${k}" aria-selected="${k === tab}"><i>${ICON[k] || "•"}</i><span>${l.replace("Draft board", "Draft")}</span>${k === "activity" ? `<b data-chatct></b>` : ""}</button>`).join("");
  $("bottomnav").classList.remove("hidden"); document.body.classList.add("hasnav");
  document.querySelectorAll("nav.tabs [data-tab], #bottomnav [data-tab]").forEach(b => b.onclick = () => { location.hash = `#/league/${encodeURIComponent(L.id)}/${b.dataset.tab}`; });
  ({ draft: () => L.done ? renderDraftDone() : renderDraft(), queue: renderQueue, activity: renderActivity, team: renderTeam, league: renderLeague, players: () => renderPlayers($("tab")), settings: renderSettings, account: renderAccount }[tab] || renderDraft)();
  wireBind();
  if (!L.mock) startChat(); badgeChat();
  tick();
  if (keep){ const el = $(keep.id); if (el){ el.focus(); try { el.setSelectionRange(keep.s, keep.e); } catch(e){} } }
}
// A commissioner who also plays: pick which team is yours on this device.
const bindBar = () => L.cc && !hasMe() && !L.mock ? `<div class="bindbar"><span>Which team is yours?</span><select id="bind-t">${[...Array(L.settings.teams).keys()].map(t => `<option value="${t}">${esc(teamName(t))}</option>`).join("")}</select><button class="act primary" id="bind-go">Use as my team</button></div>` : "";
function wireBind(){
  if (!$("bind-go")) return;
  $("bind-go").onclick = async () => { try { const rows = await rpc("commish_codes", { p_code: L.cc }), slot = +$("bind-t").value, r = rows.find(x => x.slot === slot);
    saveCode({ code: r.code, league_id: L.id, slot, commish: false, league: L.st.league.name, team: teamName(slot) }); toast(`This device plays as ${teamName(slot)}.`); await refresh(true); } catch(e){ toast(e.message); } };
}
function fmtLeft(ms){
  if (ms <= 0) return "0:00:00";
  const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 3600e3), m = Math.floor(ms % 3600e3 / 60e3), s = Math.floor(ms % 60e3 / 1e3);
  const p2 = x => String(x).padStart(2, "0");
  return (d ? `${d}d ` : "") + `${h}:${p2(m)}:${p2(s)}`;
}
function tick(){
  const el = $("clock-t"); if (!el || !L || !L.st) return;
  const now = Date.now() + (L.skew || 0), lg = L.st.league;
  if (!L.started){ el.textContent = fmtLeft(+new Date(lg.draft_start) - now); if (+new Date(lg.draft_start) <= now) refresh(true).catch(() => {}); return; }
  if (!L.deadline){ return; }
  const left = +L.deadline - now; el.textContent = left > 0 ? fmtLeft(left) : "0:00:00";
  if (left < -60e3 && L.expiredFor !== L.np){ L.expiredFor = L.np; refresh(true).catch(() => {}); }   // time's up: fetch the queue and make the pick
  el.classList.toggle("late", left <= 0);
  const sleeping = lg.pause_overnight && C.asleep(now), n = $("clock-n");
  if (n) n.textContent = left > 0 ? `${sleeping ? "clock paused overnight · " : ""}due ${when(L.deadline)}` : "time's up: picking now";
}

/* ---------- celebrations ---------- */
function celebrateCheck(){
  if (!L || !L.st || !here(L.id)) return;
  if (L.mock && L.done) sendMockAdp();
  const seen = ls.get("quadleague.cele", {}), k1 = L.id + "|league", k2 = L.id + "|mine";
  if (L.done && !seen[k1]){
    seen[k1] = seen[k2] = 1; ls.set("quadleague.cele", seen);
    if (L.n) celebrate("🏆", "Draft complete!", `${L.n} picks are in. ${hasMe() ? "Your roster is set: check My team." : ""} Scores post on the League tab once the season starts.`);
    return;
  }
  if (!L.done && hasMe() && !seen[k2]){
    const left = L.plan.slice(L.np).some(x => x.t === L.me) || L.owed.some(o => o.slot === L.me);
    if (!left && L.st.picks.some(p => p.slot === L.me)){ seen[k2] = 1; ls.set("quadleague.cele", seen); celebrate("✅", "Your draft is complete!", "That was your last pick. The rest of the league is still drafting."); }
  }
}
function celebrate(icon, title, text){
  $("cele-card").innerHTML = `<div class="big">${icon}</div><h2>${esc(title)}</h2><p style="margin:0 auto">${esc(text)}</p>`;
  $("celebrate").classList.remove("hidden");
  const cv = $("confetti"), cx = cv.getContext("2d"), W0 = cv.width = innerWidth, H0 = cv.height = innerHeight;
  const cols = ["#A9530F", "#5F44BC", "#0F757C", "#476D1F", "#E3C35A", "#1F3F6E"];
  const bits = Array.from({ length: 180 }, () => ({ x: Math.random() * W0, y: -20 - Math.random() * H0 * .6, vx: (Math.random() - .5) * 3, vy: 2 + Math.random() * 4,
    r: Math.random() * 6, vr: (Math.random() - .5) * .3, w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, c: cols[Math.floor(Math.random() * cols.length)] }));
  let t0 = performance.now(), raf;
  const step = t => { cx.clearRect(0, 0, W0, H0);
    for (const b of bits){ b.x += b.vx; b.y += b.vy; b.vy += .05; b.r += b.vr; cx.save(); cx.translate(b.x, b.y); cx.rotate(b.r); cx.fillStyle = b.c; cx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); cx.restore(); }
    if (t - t0 < 4500) raf = requestAnimationFrame(step); else cx.clearRect(0, 0, W0, H0); };
  raf = requestAnimationFrame(step);
  const close = () => { cancelAnimationFrame(raf); $("celebrate").classList.add("hidden"); };
  clearTimeout(celebrate.h); celebrate.h = setTimeout(close, 3000);
  $("celebrate").onclick = close;
}

/* ---------- draft room ---------- */
let draftView = "players", boardSport = "ALL", boardQ = "", boardPos = "", boardRank = "vor", onlyLegal = false, sideTeam = null;
function clockBar(){
  const lg = L.st.league, sl = L.slotNow, onMe = sl && hasMe() && L.me === sl.t;
  if (L.done) return `<div class="clockbar done"><div><b style="font-size:17px">Draft complete</b></div></div>`;
  if (!L.started) return `<div class="clockbar"><div class="side"><span class="hint">Draft opens</span><b>${esc(when(lg.draft_start))}</b></div><div class="mid"><div class="t" id="clock-t"></div><div class="sub">until the first pick</div></div><div class="side r"><span class="hint">${L.total} picks</span></div></div>`;
  let until = null; if (hasMe()) for (let k = L.np; k < L.plan.length; k++) if (L.plan[k].t === L.me){ until = k - L.np; break; }
  const where = sl.phase === "C" ? (sl.sport ? `${sl.sport} coach round` : `Coach round ${sl.round - E.mainRounds(L.settings) + 1} of 4`) : `Round ${sl.round + 1}${sl.phase === "K" ? " (kickers)" : ""}`;
  return `<div class="clockbar${onMe ? " me" : ""}" id="clock">
    <div class="side"><span class="hint">On the clock</span><b class="otc">${L.mock ? "" : teamAv(sl.t)}${esc(teamName(sl.t))}</b>${onMe ? `<span class="youup">YOU'RE UP</span>` : ""}</div>
    <div class="mid">${L.deadline ? `<div class="t" id="clock-t"></div><div class="sub" id="clock-n"></div>` : `<div class="t">${L.np + 1}<span style="font-size:15px;color:var(--ink-3)">/${L.total}</span></div><div class="sub">${L.mock ? "mock draft · no clock" : "no clock"}</div>`}</div>
    <div class="side r"><span class="hint">${esc(where)} · pick ${L.np + 1} of ${L.total}</span>${lg.paused ? `<b class="bd">Paused</b>` : hasMe() ? `<b style="font-size:13px">${onMe ? "Make your pick" : until === null ? "You're done" : `Your pick in ${until}`}</b>` : ""}</div></div>`;
}
function lockBar(){
  if (!hasMe() || L.done || !L.slotNow) return "";
  const li = lockInfo(L.me); if (!li.left) return "";
  const list = li.open.map(o => `${o.sport} ${o.slot}`).join(", ");
  if (li.locked) return `<div class="lockbar"><b>Locked to the spots you still have to fill.</b> ${li.left} pick${li.left === 1 ? "" : "s"} left and ${li.required} open slot${li.required === 1 ? "" : "s"}: ${esc(list)}. You can only draft players who fill one.</div>`;
  if (li.required && li.left - li.required <= 3) return `<div class="warnbar">${li.left} picks left, ${li.required} spot${li.required === 1 ? "" : "s"} still to fill (${esc(list)}). With ${li.left - li.required} spare pick${li.left - li.required === 1 ? "" : "s"}, the room will lock you into filling them.</div>`;
  return "";
}
function renderDraft(){
  const sl = L.slotNow, onMe = sl && hasMe() && L.me === sl.t;
  if (sideTeam === null || sideTeam >= L.settings.teams) sideTeam = hasMe() ? L.me : 0;
  const rec = canPickNow() ? suggest(pickingFor(), true) : null, coachPhase = sl && sl.phase === "C";
  if (coachPhase && L.cm === "after" && !boardSport.startsWith("C")) boardSport = "C";
  const views = [["players", coachPhase ? "Coaches" : "Players"]].concat(L.mock && L.mine && !L.done ? [["queue", `Queue <span class="ct">${myQueue().length}</span>`], ["watch", `Watchlist <span class="ct">${myWatch().length}</span>`]] : [])
    .concat([["roster", "Roster", "mob"], ["teams", "Teams"], ["board", "Board"], ["log", "Pick log"]]).concat(L.mock || !L.done ? [] : [["chat", `Chat <span class="ct" data-chatct></span>`]]);
  const catchUp = false, chatFocus = document.activeElement && document.activeElement.id === "chat-in";
  if (!views.some(v => v[0] === draftView)) draftView = "players";
  $("tab").innerHTML = (L.done ? recapHtml() : "") + clockBar() + (catchUp ? catchupHtml() : "") + needsStrip() + lockBar() +
    (rec ? `<div class="rec2"><span class="lbl">${onMe ? "Best pick for you" : "Commissioner: pick for " + esc(teamName(sl.t))}</span>${pcell(rec)}
      <span class="hint">${rec.coach ? esc(rec.club) : `${rec.sport} #${L.srank.get(rec.id)} · ${posGroup(rec)} #${L.prank.get(rec.id)} · proj ${f0(L.val.proj(rec))}`}</span>
      <button class="act primary" data-pick="${esc(rec.id)}">Draft ${esc(rec.name)}</button></div>` : "") +
    (L.mock && !L.done ? `<div class="row" style="margin-bottom:12px"><label class="fld" style="flex-direction:row;align-items:center;gap:8px">Computer speed <select id="mk-speed" data-live>${[[0, "Instant"], [350, "Fast"], [1400, "Watch every pick"]].map(([v, l]) => `<option value="${v}"${mockSpeed() === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      <button class="act" id="mk-undo">Undo my last pick</button><button class="act" id="mk-auto">${L.mine && L.mine.auto === "full" ? "Stop auto-drafting me" : "Auto-draft the rest for me"}</button></div>` : "") +
    (L.cm === "earned" && L.owed.length ? coachPanel() : "") +
    `<div class="room"><div class="panel" style="margin:0">
      <div class="subtabs">${views.map(([k, l, c]) => `<button data-dv="${k}" aria-selected="${k === draftView}"${c ? ` class="${c}"` : ""}>${l}</button>`).join("")}</div>
      <div id="dv"></div></div>
      <aside class="sbar">${rosterSide()}</aside></div>
    ${renderProspectForm()}`;
  document.querySelectorAll("[data-dv]").forEach(b => b.onclick = () => { draftView = b.dataset.dv; renderDraft(); });
  ({ players: renderBoardList, queue: () => renderList("queue"), watch: () => renderList("watch"), roster: renderRosterView, teams: renderTeamsNeeds, board: renderGrid, log: renderLog,
     chat: () => { $("dv").innerHTML = chatBox(); wireChat(); } }[draftView])();
  document.querySelectorAll("[data-dvgo]").forEach(b => b.onclick = () => { draftView = b.dataset.dvgo; renderDraft(); });
  if ($("side-team")) $("side-team").onchange = () => { sideTeam = +$("side-team").value; $("tab").querySelector(".sbar").innerHTML = rosterSide(); wireSide(); };
  wireSide();
  if (L.mock && !L.done){
    $("mk-speed").onchange = () => { ls.set("quadleague.mockspeed", +$("mk-speed").value); maybeAutoPick(); };
    $("mk-undo").onclick = async () => { try { await call("mock_undo", { p_code: L.code }); toast("Back to your last pick."); } catch(e){ toast(e.message); } await refresh(true); };
    $("mk-auto").onclick = () => saveTeam({ p_auto: L.mine && L.mine.auto === "full" ? "off" : "full" });
  }
  wireProspects();
  if (catchUp){ wireChat(); if (chatFocus && $("chat-in")){ const i = $("chat-in"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
}
/* The catch-up row: league chat next to the latest picks, so you can open the room and see what happened. */
function catchupHtml(){
  return `<div class="catchup"><div class="panel cu-chat"><div class="cuh"><h3>League chat</h3></div>${chatBox()}</div>
    <div class="panel cu-picks"><div class="cuh"><h3>Latest picks</h3><button class="mini" data-dvgo="log">Full log</button></div><div class="cu-list">${recentPicksHtml(14)}</div></div></div>`;
}
function recentPicksHtml(n){
  return L.st.picks.slice(-n).reverse().map(x => { const p = L.byId.get(x.id) || { id: x.id, name: x.id.split(":").pop(), sport: x.id.split(":")[0], pos: [], team: "" }, pl = L.plan[x.n];
    return `<div class="cu-row${x.slot === L.me ? " me" : ""}"><span class="pk">${x.kind === "keeper" ? "K" : pl ? `${pl.round + 1}.${String(x.n % L.settings.teams + 1).padStart(2, "0")}` : x.n + 1}</span>${pcell(p, x.auto ? " · auto" : "")}<span class="cu-t">${tname(x.slot)}<small>${esc(ago(x.at))}</small></span></div>`; }).join("")
    || `<p class="hint" style="padding:8px 0">No picks yet.</p>`;
}
const ago = d => { const m = Math.round((Date.now() + (L.skew || 0) - new Date(d)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
/* Season leagues (NFL to NFL, NFL to World Series): how far each sport's current season has gone,
   from games actually played (the most games any player has, against a full regular season). */
const FULL_GP = { NFL: 17, NBA: 82, NHL: 82, MLB: 162 };
function seasonProgress(R, per){
  const mx = { NFL: 0, NBA: 0, NHL: 0, MLB: 0 };
  for (const id in R.p){ const r = R.p[id][per]; if (!r) continue; const sp = id.split(":")[0]; if (mx[sp] !== undefined && r[1] > mx[sp]) mx[sp] = r[1]; }
  return Object.fromEntries(SPORTS.map(sp => [sp, Math.min(100, Math.round(100 * mx[sp] / FULL_GP[sp]))]));
}
function progressHtml(R, per){
  if (!per || per[0] !== "S") return "";
  const pr = seasonProgress(R, per);
  if (SPORTS.every(sp => pr[sp] >= 100)) return "";
  return `<div class="sprog"><span class="lbl">${esc(per.slice(1))} season so far</span>${SPORTS.map(sp => `<div class="sp ${sp}"><span class="n">${sp}</span><span class="bar"><i style="width:${pr[sp]}%"></i></span><b>${pr[sp] >= 100 ? "Done" : pr[sp] + "%"}</b></div>`).join("")}</div>`;
}
function wireSide(){ if ($("side-team")) $("side-team").onchange = () => { sideTeam = +$("side-team").value; $("tab").querySelector(".sbar").innerHTML = rosterSide(); wireSide(); }; }
/* Earned coach picks: owed in the order lineups were filled, one line per sport. */
function coachPanel(){
  const mine = SPORTS.filter(sp => coachTurn(sp) !== null && L.coachLine[sp]);
  const rows = SPORTS.filter(sp => L.coachLine[sp]).map(sp => { const o = L.coachLine[sp], waiting = L.owed.filter(x => x.sport === sp && x !== o).map(x => teamName(x.slot));
    const due = L.mock ? null : C.deadline(new Date(o.at), +L.st.league.clock_hours, L.st.league.pause_overnight);
    return `<p style="margin:3px 0;font-size:13px">${lgTag(sp)} <b>${esc(teamName(o.slot))}</b> picks a coach now ${due ? `<span class="pos">(auto-picked ${esc(when(due))} if not)</span>` : ""}${waiting.length ? ` <span class="pos">· then ${waiting.map(esc).join(", ")}</span>` : ""}</p>`; }).join("");
  const pick = mine.map(sp => `<div style="margin-top:10px"><span class="hint">${L.me === L.coachLine[sp].slot ? "Your" : esc(teamName(L.coachLine[sp].slot)) + "'s"} ${sp} coach (free pick)</span><div class="row" style="margin-top:4px">` +
    L.coaches.filter(c => c.sport === sp && !L.taken.has(c.id)).sort((a, b) => E.coachEV(b) - E.coachEV(a)).slice(0, 6)
      .map(c => `<button class="mini" data-coach="${esc(c.id)}" title="${esc(c.club)} · expected bonus ${f0(E.coachEV(c))}">${img(teamLogo(sp, c.team), "tl", "")} ${esc(c.team)} · ${esc(c.name)}</button>`).join(" ") +
    ` <button class="mini" data-coachtab="${sp}">All ${sp} coaches</button></div></div>`).join("");
  return `<div class="panel${mine.length ? " rec" : ""}" style="display:block"><h3>Coach picks</h3>${rows}${pick}</div>`;
}
const AUTO_HELP = { off: "You make every pick. If your clock runs out, the computer takes your top queued player, else the best fit.",
  queue: "When you're up and a queued player is still there, he's taken right away. Queue empty: you pick, or the clock runs.",
  full: "When you're up, the computer picks right away: your queue first, then the best player on the rankings that fits your roster (it fills open starting slots instead of stacking one position)." };
function actButtons(p){
  const t = pickingFor(), out = [];
  if (p.coach){ if ((L.cm === "after" ? canPickNow() && legal(t, p) : coachTurn(p.sport) !== null) && !L.taken.has(p.id)) out.push(`<button class="mini draft" data-coach="${esc(p.id)}">Take</button>`); return out.join(""); }
  if (canPickNow() && legal(t, p)) out.push(`<button class="mini draft" data-pick="${esc(p.id)}">Draft</button>`);
  if (L.mine && !L.done && !L.taken.has(p.id)){
    out.push(myQueue().includes(p.id) ? `<button class="mini" data-unq="${esc(p.id)}" title="In your queue: remove">Q ✓</button>` : `<button class="mini" data-q="${esc(p.id)}" title="Add to my queue">+Q</button>`);
    out.push((L.mine.watch || []).includes(p.id) ? `<button class="mini star on" data-unw="${esc(p.id)}" title="Remove from watchlist">★</button>` : `<button class="mini star" data-w="${esc(p.id)}" title="Add to watchlist">☆</button>`);
  }
  return out.join("");
}
function renderBoardList(){
  const sl = L.slotNow, t = pickingFor(), v = L.val, lockT = hasMe() ? lockInfo(L.me) : { locked: false };
  const legacyK = E.kRounds(L.settings);
  if (sl && sl.phase === "K") boardSport = "K"; else if (boardSport === "K" && !legacyK) boardSport = "ALL";
  const chips = ["ALL", ...SPORTS].concat(legacyK ? ["K"] : []).concat(L.settings.coaches ? ["C"] : []);
  if (!chips.includes(boardSport) && !boardSport.startsWith("C:")) boardSport = "ALL";
  const sportSel = SPORTS.includes(boardSport) ? boardSport : null;
  const posOpts = sportSel ? [...new Set(L.pool[sportSel].filter(p => E.hasK(L.settings) || !E.isK(p)).map(posGroup))].sort() : [];
  const mustLegal = lockT.locked && sl && L.me === sl.t;
  $("dv").innerHTML = `${kindOf(L.settings) === "S" ? `<div id="sprog-d"></div>` : ""}<div class="filters"><div class="chips">${chips.map(x => `<button data-sp="${x}" aria-pressed="${boardSport === x || (x === "C" && boardSport.startsWith("C"))}">${SPORTS.includes(x) ? img(leagueLogo(x), "", "") + x : x === "ALL" ? "All" : x === "K" ? "Kickers" : "Coaches"}</button>`).join("")}</div></div>
    <div class="filters"><input type="search" id="d-search" data-live placeholder="Player or club (PHI)" style="width:180px" value="${esc(boardQ)}">
      ${sportSel ? `<select id="d-filter" data-live aria-label="Position"><option value="">All positions</option>${posOpts.map(p => `<option${p === boardPos ? " selected" : ""}>${p}</option>`).join("")}</select>` : ""}
      ${boardSport.startsWith("C") ? "" : `<select id="d-rank" data-live><option value="vor">Rank: overall value</option><option value="fit">Rank: best for my roster</option><option value="proj">Rank: projected points</option><option value="adp">Rank: ADP</option></select>
      <label class="chk"><input type="checkbox" id="d-legal" data-live${onlyLegal || mustLegal ? " checked" : ""}${mustLegal ? " disabled" : ""}><span>Only players I can draft</span></label>`}</div>
    <div class="plist" id="d-list"></div>`;
  if (kindOf(L.settings) === "S") research().then(R => { const el = $("sprog-d"); if (el) el.innerHTML = progressHtml(R, curPeriod(R, L.settings)); }).catch(() => {});
  $("dv").querySelectorAll("[data-sp]").forEach(b => b.onclick = () => { boardSport = b.dataset.sp; boardPos = ""; renderBoardList(); });
  if ($("d-filter")) $("d-filter").onchange = () => { boardPos = $("d-filter").value; renderBoardList(); };
  if ($("d-rank")){ $("d-rank").value = boardRank; $("d-rank").onchange = () => { boardRank = $("d-rank").value; renderBoardList(); }; }
  if ($("d-legal")) $("d-legal").onchange = () => { onlyLegal = $("d-legal").checked; renderBoardList(); };
  $("d-search").oninput = () => { boardQ = $("d-search").value; clearTimeout(renderBoardList.h); renderBoardList.h = setTimeout(() => { fillBoard(); }, 120); };
  fillBoard();
  function fillBoard(){
    const q = norm(boardQ.trim()), club = q && SPORTS.some(sp => SNAP.teams[sp].some(c => c.toLowerCase() === q));
    if (boardSport.startsWith("C")){
      const sp0 = boardSport.slice(2) || null, mineT = hasMe() ? L.me : t;
      const list = L.coaches.filter(c => (!sp0 || c.sport === sp0) && !L.taken.has(c.id) && (!q || norm(c.name).includes(q) || norm(c.team) === q || norm(c.club).includes(q))).sort((a, b) => E.coachEV(b) - E.coachEV(a));
      $("d-list").innerHTML = `<table><thead><tr><th>Coach</th><th>Sport</th><th class="n">Record</th><th class="n">Playoffs</th><th class="n">Title</th><th class="n">Exp. bonus</th><th></th></tr></thead><tbody>` +
        list.map(c => { const rp = E.rankP(c.sport)[c.teamIdx], pct = x => Math.round(100 * x) + "%";
          return `<tr><td>${pcell(c)}</td><td>${lgTag(c.sport)}</td><td class="n pos">${c.record.w}-${c.record.l}${c.record.otl ? "-" + c.record.otl : ""}</td><td class="n">${pct(rp[E.PLAYOFF_N[c.sport]])}</td><td class="n">${pct(rp[1])}</td><td class="n">${f1(E.coachEV(c))}</td><td><div class="acts">${actButtons(c)}</div></td></tr>`; }).join("") + `</tbody></table>` +
        (L.cm === "after" && mineT >= 0 ? `<p class="hint" style="padding:8px">${coachSportsLeft(mineT).length ? "Coaches you still need: " + coachSportsLeft(mineT).join(", ") : "You have all four coaches."}</p>` : "");
      return;
    }
    const meSt = hasMe() ? E.rosterState(roster(L.me), L.settings) : null;
    const key = boardRank === "proj" ? (p => v.proj(p)) : boardRank === "adp" ? (p => { const a = appAdp(p); return a ? -a.adp : p.adp ? -p.adp - 0.01 : -1e9; }) : boardRank === "fit" && meSt ? (p => E.fitValue(p, meSt, v, L.settings)) : (p => v.vor(p));
    const legalFor = hasMe() ? L.me : t, filterLegal = (onlyLegal || mustLegal) && legalFor >= 0;
    let list = L.all.filter(p => !L.taken.has(p.id) && (boardSport === "ALL" ? !(legacyK && E.isK(p)) : boardSport === "K" ? E.isK(p) : p.sport === boardSport) && (!boardPos || posGroup(p) === boardPos) &&
      (!q || (club ? norm(p.team || "") === q : norm(p.name).includes(q))));
    if (filterLegal){ const st = E.rosterState(roster(legalFor), L.settings), left = mainLeft(legalFor); list = list.filter(p => E.canTake(p, st, L.settings, left)); }
    list = list.sort((a, b) => key(b) - key(a)).slice(0, 200);
    $("d-list").innerHTML = `<table><thead><tr><th class="n">Ovr</th><th>Player</th><th>Rank</th><th class="n">Proj</th><th class="n hide-s" title="Projected games this league year">G</th><th class="n hide-s" title="Average draft position on this site (12-team scale); ᴱ = ESPN's, before there are drafts here">ADP</th><th></th></tr></thead><tbody>` +
      (list.map(p => `<tr><td class="n pos">${L.ovr.get(p.id) || "–"}</td><td>${pcell(p)}</td>
        <td><div class="rkcell">${lgTag(p.sport, `${p.sport} ${L.srank.get(p.id)}`)}<small>${posGroup(p)} ${L.prank.get(p.id)}</small></div></td>
        <td class="n">${f0(v.proj(p))}</td><td class="n pos hide-s">${Math.round(v.games(p))}</td><td class="n hide-s">${adpCell(p)}</td>
        <td><div class="acts">${actButtons(p)}</div></td></tr>`).join("") || `<tr><td colspan="7">No available player matches.</td></tr>`) + `</tbody></table>`;
  }
}
function renderList(kind){
  const ids = kind === "queue" ? myQueue() : myWatch();
  $("dv").innerHTML = (kind === "queue" ? `<div class="row" style="justify-content:space-between;margin-bottom:6px">
      <label class="fld" style="flex-direction:row;align-items:center;gap:8px">Auto-draft <select id="q-auto">${[["off","Off"],["queue","Queue auto"],["full","Full auto"]].map(([v, l]) => `<option value="${v}"${L.mine.auto === v ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
      <p class="hint" style="margin:0 0 8px">${esc(AUTO_HELP[L.mine.auto] || "")}</p>` : "") +
    (ids.map((id, i) => { const p = L.byId.get(id); if (!p) return "";
      return `<div class="qrow"><span class="pos">${kind === "queue" ? i + 1 : "★"}</span>${pcell(p, ` · ${p.sport} #${L.srank.get(p.id) || "–"} · ovr ${L.ovr.get(p.id) || "–"}`)}
        <span class="acts">${canPickNow() && legal(pickingFor(), p) ? `<button class="mini draft" data-pick="${esc(id)}">Draft</button>` : ""}
        ${kind === "queue" ? `<button class="mini" data-up="${i}" ${i ? "" : "disabled"} title="Move up">↑</button><button class="mini" data-down="${i}" ${i < ids.length - 1 ? "" : "disabled"} title="Move down">↓</button><button class="mini" data-unq="${esc(id)}" title="Remove">✕</button>`
          : `${myQueue().includes(id) ? "" : `<button class="mini" data-q="${esc(id)}">+Q</button>`}<button class="mini" data-unw="${esc(id)}" title="Remove">✕</button>`}</span></div>`; }).join("")
     || `<p class="hint">Empty.</p>`);
  if ($("q-auto")) $("q-auto").onchange = () => saveTeam({ p_auto: $("q-auto").value });
  const swap = (i, j) => { const a = myQueue(); [a[i], a[j]] = [a[j], a[i]]; saveTeam({ p_queue: a }); };
  $("dv").querySelectorAll("[data-up]").forEach(b => b.onclick = () => swap(+b.dataset.up - 1, +b.dataset.up));
  $("dv").querySelectorAll("[data-down]").forEach(b => b.onclick = () => swap(+b.dataset.down, +b.dataset.down + 1));
}
/* A roster, sport by sport: the lineup the projections would start, then that sport's bench. */
function lineupOf(t, sp){
  const mine = roster(t).filter(p => p.sport === sp && !p.coach && !p.missing);
  const lu = E.lineupFrom(mine.map(p => ({ p, pts: Math.max(0.001, L.val.proj(p)) })), sp, L.settings);
  const used = new Set(lu.fills.filter(f => f.player).map(f => f.player.id));
  return { fills: lu.fills, bench: mine.filter(p => !used.has(p.id)).sort((a, b) => L.val.proj(b) - L.val.proj(a)), coach: roster(t).find(p => p.coach && p.sport === sp) };
}
// the coach bonus a team has been paid in a sport ("+25"), once that sport's result is in
const coachPaid = (t, sp) => { const r = (L.st.scores || []).find(x => x.slot === t && x.sport === "HC-" + sp); return r ? `<span title="Coach bonus">${+r.pts > 0 ? "+" : ""}${f0(+r.pts)}</span>` : ""; };
function rosterCards(t, compact){
  const need = hasMe() && t === L.me && !L.done ? new Set() : null;
  // after the draft, once there are scores: each player's lineup points this year instead of a projection
  const C = L.done && scoreRows().length ? contrib() : null, pv = p => C ? f0((C.get(p.id) || { lu: 0 }).lu) : f0(L.val.proj(p));
  return SPORTS.map(sp => { const x = lineupOf(t, sp), full = x.fills.filter(f => f.player).length;
    return `<div class="rsport ${sp}"><div class="hd"${L.done && curTab() === "team" ? ` data-ts="${sp}" style="cursor:pointer"` : ""}><span>${lgTag(sp)}${L.done ? ` <span class="cnt">(${full + x.bench.length})</span>` : ""}</span>${L.done ? "" : `<span class="cnt${full === x.fills.length ? " full" : ""}">${full}/${x.fills.length} starters</span>`}</div>` +
      x.fills.map(f => `<div class="srow${f.player ? "" : " need"}"><span class="sn">${esc(f.slot)}</span>${f.player ? pcell(f.player) : `<span class="empty">open</span>`}<span class="pv">${f.player ? pv(f.player) : ""}</span></div>`).join("") +
      (x.bench.length ? `<div class="subhd">Bench · ${x.bench.length}</div>` + x.bench.map(p => `<div class="srow bn"><span class="sn">${esc(posGroup(p))}</span>${pcell(p)}<span class="pv">${pv(p)}</span></div>`).join("") : "") +
      (L.settings.coaches ? `<div class="srow bn"><span class="sn">HC</span>${x.coach ? pcell(x.coach) : `<span class="empty">no coach yet</span>`}<span class="pv">${x.coach ? coachPaid(t, sp) : ""}</span></div>` : "") + `</div>`; }).join("");
}
function rosterSide(){
  const t = sideTeam, R = roster(t), bench = R.filter(p => !p.coach).length - SPORTS.reduce((a, sp) => a + lineupOf(t, sp).fills.filter(f => f.player).length, 0);
  return `<div class="row" style="margin-bottom:8px;justify-content:space-between"><select id="side-team" data-live aria-label="Roster">${[...Array(L.settings.teams).keys()].map(x => `<option value="${x}"${x === t ? " selected" : ""}>${esc(teamName(x))}${x === L.me ? " (you)" : ""}</option>`).join("")}</select></div>
    <div class="benchsum"><span>${R.filter(p => !p.coach).length} players</span>${L.done ? "" : `<span>Bench ${Math.max(0, bench)}/${L.settings.bench}</span>`}${L.settings.coaches ? `<span>Coaches ${R.filter(p => p.coach).length}/4</span>` : ""}</div>` + rosterCards(t);
}
let gridScrolled = -1;
function renderGrid(){
  $("dv").innerHTML = `<div class="row" style="justify-content:flex-end;margin-bottom:8px"><span class="legend">${SPORTS.map(sp => `<span class="sw s-${sp}"></span>${sp}`).join(" ")}</span></div><div class="gridwrap" id="d-gridwrap"><table class="grid" id="d-grid"></table></div>`;
  const T = L.settings.teams, rounds = [], byPlan = new Map(), coachOf = {}, after = L.cm === "after";
  L.plan.forEach((sl, k) => { (rounds[sl.round] ||= { sl, first: k, picks: new Array(T) }).picks[sl.t] = k; });
  const keptBy = {}; let k = 0;
  for (const x of L.st.picks){ if (x.kind === "keeper") (keptBy[x.slot] ||= []).push(x); else if (!after && (x.kind || "player") === "coach") coachOf[x.slot + "|" + x.id.split(":")[0]] = x; else byPlan.set(k++, x); }
  const onPlan = L.slotNow ? L.np : -1, owedKey = new Set(L.owed.map(o => o.slot + "|" + o.sport));
  const cell = (x, now, mine, label) => { const p = x ? (L.byId.get(x.id) || { name: x.id.split(":").pop(), sport: x.id.split(":")[0], pos: [], id: x.id }) : null;
    const cls = ["cell", p ? "s-" + p.sport : "", now ? "now" : "", mine ? "mine" : ""].join(" ");
    return `<td class="${cls}" title="${p ? esc(p.name) + (x.auto ? " (auto-pick)" : "") : label}"${p && p.id ? ` data-card="${esc(p.id)}" style="cursor:pointer"` : ""}>${p ? `<b>${esc(shortName(p.name))}</b><i>${p.coach ? "HC" : p.pos.join("/")} · ${esc(p.team || "")}${x.auto ? " · auto" : ""}</i>` : `<i class="pk">${now ? "on the clock" : label}</i>`}</td>`; };
  const cols = L.settings.order || [...Array(T).keys()];
  const head = `<thead><tr><th class="rd">Rd</th>${cols.map(t => `<th class="${t === L.me ? "mine" : ""}" title="${esc(teamName(t))}">${esc(teamName(t))}</th>`).join("")}</tr></thead>`;
  const nk = Math.max(0, ...Object.values(keptBy).map(a => a.length));
  let body = [...Array(nk).keys()].map(i => `<tr class="special"><th class="rd">Kept</th>${cols.map(t => cell((keptBy[t] || [])[i], false, t === L.me, "")).join("")}</tr>`).join("") + rounds.map((r, ri) => `<tr data-r="${ri}"${r.sl.phase !== "main" ? ' class="special"' : ""}><th class="rd">${r.sl.phase === "main" ? ri + 1 : r.sl.phase === "K" ? "K" : r.sl.sport ? r.sl.sport + " HC" : "HC"}</th>` +
    cols.map(t => { const n = r.picks[t]; return cell(byPlan.get(n), n === onPlan, t === L.me, `${ri + 1}.${String(n - r.first + 1).padStart(2, "0")}`); }).join("") + `</tr>`).join("");
  if (L.cm === "earned") body += SPORTS.map(sp => `<tr class="special" data-r="c${sp}"><th class="rd">${sp} HC</th>` +
    cols.map(t => cell(coachOf[t + "|" + sp], owedKey.has(t + "|" + sp), t === L.me, "fill lineup")).join("") + `</tr>`).join("");
  $("d-grid").innerHTML = head + `<tbody>${body}</tbody>`;
  const r = L.slotNow ? String(L.slotNow.round) : null;
  if (r !== null){ const row = $("d-grid").querySelector(`tr[data-r="${r}"]`), wrap = $("d-gridwrap"); if (row) wrap.scrollTop = Math.max(0, row.offsetTop - wrap.clientHeight / 2); gridScrolled = r; }
}
/* After the draft: the board and every pick in order. */
let doneView = "board";
function renderDraftDone(){
  const views = [["board", "Board"], ["picks", "Picks in order"], ["grades", "Grades"]];
  $("tab").innerHTML = `<div class="panel"><div class="subtabs">${views.map(([k, l]) => `<button data-ddv="${k}" aria-selected="${k === doneView}">${l}</button>`).join("")}</div><div id="dv"></div></div>`;
  document.querySelectorAll("[data-ddv]").forEach(b => b.onclick = () => { doneView = b.dataset.ddv; renderDraftDone(); });
  if (doneView === "board") renderGrid();
  else if (doneView === "grades") $("dv").innerHTML = recapHtml();
  else {
    const T = L.settings.teams;
    $("dv").innerHTML = `<div class="plist"><table><thead><tr><th class="n">Pick</th><th class="n">Rd</th><th>Team</th><th>Player</th><th>Pos</th></tr></thead><tbody>` +
      L.st.picks.map((x, i, a) => { const p = L.byId.get(x.id) || { id: x.id, name: x.id.split(":").pop(), sport: x.id.split(":")[0], pos: [], team: "" }, pl = L.plan[x.n], nk = a.filter(y => y.kind === "keeper").length;
        return `<tr class="${x.slot === L.me ? "me" : ""}"><td class="n pos">${x.kind === "keeper" ? "" : i + 1 - nk}</td><td class="n pos">${x.kind === "keeper" ? "Kept" : pl ? `${pl.round + 1}.${String(x.n % T + 1).padStart(2, "0")}` : ""}</td><td>${esc(teamName(x.slot))}</td><td>${pcell(p, x.auto ? " · auto" : "")}</td><td class="pos">${p.coach ? "HC" : `${esc(p.sport)} ${esc(p.pos.join("/"))}`}</td></tr>`; }).join("") +
      `</tbody></table></div>`;
  }
}
function renderLog(){
  $("dv").innerHTML = `<div class="plist"><table><thead><tr><th class="n">#</th><th>Team</th><th>Player</th><th>When</th></tr></thead><tbody>` +
    (L.st.picks.slice().reverse().slice(0, 300).map(x => { const p = L.byId.get(x.id) || { id: x.id, name: x.id.split(":").pop(), sport: x.id.split(":")[0], pos: [], team: "" };
      return `<tr class="${x.slot === L.me ? "me" : ""}"><td class="n pos">${x.n + 1}</td><td>${esc(teamName(x.slot))}</td><td>${pcell(p, x.auto ? " · auto" : "")}</td><td class="pos">${esc(when(x.at))}</td></tr>`; }).join("")
     || `<tr><td colspan="4">No picks yet.</td></tr>`) + `</tbody></table></div>`;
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
  return ({ P: "P", SP: "P", RP: "P", RHP: "P", LHP: "P", C: "C", "1B": "1B", "2B": "2B", "3B": "3B", SS: "SS", OF: "OF", LF: "OF", CF: "OF", RF: "OF", DH: "DH", IF: "2B", INF: "2B", UT: "2B" })[raw] || null;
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
  return `<details class="panel" id="w-panel" style="margin-top:14px"${found.length ? " open" : ""}><summary>Prospects (${w.length}) · add a college player who isn't in the pool</summary>
    <p style="margin-top:10px">Type his name and sport and hit Find; the site looks him up on ESPN. Anyone in the league can add one and he goes on everyone's board. He scores once he plays in his pro league inside this league year.</p>
    <div class="row" style="align-items:flex-end">
      <label class="fld">Sport <select id="w-sport" data-live>${SPORTS.map(x => `<option${x === foundSport ? " selected" : ""}>${x}</option>`).join("")}</select></label>
      <label class="fld">Name <input type="text" id="w-name" data-live maxlength="40" placeholder="e.g. Jeremiah Smith"></label>
      <button class="act" id="w-find">Find</button><span class="hint" id="w-note"></span></div>
    <div id="w-found" style="margin-top:8px"></div>
    ${w.length ? `<div class="tw" style="margin-top:10px"><table><tbody>${w.map(x => { const p = L.byId.get(x.id) || x; return `<tr><td>${pcell(p)}</td><td class="pos">${x.comp ? "like " + esc((L.byId.get(x.comp) || { name: x.comp }).name) : f1(x.ppg) + " pts/g"}${x.espn ? "" : " · not linked to ESPN"}</td><td>${L.taken.has(x.id) ? `<span class="pos">drafted</span>` : `<button class="mini" data-wrm="${esc(x.id)}">Remove</button>`}</td></tr>`; }).join("")}</tbody></table></div>` : ""}
  </details>`;
}
function wireProspects(){
  if (!$("w-find")) return;
  $("w-sport").onchange = () => { foundSport = $("w-sport").value; found = []; foundSel = null; showFound(); };
  const showFound = () => {
    const sp = foundSport;
    $("w-found").innerHTML = found.length ? found.map((f, i) => `<label class="chk" style="margin:4px 0"><input type="radio" name="wf" value="${i}"${i === foundSel ? " checked" : ""}><span>${esc(f.name)} · ${esc(f.team || f.league)} ${f.rawPos ? "· " + esc(f.rawPos) : ""} ${f.year ? "· " + esc(f.year) : ""}${f.pos ? "" : " <em>position not recognized; pick one below</em>"}</span></label>`).join("") +
      `<div class="settings" style="margin-top:8px"><label class="fld">Position <select id="w-pos" data-live>${[...new Set(E.expandSlots(sp, L.settings).flatMap(x => x.elig))].map(p => `<option>${p}</option>`).join("")}</select></label>
       <label class="fld">Projects like (optional) <select id="w-comp" data-live></select></label>
       <label class="fld">Or points per game (optional) <input type="number" id="w-ppg" data-live min="0" step="0.1"></label></div>
       <div class="row" style="margin-top:8px"><button class="act primary" id="w-add">Add to the board</button></div>` : "";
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
      try { await call("add_writein", { p_code: L.code || L.cc, p_player: player }); toast(`${f.name} added to the board.`); found = []; foundSel = null; L.st.writeins = []; await refresh(true); }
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
  document.querySelectorAll("[data-wrm]").forEach(b => b.onclick = async () => { try { await call("remove_writein", { p_code: L.code || L.cc, p_id: b.dataset.wrm }); L.st.writeins = []; await refresh(true); } catch(e){ toast(e.message); } });
}

/* ---------- my team / any team ---------- */
/* ---------- notifications (your own team): offers, claims, drops, arrivals, recent results ---------- */
const pickRounds = () => E.ltype(L.settings) === "dynasty" ? (L.settings.rookieRounds || 4) : Math.min(10, Math.max(1, E.mainRounds(L.settings) - (L.settings.keepers || 0)));
const pickTradeOn = () => !!(L.settings.pickTrades && L.settings.nextSeason && (L.tx.mode === "trades" || L.tx.mode === "both"));
const pickOwner = pk => { const r = (L.st.pickowners || []).find(x => x.pick === pk); return r ? r.slot : +pk.split(":")[3]; };
function picksOf(t){
  if (!pickTradeOn()) return [];
  const out = []; for (let r = 1; r <= pickRounds(); r++) for (let o = 0; o < L.settings.teams; o++){ const pk = `PICK:${L.settings.nextSeason}:${r}:${o}`; if (pickOwner(pk) === t) out.push(pk); }
  return out;
}
const pickName = pk => { const [, y, r, o] = pk.split(":"); return `${y} round ${r} pick (${teamName(+o)})`; };
const assetName = id => id.startsWith("PICK:") ? `<span class="pk">${esc(pickName(id))}</span>` : plink(L.byId.get(id) || { id, name: id.split(":").slice(1).join(":") });
const assets = ids => ids.map(assetName).join(", ");
function notesHtml(){
  const me = L.me, nowT = Date.now() + L.skew, rows = [], recent = x => nowT - +new Date(x) < 14 * 864e5;
  const row = (k, lbl, body, when, acts = "") => rows.push(`<div class="note-it"><span class="txk ${k}">${lbl}</span><span>${body}${when ? `<small>${esc(when)}</small>` : ""}</span><span class="acts">${acts}</span></div>`);
  for (const x of L.st.trades.filter(x => x.status === "proposed" && x.to === me))
    row("trade", "Offer", `<b>${esc(teamName(x.from))}</b> offers ${assets(x.give)} for ${assets(x.get)}`, "sent " + day(x.at), `<button class="mini" data-tview="${x.id}">View</button><button class="mini primary" data-ta="${x.id}">Accept</button><button class="mini" data-tr="${x.id}">Reject</button>`);
  for (const x of L.st.trades.filter(x => x.status === "proposed" && x.from === me))
    row("trade", "Offered", `You offered ${assets(x.give)} to <b>${esc(teamName(x.to))}</b> for ${assets(x.get)}`, "waiting since " + day(x.at), `<button class="mini" data-tc="${x.id}">Cancel</button>`);
  for (const x of L.st.trades.filter(x => x.status === "accepted" && (x.from === me || x.to === me)))
    row("trade", "Accepted", `Trade with <b>${esc(teamName(x.from === me ? x.to : x.from))}</b>: you get ${assets(x.from === me ? x.get : x.give)}`, "players move when their week ends");
  for (const c of (L.mine && L.mine.claims) || [])
    row("add", "Claim", `Add ${assetName(c.add)}${c.drop ? `, drop ${assetName(c.drop)}` : ""}${L.tx.waiver === "faab" ? ` · $${c.bid}` : ""}`, "decided " + day(W.nextBoundary(sportOf(c.add), nowT)), `<button class="mini" data-cx="${c.id}">Cancel</button>`);
  for (const h of L.pendingOut.filter(x => x.slot === me)){ const pd = pendingDrop(h.id);
    row("drop", pd && pd.solo ? "Drop" : "Leaving", assetName(h.id), "leaves " + day(h.until), pd && pd.solo ? `<button class="mini" data-undrop="${esc(h.id)}">Cancel</button>` : ""); }
  for (const h of L.pendingIn.filter(x => x.slot === me)) row("add", "Joining", assetName(h.id), day(h.since));
  for (const c of L.st.claims.filter(c => c.slot === me && recent(c.at)))
    row(c.status === "won" ? "add" : "none", c.status === "won" ? "Won" : "Missed", `${c.status === "won" ? "You claimed" : "You missed on"} ${assetName(c.add)}${c.note ? ` <span class="pos">${esc(c.note)}</span>` : ""}`, day(c.at));
  for (const x of L.st.trades.filter(x => ["done", "rejected", "failed", "vetoed", "cancelled"].includes(x.status) && (x.from === me || x.to === me) && recent(x.decided || x.at)))
    row(x.status === "done" ? "trade" : "none", { done: "Traded", rejected: "Rejected", failed: "Failed", vetoed: "Vetoed", cancelled: "Cancelled" }[x.status],
      `Trade with <b>${esc(teamName(x.from === me ? x.to : x.from))}</b>: ${assets(x.from === me ? x.give : x.get)} for ${assets(x.from === me ? x.get : x.give)}${x.note ? ` <span class="pos">${esc(x.note)}</span>` : ""}`, day(x.decided || x.at));
  const faab = (L.tx.mode === "waivers" || L.tx.mode === "both") && L.tx.waiver === "faab" ? `<span class="faab">FAAB $${(L.st.teams[me] || {}).faab}</span>` : "";
  return `<div class="notes-h"><h3>Notifications</h3>${faab}</div>${rows.join("") || `<p class="hint">Nothing new.</p>`}`;
}
function wireNotes(){
  const box = $("notes"); if (!box) return;
  const ans = (id, a) => rpc("answer_trade", { p_code: L.code, p_id: id, p_answer: a }).then(() => toast({ accept: "Trade accepted.", reject: "Trade rejected.", cancel: "Offer cancelled." }[a]), e => toast(e.message)).then(() => { closeCard(); refresh(true); });
  box.querySelectorAll("[data-ta]").forEach(b => b.onclick = () => ans(+b.dataset.ta, "accept"));
  box.querySelectorAll("[data-tr]").forEach(b => b.onclick = () => ans(+b.dataset.tr, "reject"));
  box.querySelectorAll("[data-tc]").forEach(b => b.onclick = () => ans(+b.dataset.tc, "cancel"));
  box.querySelectorAll("[data-tview]").forEach(b => b.onclick = () => viewTrade(+b.dataset.tview, ans));
  box.querySelectorAll("[data-cx]").forEach(b => b.onclick = async () => { try { L.mine = await rpc("cancel_claim", { p_code: L.code, p_id: +b.dataset.cx }); toast("Claim cancelled."); refresh(true); } catch(e){ toast(e.message); } });
}

/* ---------- trades: built from a player card on another team ---------- */
let trade = null;
const canTrade = p => !!(L && L.pool && route.name === "league" && L.done && !L.mock && hasMe() && (L.tx.mode === "trades" || L.tx.mode === "both") && !p.coach && L.owner.get(p.id) !== undefined && L.owner.get(p.id) !== L.me);
const tradable = t => (L.rosters[t] || []).filter(id => !id.includes(":coach:") && !L.pendingOut.some(h => h.id === id && h.slot === t)).map(id => L.byId.get(id)).filter(Boolean)
  .sort((a, b) => SPORTS.indexOf(a.sport) - SPORTS.indexOf(b.sport) || L.val.proj(b) - L.val.proj(a));
const openOffer = id => L.st.trades.find(x => x.status === "proposed" && (x.from === L.me || x.to === L.me) && x.give.concat(x.get).includes(id));
function openTrade(to, pid){ trade = { to, give: new Set(), get: new Set(pid ? [pid] : []), step: "pick" }; drawTrade(); }
// What a roster looks like after the trade, and what's wrong with it (open starting slot, bench limit, roster size).
function tradeProblems(t, out, inn){
  const ids = L.rosters[t].filter(id => !L.pendingOut.some(h => h.id === id && h.slot === t) && !out.includes(id)).concat(inn);
  const ps = ids.map(id => L.byId.get(id)).filter(p => p && !p.coach), st = E.rosterState(ps, L.settings), cap = E.benchCapOf(L.settings), who = t === L.me ? "You" : teamName(t), out2 = [];
  if (inn.length > out.length && ps.length > rosterMax(t)) out2.push(`${who} would have ${ps.length} players; the roster holds ${rosterMax(t)}.`);
  if (st.open) out2.push(`${who} would have an open starting slot (${E.openSlots(st, L.settings).map(o => o.sport + " " + o.slot).join(", ")}).`);
  const shortBy = SPORTS.filter(sp => (st.short || {})[sp] > 0);
  if (shortBy.length) out2.push(`${who} would have fewer than ${E.benchMinOf(L.settings)} bench players in ${shortBy.join(", ")}.`);
  if (cap) for (const sp of SPORTS) if (E.benchOf(sp, st) > cap) out2.push(`${who} would have ${E.benchOf(sp, st)} ${sp} bench players; the limit is ${cap}.`);
  return out2;
}
function tradeSide(t, set, key){
  const ps = tradable(t), pk = picksOf(t);
  return SPORTS.filter(sp => ps.some(p => p.sport === sp)).map(sp => `<div class="tsp"><div class="tsph">${lgTag(sp)}</div>` +
      ps.filter(p => p.sport === sp).map(p => `<label class="trow${set.has(p.id) ? " on" : ""}"><input type="checkbox" data-t${key}="${esc(p.id)}"${set.has(p.id) ? " checked" : ""}>${hs(p, "sm")}<span class="tnm"><b>${esc(p.name)}</b><small>${esc(posGroup(p))} · ${esc(p.team)}</small></span><span class="pv">${f0(L.val.proj(p))}</span></label>`).join("") + `</div>`).join("")
    + (pk.length ? `<div class="tsp"><div class="tsph">${esc(L.settings.nextSeason)} draft picks</div>${pk.map(x => `<label class="trow${set.has(x) ? " on" : ""}"><input type="checkbox" data-t${key}="${esc(x)}"${set.has(x) ? " checked" : ""}><span class="tnm"><b>Round ${x.split(":")[2]}</b><small>${esc(teamName(+x.split(":")[3]))}'s pick</small></span><span class="pv"></span></label>`).join("")}</div>` : "");
}
function drawTrade(){
  const to = trade.to, give = [...trade.give], get = [...trade.get];
  $("modal-card").classList.add("wide");
  if (trade.step === "pick"){
    $("modal-card").innerHTML = `<div class="trade"><div class="th"><h2>Trade with ${tname(to)}</h2><button class="pc-x" aria-label="Close" data-close>×</button></div>
      <div class="tcols"><div class="tcol"><h3>You give · ${give.length}</h3>${tradeSide(L.me, trade.give, "g")}</div><div class="tcol"><h3>${esc(teamName(to))} gives · ${get.length}</h3>${tradeSide(to, trade.get, "r")}</div></div>
      <div class="tfoot"><button class="act" data-close>Cancel</button><button class="act primary" id="tr-review"${give.length && get.length ? "" : " disabled"}>Review</button></div></div>`;
    $("modal-card").querySelectorAll("[data-tg],[data-tr]").forEach(b => b.onchange = () => { const s = b.dataset.tg !== undefined ? trade.give : trade.get, id = b.dataset.tg || b.dataset.tr; b.checked ? s.add(id) : s.delete(id); const sc = $("modal-card").querySelector(".tcols").scrollTop; drawTrade(); });
    $("tr-review").onclick = () => { trade.step = "review"; drawTrade(); };
  } else {
    const pl = ids => ids.filter(id => !id.startsWith("PICK:"));
    const probs = (pl(give).length > 5 || pl(get).length > 5 ? ["Up to 5 players each way."] : []).concat(tradeProblems(L.me, pl(give), pl(get)), tradeProblems(to, pl(get), pl(give)));
    $("modal-card").innerHTML = `<div class="trade"><div class="th"><h2>Review offer</h2><button class="pc-x" aria-label="Close" data-close>×</button></div>${tradeCard(L.me, to, give, get)}
      ${probs.length ? `<div class="tprob">${probs.map(x => `<p>${esc(x)}</p>`).join("")}</div>` : ""}
      <div class="tfoot"><button class="act" id="tr-back">Back</button><button class="act" data-close>Cancel</button><button class="act primary" id="tr-submit"${probs.length ? " disabled" : ""}>Submit offer</button></div></div>`;
    $("tr-back").onclick = () => { trade.step = "pick"; drawTrade(); };
    $("tr-submit").onclick = async () => {
      try { await rpc("propose_trade", { p_code: L.code, p_to: to, p_give: give, p_get: get }); toast(`Offer sent to ${teamName(to)}.`); trade = null; closeCard(); teamSel = L.me; location.hash = `#/league/${encodeURIComponent(L.id)}/team`; refresh(true); }
      catch(e){ toast(e.message); } };
  }
  $("modal").classList.remove("hidden");
}
function tradeCard(a, b, give, get){
  const list = ids => ids.map(id => { const p = L.byId.get(id);
    return id.startsWith("PICK:") ? `<div class="tli"><span class="tnm"><b>${esc(pickName(id))}</b></span></div>` : p ? `<div class="tli">${hs(p, "sm")}<span class="tnm"><b>${esc(p.name)}</b><small>${lgTag(p.sport)} ${esc(posGroup(p))} · ${esc(p.team)}</small></span><span class="pv">${f0(L.val.proj(p))}</span></div>` : ""; }).join("");
  return `<div class="tsum"><div class="tcard"><div class="tch">${tname(a)} gives</div>${list(give)}</div><div class="tcard"><div class="tch">${tname(b)} gives</div>${list(get)}</div></div>`;
}
function viewTrade(id, ans){
  const x = L.st.trades.find(y => y.id === id); if (!x) return;
  $("modal-card").classList.add("wide");
  $("modal-card").innerHTML = `<div class="trade"><div class="th"><h2>Offer from ${tname(x.from)}</h2><button class="pc-x" aria-label="Close" data-close>×</button></div>${tradeCard(x.from, x.to, x.give, x.get)}
    <div class="tfoot"><button class="act" data-close>Close</button><button class="act" id="tv-no">Reject</button><button class="act primary" id="tv-yes">Accept</button></div></div>`;
  $("modal").classList.remove("hidden");
  $("tv-yes").onclick = () => ans(id, "accept"); $("tv-no").onclick = () => ans(id, "reject");
}

/* ---------- weeks: every league week, its dates, which sports play, scores and who hit each lineup ---------- */
const weekStart = w => { const d = new Date(E.CALENDARS[L.settings.calendar].start + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 7 * (w - 1)); return d; };
const md = d => d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const nWeeks = () => E.CALENDARS[L.settings.calendar].len;
const curWeek = () => { const t = Date.now() + (L.skew || 0); for (let w = 1; w <= nWeeks(); w++) if (t < +weekStart(w + 1)) return w; return nWeeks(); };
const liveSports = w => SPORTS.filter(sp => (E.CALENDARS[L.settings.calendar].weeks[sp] || []).some(([a, b]) => w >= a && w <= b));
let weekSel = 0, wkTeam = null, twOpen = null;
function weeksPanel(t){
  if (!weekSel) weekSel = isReplay() ? L.replay.now : Math.min(curWeek(), nWeeks());
  const st = w => t && t.weeks[w] ? (t.open.has(w) ? "live" : "done") : (w === curWeek() && Date.now() + L.skew >= +weekStart(1) ? "live" : "");
  return `<div class="panel"><div class="row" style="justify-content:space-between;margin-bottom:8px"><h2 style="margin:0">Weeks</h2></div>
    <div class="wkstrip" id="wkstrip">${[...Array(nWeeks()).keys()].map(i => i + 1).map(w => `<button data-wk="${w}" class="${st(w)}" aria-pressed="${w === weekSel}"><span>Wk</span><b>${w}</b></button>`).join("")}</div>
    <div id="wk-body"></div></div>`;
}
async function renderWeek(t){
  const w = weekSel, T = L.settings.teams, el = $("wk-body"); if (!el) return;
  const head = `<div class="wkhead"><b>Week ${w}</b><span class="wksp">${liveSports(w).map(sp => lgTag(sp)).join("") || `<span class="pos">No games</span>`}</span></div>`;
  const row = t && t.weeks[w];
  if (!row){ el.innerHTML = head + `<p class="hint">${+weekStart(w) > Date.now() + L.skew ? "Not played yet." : "No scores yet."}</p>`; return; }
  el.innerHTML = head + `<p class="hint">Loading…</p>`;
  let det = []; try { det = await weekDetail(w); } catch(e){}
  if (weekSel !== w || !$("wk-body")) return;
  const tot = tm => row[tm].reduce((a, b) => a + b, 0), order = [...Array(T).keys()].sort((a, b) => tot(b) - tot(a));
  if (wkTeam === null || wkTeam >= T) wkTeam = hasMe() ? L.me : order[0];
  $("wk-body").innerHTML = head + `<div class="tw"><table><thead><tr><th class="n">#</th><th>Team</th>${SPORTS.map(s => `<th class="n">${lgTag(s)}</th>`).join("")}<th class="n">Week</th></tr></thead><tbody>` +
    order.map((tm, i) => `<tr class="${tm === L.me ? "me" : ""}${tm === wkTeam ? " sel" : ""}" data-wkt="${tm}" style="cursor:pointer"><td class="n">${i + 1}</td><td>${tname(tm)}</td>${row[tm].map(v => `<td class="n">${v ? f1(v) : "·"}</td>`).join("")}<td class="n big">${f1(tot(tm))}</td></tr>`).join("") + `</tbody></table></div>
    <h3 style="margin-top:14px">${esc(teamName(wkTeam))} · week ${w} lineups</h3>${lineupsHtml(det, wkTeam)}`;
  $("wk-body").querySelectorAll("[data-wkt]").forEach(r => r.onclick = () => { wkTeam = +r.dataset.wkt; renderWeek(t); });
}
function lineupsHtml(det, tm){
  const cols = SPORTS.map(sp => { const d = det.find(x => x.slot === tm && x.sport === sp); if (!d || !d.lineup) return "";
    return `<div class="lu ${sp}"><div class="luh">${lgTag(sp)}<b>${f1(+d.pts)}</b></div>${d.lineup.map(f => `<div class="lur"><span class="sn">${esc(f.s || "")}</span>${f.id ? `<span>${assetName(f.id)}</span><span class="pv">${f1(f.pts)}</span>` : `<span class="pos">empty</span><span></span>`}</div>`).join("")}</div>`; }).join("");
  return cols ? `<div class="lugrid">${cols}</div>` : `<p class="hint">No lineups this week.</p>`;
}
// A team's season, week by week: points by sport, rank that week; open a week to see who hit the lineup.
function teamWeeksHtml(t, tot){
  const T = L.settings.teams, ws = tot ? Object.keys(tot.weeks).map(Number).sort((a, b) => b - a) : [];
  if (!ws.length) return `<div class="panel"><h3>Weekly scores</h3><p class="hint">Week 1 starts ${esc(day(weekStart(1)))}.</p></div>`;
  return `<div class="panel"><h3>Weekly scores</h3><div class="tw"><table><thead><tr><th>Week</th>${SPORTS.map(s => `<th class="n">${lgTag(s)}</th>`).join("")}<th class="n">Total</th><th class="n">Rank</th></tr></thead><tbody>` +
    ws.map(w => { const r = tot.weeks[w], sum = r[t].reduce((a, b) => a + b, 0), rank = 1 + [...Array(T).keys()].filter(x => r[x].reduce((a, b) => a + b, 0) > sum).length;
      return `<tr data-tw="${w}" style="cursor:pointer" class="${twOpen === w ? "sel" : ""}"><td><b>${w}</b>${tot.open.has(w) ? ` <span class="pos">live</span>` : ""}</td>${r[t].map(v => `<td class="n">${v ? f1(v) : "·"}</td>`).join("")}<td class="n big">${f1(sum)}</td><td class="n">${ord(rank)}</td></tr>` +
        (twOpen === w ? `<tr class="lurow"><td colspan="${SPORTS.length + 3}"><div id="tw-det"><p class="hint">Loading…</p></div></td></tr>` : ""); }).join("") + `</tbody></table></div></div>`;
}
function wireTeamWeeks(t){
  document.querySelectorAll("[data-tw]").forEach(r => r.onclick = () => { const w = +r.dataset.tw; twOpen = twOpen === w ? null : w; renderTeam(); });
  if (twOpen && $("tw-det")){ const w = twOpen; weekDetail(w).then(det => { if (twOpen === w && $("tw-det")) $("tw-det").innerHTML = lineupsHtml(det, t); }).catch(() => {}); }
}

/* ---------- points per week (real games) and the test replay ----------
   weekly-data.js: each player's native points per week (key = weeks since Tue 1970-01-06).
   Until a league's own year has scores, the site replays last year: every league week is mapped
   to the same week one year earlier (364 days), each roster is scored as if it had been drafted
   then, and the best-ball lineups, standings and stats come from those real weeks. */
let weeklyP = null;
function weeklyData(){
  if (window.QuadWeekly) return Promise.resolve(window.QuadWeekly);
  return weeklyP || (weeklyP = new Promise((res, rej) => { const s = document.createElement("script"); s.src = "weekly-data.js"; s.onload = () => res(window.QuadWeekly); s.onerror = () => { weeklyP = null; rej(new Error("Couldn't load weekly points.")); }; document.head.appendChild(s); }));
}
const wkKeyOf = t => Math.floor((Math.floor(+t / 864e5) - 5) / 7);
const wkNative = (id, key) => { const a = window.QuadWeekly && window.QuadWeekly.w[id]; if (!a) return 0; const i = key - a[0] + 1; return i >= 1 && i < a.length ? a[i] : 0; };
const replayKey = w => wkKeyOf(+weekStart(w) - 364 * 864e5);
// the league week whose replayed dates contain today (capped at the league year's length)
const replayNow = () => { const t = Date.now() + (L.skew || 0); let w = 1; while (w < nWeeks() && +weekStart(w + 1) - 364 * 864e5 <= t) w++; return w; };
function buildReplay(){
  if (!window.QuadWeekly || !L.done || L.mock || L.st.scores.length) return null;
  const sig = JSON.stringify(L.rosters) + L.seed;
  if (L.replay && L.replay.sig === sig) return L.replay;
  const T = L.settings.teams, now = replayNow(), scores = [], det = {}, CW = E.CALENDARS[L.settings.calendar].weeks;
  const inWindow = (sp, w) => (CW[sp] || []).some(([a, b]) => w >= a && w <= b);      // a sport only counts in its league weeks
  for (let w = 1; w <= now; w++){
    const key = replayKey(w); det[w] = [];
    for (let t = 0; t < T; t++) for (const sp of SPORTS){
      if (!inWindow(sp, w)) continue;
      const ps = roster(t).filter(p => p.sport === sp && !p.coach && !p.missing && (E.hasK(L.settings) || !E.isK(p)));
      const m = E.multFor(sp, L.settings), entries = ps.map(p => ({ p, pts: wkNative(p.id, key) * m }));
      if (!entries.some(e => e.pts)) continue;
      const lu = E.lineupFrom(entries, sp, L.settings), lineup = lu.fills.map(f => ({ s: f.slot, id: f.player ? f.player.id : null, pts: Math.round((f.player ? f.pts : 0) * 10) / 10 }));
      const pts = Math.round(lineup.reduce((a, f) => a + f.pts, 0) * 10) / 10;
      scores.push({ w, slot: t, sport: sp, pts, final: w < now, lineup }); det[w].push({ slot: t, sport: sp, pts, final: w < now, lineup });
    }
  }
  return L.replay = { sig, scores, det, now };
}
const isReplay = () => !!(L && L.replay && !L.st.scores.length);
const scoreRows = () => L.st.scores.length ? L.st.scores : (L.replay ? L.replay.scores : []);
const weekDetail = w => isReplay() ? Promise.resolve(L.replay.det[w] || []) : call("week_detail", { p_league: L.id, p_week: w });
const replayTag = () => isReplay() ? `<span class="testtag">Test year · last year's real games</span>` : "";
/* Season stats per player on a team: lineup points, weeks in the lineup, all his points, share of the team total. */
function contrib(){
  const rows = scoreRows(), out = new Map();
  for (const r of rows) for (const f of r.lineup || []) if (f.id){ const o = out.get(f.id) || { lu: 0, wks: 0, slot: r.slot }; o.lu += f.pts; o.wks++; out.set(f.id, o); }
  return out;
}

/* ---------- league: standings, projections, teams ---------- */
function scoreTotals(){
  const SR = scoreRows(); if (!SR.length) return null;
  const BN = E.bonusFor(L.settings);
  const T = L.settings.teams, cal = L.settings.calendar, bySport = Array.from({ length: T }, () => [0,0,0,0]), weeks = {};
  const open = new Set();
  const coach = new Array(T).fill(0);
  for (const r of SR){ if (String(r.sport).startsWith("HC-")){ coach[r.slot] += +r.pts; continue; } const si = SPORTS.indexOf(r.sport); if (si < 0) continue; bySport[r.slot][si] += +r.pts; (weeks[r.w] ||= Array.from({ length: T }, () => [0,0,0,0]))[r.slot][si] += +r.pts; if (!r.final) open.add(r.w); }
  const played = Object.keys(weeks).map(Number).filter(w => !open.has(w)), last = played.length ? Math.max(...played) : 0;
  const weekly = new Array(T).fill(0), wins = new Array(T).fill(0), all4 = new Array(T).fill(0), podium = new Array(T).fill(0), medals = Array.from({ length: T }, () => ({}));
  for (const w of played){
    const live = SPORTS.filter((sp, si) => weeks[w].some(r => r[si] > 0)), tot = weeks[w].map(r => r.reduce((a,b) => a + b, 0)), top = tot.indexOf(Math.max(...tot));
    if (Math.max(...tot) > 0){ weekly[top] += BN.weeklyPerSport * live.length; wins[top]++; }
    if (live.length === 4) weeks[w].forEach((r, t) => { if (r.every(v => v > 0)) all4[t] += BN.allFour; });
  }
  SPORTS.forEach((sp, si) => {
    const order = [...Array(T).keys()].sort((a,b) => bySport[b][si] - bySport[a][si]), end = Math.max(...E.weekRange(sp, cal));
    if (last >= end && !open.size) BN.podium.forEach((b, i) => { podium[order[i]] += b; medals[order[i]][sp] = i + 1; });
  });
  const base = bySport.map(r => r.reduce((a,b) => a + b, 0)), total = base.map((v, t) => v + weekly[t] + all4[t] + podium[t] + coach[t]);
  return { bySport, weekly, wins, all4, podium, coach, medals, total, rank: [...Array(T).keys()].sort((a,b) => total[b] - total[a]), last, weeks, open };
}
/* ---------- queue (while the draft is on): your queue, your watchlist, auto-draft ---------- */
const AUTO_OPTS = [["off", "Off", "You make every pick."], ["queue", "From my queue", "When you're up, the first player still on your queue is taken. Queue empty: it waits for you."], ["full", "Full auto", "Your queue first; queue empty, the best available player who fits."]];
function renderQueue(){
  if (!L.mine){ $("tab").innerHTML = `<div class="panel"><p>Sign in with your team code to keep a queue.</p></div>`; return; }
  const q = myQueue(), w = myWatch(), row = (p, i, kind) => `<div class="qrow" data-qi="${i}" data-kind="${kind}">${kind === "q" ? `<span class="grip" data-grip="${i}" title="Drag to reorder">≡</span><span class="pos">${i + 1}</span>` : ""}${pcell(p, ` · ${p.sport} #${L.srank.get(p.id) || "–"}`)}
      <span class="acts">${canPickNow() && legal(pickingFor(), p) ? `<button class="mini draft" data-pick="${esc(p.id)}">Draft</button>` : ""}${kind === "q"
        ? `<button class="mini" data-up="${i}" ${i ? "" : "disabled"} aria-label="Move up">↑</button><button class="mini" data-down="${i}" ${i < q.length - 1 ? "" : "disabled"} aria-label="Move down">↓</button><button class="mini" data-unq="${esc(p.id)}" aria-label="Remove">✕</button>`
        : `${q.includes(p.id) ? "" : `<button class="mini" data-q="${esc(p.id)}">Queue</button>`}<button class="mini" data-unw="${esc(p.id)}" aria-label="Remove">✕</button>`}</span></div>`;
  const canNote = window.Notification && Notification.permission === "default";
  $("tab").innerHTML = `${canNote ? `<div class="bindbar"><span>Get a notification when you're on the clock (while the site is open in a tab).</span><button class="act" id="q-note">Turn on</button></div>` : ""}<div class="panel"><h3>Auto-draft</h3><div class="optrow">${AUTO_OPTS.map(([v, l, d]) => `<div class="optcard"><label class="opt"><input type="radio" name="q-auto" value="${v}"${(L.mine.auto || "off") === v ? " checked" : ""}><span><b>${l}</b><em>${d}</em></span></label></div>`).join("")}</div></div>
    <div class="qgrid"><div class="panel"><h3>Queue · ${q.length}</h3><div id="qlist">${q.map((id, i) => L.byId.get(id) ? row(L.byId.get(id), i, "q") : "").join("") || `<p class="hint">Empty.</p>`}</div></div>
      <div class="panel"><h3>Watchlist · ${w.length}</h3>${w.map((id, i) => L.byId.get(id) ? row(L.byId.get(id), i, "w") : "").join("") || `<p class="hint">Empty.</p>`}</div></div>`;
  document.querySelectorAll('input[name="q-auto"]').forEach(r => r.onchange = () => saveTeam({ p_auto: r.value }));
  if ($("q-note")) $("q-note").onclick = () => Notification.requestPermission().then(() => renderQueue());
  const move = (i, j) => { const a = myQueue(); if (j < 0 || j >= a.length || i === j) return; const [x] = a.splice(i, 1); a.splice(j, 0, x); saveTeam({ p_queue: a }); };
  document.querySelectorAll("[data-up]").forEach(b => b.onclick = () => move(+b.dataset.up, +b.dataset.up - 1));
  document.querySelectorAll("[data-down]").forEach(b => b.onclick = () => move(+b.dataset.down, +b.dataset.down + 1));
  // drag to reorder (mouse or finger): hold the ≡ handle and slide
  document.querySelectorAll("[data-grip]").forEach(g => g.onpointerdown = e => {
    e.preventDefault(); const from = +g.dataset.grip, rowEl = g.closest(".qrow"), list = $("qlist"); let to = from; rowEl.classList.add("dragging"); g.setPointerCapture(e.pointerId);
    g.onpointermove = ev => { const rows = [...list.querySelectorAll(".qrow")]; to = rows.findIndex(r => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; }); if (to < 0) to = rows.length - 1;
      rows.forEach((r, k) => r.classList.toggle("dropbefore", k === to && k !== from)); };
    g.onpointerup = () => { g.onpointermove = g.onpointerup = null; rowEl.classList.remove("dragging"); if (to > from) to--; move(from, to); };
  });
}

/* ---------- activity: chat next to what's happening (latest picks while drafting, transactions after) ---------- */
function renderActivity(){
  const open = L.done && L.cc ? L.st.trades.filter(x => x.status === "proposed" || x.status === "accepted") : [];
  $("tab").innerHTML = `<div class="catchup act2"><div class="panel cu-chat"><div class="cuh"><h3>League chat</h3></div>${chatBox()}</div>
    <div class="panel cu-picks">${L.done ? `<div class="cu-list tall">${open.length ? `<h3>Open trades</h3>${open.map(x => `<div class="txrow"><span class="txk trade">${x.status === "accepted" ? "Accepted" : "Offer"}</span><span><b>${esc(teamName(x.from))}</b> gives ${assets(x.give)} · <b>${esc(teamName(x.to))}</b> gives ${assets(x.get)}<small>${esc(day(x.at))}</small></span><button class="mini" data-tv="${x.id}">Veto</button></div>`).join("")}` : ""}${leagueTxHtml().replace('<div class="panel">', "<div>")}</div>`
      : `<div class="cuh"><h3>Latest picks</h3><a class="mini" href="#/league/${encodeURIComponent(L.id)}/draft">Draft board</a></div><div class="cu-list tall">${recentPicksHtml(40)}</div>`}</div></div>`;
  wireChat();
  document.querySelectorAll("[data-tv]").forEach(b => b.onclick = () => rpc("commish_trade", { p_code: L.cc, p_id: +b.dataset.tv, p_answer: "veto" }).then(() => toast("Trade vetoed."), e => toast(e.message)).then(() => refresh(true)));
}

/* ---------- scoring methods to compare (standings only; the league itself scores Balanced) ---------- */
const METHODS = [["bal", "League scoring", "Each sport weighted so it decides about a quarter of the title."],
  ["raw", "Own scoring", "Every sport at its own values, no weights."],
  ["equal", "Equal share", "Each sport scaled so it is exactly 25% of all points scored in the league."],
  ["rank", "Sport ranks", "In each sport, 1st place gets one point per team down to 1 for last; most points wins."],
  ["wrank", "Weekly ranks", "Every week, in each sport that played, 1st gets one point per team down to 1 for last; summed over the year."]];
let lgMethod = "bal";
// per-sport values and totals for one week (w) or the season (w = null), under a method
function standBy(t, method, w){
  const T = L.settings.teams, raw = tm => w ? (t.weeks[w] || [])[tm] || [0, 0, 0, 0] : t.bySport[tm];
  const rankPts = vals => { const o = [...Array(T).keys()].sort((a, b) => vals[b] - vals[a]), out = new Array(T).fill(0);
    o.forEach((tm, i) => { const tied = o.filter(x => vals[x] === vals[tm]), first = o.indexOf(tied[0]); out[tm] = vals[tm] ? T - first - (tied.length - 1) / 2 : 0; }); return out; };
  let by;
  if (method === "raw") by = [...Array(T).keys()].map(tm => raw(tm).map((v, si) => v / E.multFor(SPORTS[si], L.settings)));
  else if (method === "equal"){ const S = SPORTS.map((sp, si) => [...Array(T).keys()].reduce((a, tm) => a + t.bySport[tm][si], 0)), G = S.reduce((a, b) => a + b, 0) / 4;
    by = [...Array(T).keys()].map(tm => raw(tm).map((v, si) => S[si] ? v * G / S[si] : 0)); }
  else if (method === "rank"){ const cols = SPORTS.map((sp, si) => rankPts([...Array(T).keys()].map(tm => raw(tm)[si]))); by = [...Array(T).keys()].map(tm => SPORTS.map((sp, si) => cols[si][tm])); }
  else if (method === "wrank"){ by = [...Array(T).keys()].map(() => [0, 0, 0, 0]);
    for (const wk of (w ? [w] : Object.keys(t.weeks).map(Number))) SPORTS.forEach((sp, si) => { const v = [...Array(T).keys()].map(tm => (t.weeks[wk] || [])[tm] ? t.weeks[wk][tm][si] : 0); if (v.some(x => x)) rankPts(v).forEach((x, tm) => by[tm][si] += x); }); }
  else by = [...Array(T).keys()].map(tm => raw(tm).slice());
  const total = by.map((r, tm) => r.reduce((a, b) => a + b, 0) + (method === "bal" && !w ? t.weekly[tm] + t.all4[tm] + t.podium[tm] + t.coach[tm] : 0));
  const sums = SPORTS.map((sp, si) => by.reduce((a, r) => a + r[si], 0)), all = sums.reduce((a, b) => a + b, 0);
  return { by, total, rank: [...Array(T).keys()].sort((a, b) => total[b] - total[a]), share: sums.map(x => all ? x / all : 0), pts: !["rank", "wrank"].includes(method) };
}
const methodBar = () => `<div class="mbar"><span class="pos">Scoring</span><div class="seg">${METHODS.map(([k, l]) => `<button data-mt="${k}" aria-pressed="${k === lgMethod}">${l}</button>`).join("")}</div></div><p class="mdesc">${esc(METHODS.find(m => m[0] === lgMethod)[2])}</p>`;
const shareRow = (S, cols) => `<tr class="share"><td></td><td>Share of points</td>${S.share.map(x => `<td class="n">${Math.round(100 * x)}%</td>`).join("")}${"<td></td>".repeat(cols)}</tr>`;

/* ---------- league: standings (this week, overall, by sport, by week), draft, rules ---------- */
let lgView = null;
function renderLeague(){
  const T = L.settings.teams, t = scoreTotals();
  const views = (t ? [["week", "This week"], ["overall", "Overall"], ["sport", "By sport"], ["weeks", "By week"]] : [["teams", "Teams"]]).concat([["rules", "Rules"]]);
  if (!lgView || !views.some(v => v[0] === lgView)) lgView = views[0][0];
  const goTeam = tm => `<a href="javascript:void 0" data-team="${tm}">${tname(tm)}</a>`;
  let body = "";
  if (lgView === "week"){
    const w = isReplay() ? L.replay.now : Math.max(...Object.keys(t.weeks).map(Number)), S = standBy(t, lgMethod, w), Sy = standBy(t, lgMethod, null), row = S.by;
    const tot = tm => S.total[tm], order = S.rank, fmt = v => S.pts ? f1(v) : (Math.round(v * 10) / 10);
    body = methodBar() + `<div class="panel"><div class="wkhead"><b>Week ${w}</b>${t.open.has(w) ? `<span class="live">live</span>` : ""}${replayTag()}</div>
      <div class="tw"><table><thead><tr><th class="n">#</th><th>Team</th>${SPORTS.map(s => `<th class="n">${lgTag(s)}</th>`).join("")}<th class="n">Week</th><th class="n">Season</th></tr></thead><tbody>` +
      order.map((tm, i) => `<tr class="${tm === L.me ? "me" : ""}"><td class="n">${i + 1}</td><td>${goTeam(tm)}</td>${row[tm].map(v => `<td class="n">${v ? fmt(v) : "·"}</td>`).join("")}<td class="n big">${fmt(tot(tm))}</td><td class="n pos">${S.pts ? f0(Sy.total[tm]) : Math.round(Sy.total[tm] * 10) / 10} · ${ord(Sy.rank.indexOf(tm) + 1)}</td></tr>`).join("") + (S.pts ? shareRow(S, 2) : "") + `</tbody></table></div></div>`;
  } else if (lgView === "overall"){
    const S = standBy(t, lgMethod, null), bal = lgMethod === "bal", fmt = v => S.pts ? f0(v) : (Math.round(v * 10) / 10);
    body = methodBar() + `<div class="panel"><div class="wkhead"><b>Standings</b><span>through week ${t.last || (isReplay() ? L.replay.now : 0)}</span>${replayTag()}</div>
      <div class="tw"><table><thead><tr><th class="n">#</th><th>Team</th>${SPORTS.map(s => `<th class="n">${lgTag(s)}</th>`).join("")}${bal ? `<th class="n">Bonus</th>` : ""}<th class="n">Total</th><th class="n">Back</th></tr></thead><tbody>` +
      S.rank.map((tm, i) => `<tr class="${tm === L.me ? "me" : ""}"><td class="n">${i + 1}</td><td>${goTeam(tm)}</td>${SPORTS.map((sp, si) => `<td class="n">${fmt(S.by[tm][si])}${bal && t.medals[tm][sp] ? ` <span class="medal m${t.medals[tm][sp]}">${ord(t.medals[tm][sp])}</span>` : ""}</td>`).join("")}
        ${bal ? `<td class="n pos">${f1(t.weekly[tm] + t.all4[tm] + t.podium[tm] + t.coach[tm])}</td>` : ""}<td class="n big">${fmt(S.total[tm])}</td><td class="n pos">${i ? "−" + fmt(S.total[S.rank[0]] - S.total[tm]) : ""}</td></tr>`).join("") + (S.pts ? shareRow(S, bal ? 3 : 2) : "") + `</tbody></table></div></div>`;
  } else if (lgView === "sport"){
    const S = standBy(t, lgMethod, null), fmt = v => S.pts ? f0(v) : (Math.round(v * 10) / 10);
    body = methodBar() + `<div class="sportst">${SPORTS.map((sp, si) => { const order = [...Array(T).keys()].sort((a, b) => S.by[b][si] - S.by[a][si]);
      return `<div class="panel"><div class="wkhead">${lgTag(sp)}${S.pts ? `<span>${Math.round(100 * S.share[si])}% of points</span>` : ""}${replayTag()}</div><div class="tw"><table><tbody>${order.map((tm, i) => `<tr class="${tm === L.me ? "me" : ""}"><td class="n">${i + 1}</td><td>${goTeam(tm)}</td><td class="n big">${fmt(S.by[tm][si])}</td></tr>`).join("")}</tbody></table></div></div>`; }).join("")}</div>`;
  } else if (lgView === "weeks"){
    body = weeksPanel(t);
  } else if (lgView === "teams"){
    body = `<div class="panel"><div class="tw"><table><tbody>${[...Array(T).keys()].map(tm => `<tr class="${tm === L.me ? "me" : ""}"><td>${goTeam(tm)}</td><td class="pos">${esc(ownerOf(tm))}</td><td class="n pos">${roster(tm).length} players</td></tr>`).join("")}</tbody></table></div></div>`;
  } else body = rulesHtml();
  $("tab").innerHTML = `<div class="seg lgseg">${views.map(([k, l]) => `<button data-lv="${k}" aria-pressed="${k === lgView}">${l}</button>`).join("")}</div>` + body;
  document.querySelectorAll("[data-lv]").forEach(b => b.onclick = () => { lgView = b.dataset.lv; renderLeague(); });
  document.querySelectorAll("[data-mt]").forEach(b => b.onclick = () => { lgMethod = b.dataset.mt; renderLeague(); });
  document.querySelectorAll("[data-team]").forEach(a => a.onclick = () => { teamSel = +a.dataset.team; tSport = ""; location.hash = `#/league/${encodeURIComponent(L.id)}/team`; });
  if (lgView === "weeks"){
    document.querySelectorAll("[data-wk]").forEach(b => b.onclick = () => { weekSel = +b.dataset.wk; document.querySelectorAll("[data-wk]").forEach(x => x.setAttribute("aria-pressed", x === b)); renderWeek(t); });
    const on = document.querySelector(`[data-wk="${weekSel}"]`); if (on) on.parentElement.scrollLeft = on.offsetLeft - on.parentElement.clientWidth / 2;
    renderWeek(t);
  }
}

/* ---------- my team / a team: this week, the season by sport, who's scoring ---------- */
let teamSel = null, tSport = "";
function renderTeam(){
  const T = L.settings.teams; if (teamSel === null || teamSel >= T) teamSel = hasMe() ? L.me : 0;
  const t = teamSel, tot = scoreTotals(), own = hasMe() && t === L.me;
  const chips = `<div class="tchips"><button data-ts="" aria-pressed="${!tSport}"><b>${tot ? f0(tot.total[t]) : "–"}</b><span>${tot ? `Total · ${ord(tot.rank.indexOf(t) + 1)}` : "Total"}</span></button>${SPORTS.map((sp, i) => `<button data-ts="${sp}" class="${sp}" aria-pressed="${tSport === sp}"><b>${tot ? f0(tot.bySport[t][i]) : "–"}</b><span>${lgTag(sp)}</span></button>`).join("")}</div>`;
  $("tab").innerHTML = `<div class="teamtop"><div class="tt-l"><select id="tm" data-live>${[...Array(T).keys()].map(x => `<option value="${x}"${x === t ? " selected" : ""}>${esc(teamName(x))}${x === L.me ? " (you)" : ""}</option>`).join("")}</select>
      <div class="tt-who">${own ? `<a href="#/league/${encodeURIComponent(L.id)}/account" title="Your account">${teamAv(t, "lg")}</a>` : teamAv(t, "lg")}<div><b>${esc(teamName(t))}</b>${ownerOf(t) ? `<span>${esc(ownerOf(t))}</span>` : ""}${replayTag()}</div></div></div>
      ${own && L.done && !L.mock ? `<div class="notes" id="notes">${notesHtml()}</div>` : ""}</div>
    ${L.done ? chips : ""}
    ${tSport ? sportSection(t, tSport, tot) : (L.done && tot ? thisWeekHtml(t, tot) + teamWeeksHtml(t, tot) : "") + (own ? keepersHtml() : pendingHtml(t)) + `<div class="teamgrid">${rosterCards(t)}</div>`}`;
  $("tm").onchange = () => { teamSel = +$("tm").value; twOpen = null; renderTeam(); };
  document.querySelectorAll("[data-ts]").forEach(b => b.onclick = () => { tSport = b.dataset.ts; renderTeam(); });
  wireNotes(); wireTeamWeeks(t); wireKeepers();
}
const nowWeek = tot => isReplay() ? L.replay.now : (tot ? Math.max(...Object.keys(tot.weeks).map(Number)) : 0);
function thisWeekHtml(t, tot){
  const w = nowWeek(tot), r = tot.weeks[w]; if (!r) return "";
  const T = L.settings.teams, sum = x => r[x].reduce((a, b) => a + b, 0), rank = 1 + [...Array(T).keys()].filter(x => sum(x) > sum(t)).length;
  const srank = si => 1 + [...Array(T).keys()].filter(x => r[x][si] > r[t][si]).length;
  return `<div class="panel"><div class="wkhead"><b>This week · week ${w}</b>${tot.open.has(w) ? `<span class="live">live</span>` : ""}</div>
    <div class="twk">${SPORTS.map((sp, si) => `<div class="twc ${sp}"><span>${lgTag(sp)}</span><b>${r[t][si] ? f1(r[t][si]) : "·"}</b><small>${r[t][si] ? ord(srank(si)) + " this week" : "no games"}</small></div>`).join("")}
      <div class="twc"><span>Week total</span><b>${f1(sum(t))}</b><small>${ord(rank)} of ${T}</small></div></div></div>`;
}
// one sport of a team: who has scored for it this year
function sportSection(t, sp, tot){
  const si = SPORTS.indexOf(sp), C = contrib(), teamTotal = tot ? tot.total[t] : 0, ps = roster(t).filter(p => p.sport === sp && !p.coach);
  const kf = w => isReplay() ? replayKey(w) : wkKeyOf(+weekStart(w)), last = nowWeek(tot), m = E.multFor(sp, L.settings);
  const allPts = p => { let s = 0; for (let w = 1; w <= last; w++) s += wkNative(p.id, kf(w)); return s * m; };
  const lg = [...C.entries()].filter(([id]) => id.startsWith(sp + ":")).sort((a, b) => b[1].lu - a[1].lu).map(([id]) => id);
  const rows = ps.map(p => { const c = C.get(p.id) || { lu: 0, wks: 0 }; return { p, lu: c.lu, wks: c.wks, all: allPts(p) }; }).sort((a, b) => b.lu - a.lu || b.all - a.all);
  return `<div class="panel"><div class="wkhead">${lgTag(sp)}<b>${tot ? f0(tot.bySport[t][si]) : "–"}</b><span>${tot ? ord(1 + [...Array(L.settings.teams).keys()].filter(x => tot.bySport[x][si] > tot.bySport[t][si]).length) + " in the league" : ""}</span>${replayTag()}</div>
    <div class="tw"><table><thead><tr><th class="n">#</th><th>Player</th><th class="n">Lineup pts</th><th class="n">Weeks in lineup</th><th class="n">All pts</th><th class="n">% of team</th><th class="n">${sp} rank</th></tr></thead><tbody>` +
    rows.map((x, i) => `<tr><td class="n">${i + 1}</td><td>${pcell(x.p)}</td><td class="n big">${f1(x.lu)}</td><td class="n">${x.wks}</td><td class="n">${f1(x.all)}</td><td class="n">${teamTotal ? (100 * x.lu / teamTotal).toFixed(1) + "%" : "–"}</td><td class="n pos">${lg.indexOf(x.p.id) >= 0 ? ord(lg.indexOf(x.p.id) + 1) : "–"}</td></tr>`).join("") + `</tbody></table></div></div>`;
}

/* ---------- players: research on real stats ---------- */
let rsPer = null, rsSport = "ALL", rsPos = "", rsQ = "", rsOwn = "all", rsSort = "val";
function renderPlayersPage(){
  $("h-phase").textContent = "Research";
  $("view").innerHTML = `<div class="lghead"><h1>Players</h1></div><div id="pp"></div>`;
  renderPlayers($("pp"));
}
async function renderPlayers(box){
  box.innerHTML = `<div class="panel"><p class="hint">Loading player stats…</p></div>`;
  let R; try { R = await research(); } catch(e){ box.innerHTML = `<div class="panel"><p class="err">${esc(e.message)}</p></div>`; return; }
  if (!box.isConnected) return;
  const X = ctx(), inL = X === L;
  if (!rsPer || !periodsFor(R, X.settings).includes(rsPer)) rsPer = curPeriod(R, X.settings);
  const sportSel = SPORTS.includes(rsSport) ? rsSport : null;
  const posOpts = sportSel ? [...new Set(X.all.filter(p => p.sport === sportSel).map(posGroup))].sort() : [];
  box.innerHTML = `<div class="panel">
    <div class="filters"><div class="seg">${periodsFor(R, X.settings).map(k => `<button data-per="${k}" aria-pressed="${k === rsPer}">${esc(perLabel(k))}</button>`).join("")}</div></div>
    <div class="filters"><div class="chips">${["ALL", ...SPORTS].map(x => `<button data-rsp="${x}" aria-pressed="${rsSport === x}">${SPORTS.includes(x) ? img(leagueLogo(x), "", "") + x : "All"}</button>`).join("")}</div>
      ${sportSel ? `<select id="rs-pos" data-live><option value="">All positions</option>${posOpts.map(p => `<option${p === rsPos ? " selected" : ""}>${p}</option>`).join("")}</select>` : ""}
      <input type="search" id="rs-q" data-live placeholder="Search players" value="${esc(rsQ)}" style="width:170px">
      ${inL ? `<select id="rs-own" data-live>${[["all", "All players"], ["fa", "Available"], ["own", "On a roster"], ["mine", "My team"]].filter(x => x[0] !== "mine" || hasMe()).map(([v, l]) => `<option value="${v}"${rsOwn === v ? " selected" : ""}>${l}</option>`).join("")}</select>` : ""}</div>
    ${progressHtml(R, rsPer)}
    <div class="plist" style="max-height:none"><table id="rs-t"></table></div></div>`;
  box.querySelectorAll("[data-per]").forEach(b => b.onclick = () => { rsPer = b.dataset.per; renderPlayers(box); });
  box.querySelectorAll("[data-rsp]").forEach(b => b.onclick = () => { rsSport = b.dataset.rsp; rsPos = ""; renderPlayers(box); });
  if ($("rs-pos")) $("rs-pos").onchange = () => { rsPos = $("rs-pos").value; fill(); };
  if ($("rs-own")) $("rs-own").onchange = () => { rsOwn = $("rs-own").value; fill(); };
  $("rs-q").oninput = () => { rsQ = $("rs-q").value; clearTimeout(renderPlayers.h); renderPlayers.h = setTimeout(fill, 120); };
  fill();
  function fill(){
    const q = norm(rsQ.trim()), mult = sp => E.multFor(sp, X.settings);
    let rows = X.all.filter(p => (!sportSel || p.sport === sportSel) && (!rsPos || posGroup(p) === rsPos) && (!q || norm(p.name).includes(q) || norm(p.team) === q))
      .map(p => { const r = (R.p[p.id] || {})[rsPer]; return { p, pts: r ? r[0] * mult(p.sport) : 0, gp: r ? r[1] : 0, st: r ? r[2] : null }; })
      .filter(x => x.gp > 0);
    // value: points over the last starter at his spot, league-wide (what a draft board ranks on)
    for (const sp of SPORTS){
      const T = X.settings.teams || 10, ps = X.all.filter(p => p.sport === sp).map(p => ({ p, pts: ((((R.p[p.id] || {})[rsPer]) || [0])[0]) * mult(sp) })).sort((a, b) => b.pts - a.pts);
      const slots = E.slotTable(sp, X.settings).map(([ , c, elig]) => ({ elig, cap: c * T })).sort((a, b) => a.elig.length - b.elig.length), repl = {};
      for (const x of ps){ const z = slots.find(q => q.cap > 0 && x.p.pos.some(k => q.elig.includes(k))); if (z){ z.cap--; continue; } for (const k of x.p.pos) if (repl[k] === undefined) repl[k] = x.pts; }
      for (const r of rows) if (r.p.sport === sp) r.val = r.pts - Math.min(...r.p.pos.map(k => repl[k] === undefined ? 0 : repl[k]));
    }
    if (inL && rsOwn !== "all") rows = rows.filter(x => { const o = L.owner.get(x.p.id); return rsOwn === "fa" ? o === undefined : rsOwn === "own" ? o !== undefined : o === L.me; });
    const key = rsSort === "ppg" ? (x => x.pts / x.gp) : rsSort === "gp" ? (x => x.gp) : rsSort === "val" ? (x => x.val) : (x => x.pts);
    rows.sort((a, b) => key(b) - key(a));
    const shown = rows.slice(0, 300), th = (k, l) => `<th class="n sort${rsSort === k ? " on" : ""}" data-sort="${k}">${l}${rsSort === k ? " ▾" : ""}</th>`;
    $("rs-t").innerHTML = `<thead><tr><th class="n">#</th><th>Player</th><th>Pos</th>${inL ? "<th>Team</th>" : ""}${th("val", "Value")}${th("pts", "Pts")}${th("ppg", "Pts/G")}${th("gp", "GP")}<th class="hide-s">Stats</th>${inL && L.done && !L.mock && hasMe() && (L.tx.mode === "waivers" || L.tx.mode === "both") ? "<th></th>" : ""}</tr></thead><tbody>` +
      (shown.map((x, i) => { const o = inL ? L.owner.get(x.p.id) : undefined;
        return `<tr class="${inL && o === L.me && hasMe() ? "me" : ""}"><td class="n pos">${i + 1}</td><td>${pcell(x.p)}</td><td>${lgTag(x.p.sport, posGroup(x.p))}</td>
        ${inL ? `<td><span class="own${o === undefined ? " fa" : ""}">${o === undefined ? "Available" : esc(teamName(o))}</span></td>` : ""}
        <td class="n big">${f1(x.val)}</td><td class="n">${f1(x.pts)}</td><td class="n">${f1(x.pts / x.gp)}</td><td class="n pos">${x.gp}</td><td class="pos hide-s" style="white-space:normal">${esc(statSummary(x.p, x.st, x.gp))}</td>${canClaim(x.p) ? `<td><button class="mini draft" data-claim="${esc(x.p.id)}">Claim</button></td>` : inL && L.done && !L.mock && hasMe() && (L.tx.mode === "waivers" || L.tx.mode === "both") ? "<td></td>" : ""}</tr>`; }).join("")
       || `<tr><td colspan="8">No player with games in this period matches.</td></tr>`) + `</tbody>` + (rows.length > 300 ? `<caption style="caption-side:bottom;padding:8px" class="hint">300 of ${rows.length}</caption>` : "");
    $("rs-t").querySelectorAll("[data-sort]").forEach(h => h.onclick = () => { rsSort = h.dataset.sort; fill(); });
  }
}

/* ---------- player card: Overview · Game log · News ---------- */
const ESPN_PATH = { NFL: "football/nfl", NBA: "basketball/nba", NHL: "hockey/nhl", MLB: "baseball/mlb" };
let card = { id: null, tab: "overview", per: null, claim: false };
function closeCard(){ $("modal").classList.add("hidden"); $("modal-card").innerHTML = ""; $("modal-card").classList.remove("wide"); card.id = null; trade = null; }
// Season stat columns, ESPN/Sleeper style. f(st, gp) -> shown value.
const avg = (k, d = 1) => (st, gp) => gp ? ((st[k] || 0) / gp).toFixed(d) : "–";
const tot = k => st => f0(st[k] || 0);
const COLS = {
  NBA: [["PTS", avg("pts")], ["REB", avg("reb")], ["AST", avg("ast")], ["STL", avg("stl")], ["BLK", avg("blk")], ["3PM", avg("tpm")], ["TO", avg("to")]],
  NHL_S: [["G", tot("g")], ["A", tot("a")], ["PTS", st => f0((st.g || 0) + (st.a || 0))], ["SOG", tot("sog")]],
  NHL_G: [["W", tot("w")], ["SV", tot("sv")], ["GA", tot("ga")], ["SV%", st => st.sv + st.ga ? (st.sv / (st.sv + st.ga)).toFixed(3).replace(/^0/, "") : "–"], ["SO", tot("so")]],
  MLB_H: [["AB", tot("ab")], ["H", tot("h")], ["HR", tot("hr")], ["R", tot("r")], ["RBI", tot("rbi")], ["SB", tot("sb")], ["BB", tot("bb")], ["AVG", st => st.ab ? (st.h / st.ab).toFixed(3).replace(/^0/, "") : "–"]],
  MLB_P: [["IP", st => st.outs ? `${Math.floor(st.outs / 3)}.${st.outs % 3}` : "–"], ["K", tot("k")], ["W", tot("w")], ["SV", tot("sv")], ["HLD", tot("hld")], ["ERA", st => st.outs ? (st.er * 27 / st.outs).toFixed(2) : "–"]],
  NFL_QB: [["PASS YD", tot("pyd")], ["TD", tot("ptd")], ["INT", tot("int")], ["RUSH YD", tot("ryd")], ["RUSH TD", tot("rtd")]],
  NFL_X: [["RUSH YD", tot("ryd")], ["RUSH TD", tot("rtd")], ["REC", tot("rec")], ["REC YD", tot("recyd")], ["REC TD", tot("rectd")]],
  NFL_K: [["FGM", tot("fgm")], ["FGA", tot("fga")], ["XPM", tot("xpm")]],
};
function colsFor(p){
  if (p.sport === "NBA") return COLS.NBA;
  if (p.sport === "NHL") return p.pos.includes("G") ? COLS.NHL_G : COLS.NHL_S;
  if (p.sport === "MLB") return p.twoWay ? COLS.MLB_H.concat(COLS.MLB_P.slice(0, 2), [COLS.MLB_P[5]]) : p.pos.includes("P") ? COLS.MLB_P : COLS.MLB_H;
  return p.pos.includes("K") ? COLS.NFL_K : p.pos.includes("QB") ? COLS.NFL_QB : COLS.NFL_X;
}
// Game-log columns straight from ESPN's game-log stat names
const GL = {
  NBA: [["MIN", "minutes"], ["PTS", "points"], ["REB", "totalRebounds"], ["AST", "assists"], ["STL", "steals"], ["BLK", "blocks"], ["3PT", "threePointFieldGoalsMade-threePointFieldGoalsAttempted"], ["TO", "turnovers"]],
  NHL_S: [["G", "goals"], ["A", "assists"], ["SOG", "shotsTotal"], ["+/-", "plusMinus"], ["TOI", "timeOnIcePerGame"]],
  NHL_G: [["SV", "saves"], ["GA", "goalsAgainst"], ["SV%", "savePct"], ["DEC", "decision"]],
  MLB_H: [["AB", "atBats"], ["H", "hits"], ["HR", "homeRuns"], ["R", "runs"], ["RBI", "RBIs"], ["SB", "stolenBases"], ["BB", "walks"]],
  MLB_P: [["IP", "innings"], ["H", "hits"], ["ER", "earnedRuns"], ["BB", "walks"], ["K", "strikeouts"], ["DEC", "wins-losses"]],
  NFL_QB: [["C/ATT", "completions/passingAttempts"], ["YDS", "passingYards"], ["TD", "passingTouchdowns"], ["INT", "interceptions"], ["RUSH", "rushingYards"]],
  NFL_X: [["CAR", "rushingAttempts"], ["RUSH", "rushingYards"], ["REC", "receptions"], ["REC YD", "receivingYards"], ["TD", "rushingTouchdowns+receivingTouchdowns"]],
  NFL_K: [["FG", "fieldGoalsMade-fieldGoalAttempts"], ["LNG", "longFieldGoalMade"], ["XP", "extraPointsMade-extraPointAttempts"]],
};
function glCols(p, group){
  if (p.sport === "NBA") return GL.NBA;
  if (p.sport === "NHL") return group === "G" ? GL.NHL_G : GL.NHL_S;
  if (p.sport === "MLB") return group === "P" ? GL.MLB_P : GL.MLB_H;
  return group === "K" ? GL.NFL_K : p.pos.includes("QB") ? GL.NFL_QB : GL.NFL_X;
}
const glGroups = p => p.sport === "MLB" ? (p.pos.includes("P") ? (p.twoWay ? [["H", null], ["P", "pitching"]] : [["P", "pitching"]]) : [["H", null]])
  : p.sport === "NHL" ? [[p.pos.includes("G") ? "G" : "S", null]] : p.sport === "NFL" ? [[p.pos.includes("K") ? "K" : "O", null]] : [["X", null]];
// ESPN season labels covering a research period ("S2026" = season starting 2026, "C2026" = calendar 2026)
function labelsFor(sp, per){
  const y = +per.slice(1), hoops = sp === "NBA" || sp === "NHL";
  if (per[0] === "S") return [hoops ? y + 1 : y];
  return sp === "NFL" ? [y - 1, y] : hoops ? [y, y + 1] : [y];
}
const logCache = new Map();
async function gameLog(p, per){
  const key = p.id + "|" + per; if (logCache.has(key)) return logCache.get(key);
  const y = +per.slice(1), hoops = p.sport === "NBA" || p.sport === "NHL", out = new Map();
  for (const label of labelsFor(p.sport, per)) for (const [group, cat] of glGroups(p)){
    let d = null;
    try { d = await fetch(`https://site.web.api.espn.com/apis/common/v3/sports/${ESPN_PATH[p.sport]}/athletes/${p.espn}/gamelog?season=${label}${cat ? "&category=" + cat : ""}`).then(r => r.ok ? r.json() : null); } catch(e){}
    if (!d || !d.names) continue;
    for (const stT of d.seasonTypes || []){
      if (/pre.?season|all.?star/i.test(stT.displayName || "")) continue;
      const post = /post|playoff/i.test(stT.displayName || "");
      for (const c of stT.categories || []) for (const e of c.events || []){
        const meta = (d.events || {})[e.eventId] || {}; if (!meta.gameDate) continue;
        const date = W.etDate(Date.parse(meta.gameDate));
        if (per[0] === "S" ? (hoops ? label - 1 : label) !== y : +date.slice(0, 4) !== y) continue;
        const v = {}; d.names.forEach((nm, i) => v[nm] = e.stats[i]);
        const g = out.get(e.eventId) || { id: e.eventId, date, opp: ((meta.atVs || "") + " " + ((meta.opponent || {}).abbreviation || "")).trim(), res: meta.gameResult ? `${meta.gameResult} ${meta.score || ""}` : "", post, pts: 0, lines: {} };
        if (g.lines[group]) continue;
        g.lines[group] = v; g.pts += E.gamePoints(p.sport, group, v);
        out.set(e.eventId, g);
      }
    }
  }
  const games = [...out.values()].sort((a, b) => b.date.localeCompare(a.date));
  logCache.set(key, games); return games;
}
const leagueYearPer = S => { const st = new Date((E.CALENDARS[S.calendar].start || "2026-12-29") + "T12:00:00Z"); const y = st.getUTCMonth() === 11 ? st.getUTCFullYear() + 1 : st.getUTCFullYear(); return (S.calendar === "A" ? "C" : "S") + y; };
const canClaim = p => !!(L && L.pool && route.name === "league" && L.done && !L.mock && hasMe() && (L.tx.mode === "waivers" || L.tx.mode === "both") && !L.taken.has(p.id) && !p.coach && (E.hasK(L.settings) || !E.isK(p)));
async function openCard(id, tab){
  const X = ctx(), p = X.byId.get(id); if (!p) return;
  $("modal-card").classList.remove("wide");
  if (card.id !== id){ card = { id, tab: tab || "overview", per: null, claim: tab === "claim" }; if (tab === "claim") card.tab = "overview"; }
  else if (tab) card.tab = tab === "claim" ? "overview" : tab;
  const inL = X === L, sp = p.sport;
  const club = p.coach ? p.club : (X.club[sp] || {})[p.team] || p.team || "";
  const owner = inL ? L.owner.get(id) : undefined;
  const status = inL ? (owner === undefined ? (L.taken.has(id) ? "Taken" : L.done ? "Free agent" : "Available") : "On " + esc(teamName(owner))) : "";
  const tabsH = p.coach ? "" : `<div class="pc-tabs">${[["overview", "Overview"], ["weeks", "By week"], ["log", "Game log"], ["news", "News"]].map(([k, l]) => `<button data-ctab="${k}" aria-selected="${card.tab === k}">${l}</button>`).join("")}</div>`;
  $("modal-card").innerHTML = `<div class="pc-top ${sp}"><button class="pc-x" aria-label="Close" data-close>×</button>${hs(p, "lgx")}
    <div style="min-width:0"><h2>${esc(p.name)}</h2><div class="meta">${lgTag(sp)}${p.team && !p.prospect ? img(teamLogo(sp, p.team), "", p.team) : ""}<span>${esc(club)}</span><span>· ${esc(posLabel(p))}</span>${p.prospect ? `<span class="tag pro">prospect</span>` : ""}${injBadge(p)}</div>
    ${status ? `<div class="meta" style="margin-top:4px"><span class="own${owner === undefined && !L.taken.has(id) ? " fa" : ""}">${status}</span></div>` : ""}</div></div>${tabsH}<div class="pc-body" id="pc-body"></div>`;
  $("modal").classList.remove("hidden");
  $("modal-card").querySelectorAll("[data-ctab]").forEach(b => b.onclick = () => openCard(id, b.dataset.ctab));
  if (p.coach) return cardCoach(p);
  if (card.tab === "log") return cardLog(p, X);
  if (card.tab === "weeks") return cardWeeks(p, X);
  if (card.tab === "news") return cardNews(p);
  return cardOverview(p, X);
}
function cardCoach(p){
  const sp = p.sport, rp = E.rankP(sp)[p.teamIdx], pct = x => Math.round(100 * x) + "%";
  $("pc-body").innerHTML = `<div class="ranks"><div class="rk"><b>${p.record.w}-${p.record.l}${p.record.otl ? "-" + p.record.otl : ""}</b><span>Record</span></div><div class="rk"><b>${pct(rp[E.PLAYOFF_N[sp]])}</b><span>Playoffs</span></div>
    <div class="rk"><b>${pct(rp[2])}</b><span>Final</span></div><div class="rk"><b>${pct(rp[1])}</b><span>Title</span></div><div class="rk"><b>${f1(E.coachEV(p))}</b><span>Exp. bonus</span></div></div>
    ${(B => `<p class="hint">Coach bonus: +${B.playoffs} playoffs, +${B.final} final, +${B.title} title; ${B.miss} for missing the playoffs, ${B.bottom3} for a bottom-3 finish.</p>`)(E.bonusFor(ctx().settings).coach)}
    ${L && L.pool && route.name === "league" && !L.done ? `<div class="pc-acts">${actButtons(p).replace(/class="mini/g, 'class="act')}</div>` : ""}`;
}
// draft-time buttons on a player card, spelled out
function cardActs(p){
  const t = pickingFor(), out = [];
  if (canPickNow() && legal(t, p)) out.push(`<button class="act primary" data-pick="${esc(p.id)}">Draft</button>`);
  if (L.mine && !L.taken.has(p.id)){
    out.push(myQueue().includes(p.id) ? `<button class="act" data-unq="${esc(p.id)}">In your queue ✓</button>` : `<button class="act" data-q="${esc(p.id)}">Add to queue</button>`);
    out.push((L.mine.watch || []).includes(p.id) ? `<button class="act" data-unw="${esc(p.id)}">On your watchlist ✓</button>` : `<button class="act" data-w="${esc(p.id)}">Add to watchlist</button>`);
  }
  return out.join("");
}
/* Points per week: real games, league points. In a league: its weeks, and whether he made the lineup. */
async function cardWeeks(p, X){
  $("pc-body").innerHTML = `<p class="hint">Loading…</p>`;
  try { await weeklyData(); } catch(e){ $("pc-body").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  if (card.id !== p.id) return;
  const m = E.multFor(p.sport, X.settings), inL = X === L && L.done && scoreRows().length;
  let rows = [];
  if (inL){
    const tot = scoreTotals(), last = nowWeek(tot), owner = L.owner.get(p.id);
    for (let w = 1; w <= last; w++){ const key = isReplay() ? replayKey(w) : wkKeyOf(+weekStart(w)), pts = wkNative(p.id, key) * m;
      const d = isReplay() ? (L.replay.det[w] || []) : null, hit = d ? d.some(r => r.slot === owner && (r.lineup || []).some(f => f.id === p.id)) : false;
      rows.push({ lbl: `Week ${w}`, sub: "", pts, hit }); }
  } else {
    const a = (window.QuadWeekly.w || {})[p.id]; if (a) for (let i = 1; i < a.length; i++) rows.push({ lbl: `Week ${i}`, sub: "", pts: a[i] * m });
  }

  const mx = Math.max(1, ...rows.map(r => r.pts));
  $("pc-body").innerHTML = rows.length ? `<div class="wkbars">${rows.map(r => `<div class="wkb${r.hit ? " hit" : ""}"><span class="l">${esc(r.lbl)}${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</span><span class="bar"><i style="width:${Math.max(0, 100 * r.pts / mx)}%"></i></span><b>${r.pts ? f1(r.pts) : "·"}</b>${inL ? `<span class="hit">${r.hit ? "Lineup" : ""}</span>` : ""}</div>`).join("")}</div>` : `<p class="hint">No games.</p>`;
}
async function cardOverview(p, X){
  const inL = X === L, id = p.id, sp = p.sport, v = X.val, i = p.inj;
  const inSeason = inL && L.done && (L.st.scores.length > 0 || Date.now() >= +new Date(E.CALENDARS[L.settings.calendar].start + "T12:00:00Z"));
  const a = appAdp(p);
  let h = i ? `<div class="injbox${injQ(i) ? " q" : ""}"><b>${esc(i.status)}</b>${i.ret ? ` · expected back <b>${esc(dateOnly(i.ret))}</b>` : ""}${i.note ? `<div style="margin-top:4px">${esc(i.note)}</div>` : ""}</div>` : "";
  h += inSeason ? `<div class="ranks" id="pc-season"><div class="rk"><b>…</b><span>Pts this year</span></div></div><div id="pc-hits"></div>`
    : `<div class="ranks"><div class="rk"><b>${X.ovr.get(id) || "–"}</b><span>Rank</span></div><div class="rk"><b>${a ? f1(a.adp) : "–"}</b><span>ADP${a ? ` · ${a.n}` : ""}</span></div>
      <div class="rk"><b>${p.adp ? f1(p.adp) : "–"}</b><span>ESPN ADP</span></div><div class="rk"><b>${X.srank.get(id) || "–"}</b><span>${sp}</span></div><div class="rk"><b>${X.prank.get(id) || "–"}</b><span>${sp} ${esc(posGroup(p))}</span></div></div>
      <p class="pc-line">Projected <b>${f0(v.proj(p))}</b> league points over about <b>${Math.round(v.games(p))}</b> games this league year.${a ? "" : " ADP shows once he's been drafted on this site."}</p>`;
  if (inL && L.done && isReplay() && !p.coach){ const c = contrib().get(id), own = L.owner.get(id);
    h += `<p class="pc-line">${own !== undefined ? `In <b>${esc(teamName(own))}</b>'s lineup <b>${c ? c.wks : 0}</b> weeks for <b>${f1(c ? c.lu : 0)}</b> points` : "Not on a team"} ${replayTag()}</p>`; }
  h += `<div id="pc-stats"><p class="hint">Loading stats…</p></div>`;
  const acts = inL && !L.done ? cardActs(p) : "";
  const claim = canClaim(p), drop = canDrop(p), leaving = drop && pendingDrop(p.id), tr = canTrade(p), inOffer = inL && L.done && hasMe() && openOffer(id);
  const dropBtn = !drop ? "" : leaving ? `<span class="pc-line" style="margin:0">Leaving your roster ${esc(day(leaving.until))}</span>${leaving.solo ? `<button class="act" data-undrop="${esc(id)}">Cancel drop</button>` : ""}` : `<button class="act danger" data-drop="${esc(id)}">Drop</button>`;
  if (inOffer) h += `<p class="pc-line">In your ${inOffer.from === L.me ? "offer to" : "offer from"} <b>${esc(teamName(inOffer.from === L.me ? inOffer.to : inOffer.from))}</b>.</p>`;
  h += acts || claim || drop || tr ? `<div class="pc-acts">${acts}${claim && !card.claim ? `<button class="act primary" id="pc-claim">Claim</button>` : ""}${tr ? `<button class="act primary" data-trade="${esc(id)}">Trade</button>` : ""}${dropBtn}</div>` : "";
  if (inL && L.done && !hasMe() && L.cc && !L.mock && (L.tx.mode === "waivers" || L.tx.mode === "both") && !p.coach)
    h += `<p class="hint" style="margin-top:10px">You're signed in as commissioner only. To claim or drop for your own team: Settings → Team codes → "Use as my team".</p>`;
  if (claim && card.claim) h += claimForm(p);
  $("pc-body").innerHTML = h;
  if ($("pc-claim")) $("pc-claim").onclick = () => { card.claim = true; cardOverview(p, X); };
  if (card.claim && claim) wireClaim(p);
  if (!ADP) loadAdp().then(() => { if (card.id === id && card.tab === "overview" && !inSeason) cardOverview(p, X); });
  try {
    const R = await research(); if (card.id !== id || !$("pc-stats")) return;
    const mine = R.p[id] || {}, mult = E.multFor(sp, X.settings), cols = colsFor(p);
    const cur = inSeason ? leagueYearPer(X.settings) : curPeriod(R, X.settings);
    $("pc-stats").innerHTML = `<h3 style="margin:6px 0 6px">Stats</h3><div class="tw"><table class="pc-stats"><thead><tr><th>Period</th><th class="n">GP</th>${cols.map(c => `<th class="n">${c[0]}</th>`).join("")}<th class="n">FPTS</th><th class="n">AVG</th></tr></thead><tbody>` +
      periodsFor(R, X.settings).concat(inSeason && !periodsFor(R, X.settings).includes(cur) ? [cur] : []).map(k => { const x = mine[k]; return `<tr class="${k === cur ? "cur" : ""}"><td>${esc(perLabel(k))}</td>${x ? `<td class="n">${x[1]}</td>${cols.map(c => `<td class="n">${c[1](x[2] || {}, x[1])}</td>`).join("")}<td class="n"><b>${f1(x[0] * mult)}</b></td><td class="n">${f1(x[0] * mult / x[1])}</td>` : `<td colspan="${cols.length + 3}" class="pos">no games</td>`}</tr>`; }).join("") +
      `</tbody></table></div>`;
    if (inSeason){
      // this league year: points so far and where that ranks, overall / sport / position
      const rows = X.all.map(q => ({ q, pts: (((R.p[q.id] || {})[cur]) || [0])[0] * E.multFor(q.sport, X.settings) })).sort((a, b) => b.pts - a.pts);
      const me = rows.findIndex(r => r.q.id === id), s1 = rows.filter(r => r.q.sport === sp), g = posGroup(p), s2 = s1.filter(r => posGroup(r.q) === g);
      const has = me >= 0 && rows[me].pts > 0;
      $("pc-season").innerHTML = `<div class="rk"><b>${has ? f1(rows[me].pts) : "0"}</b><span>Pts this year</span></div><div class="rk"><b>${has ? me + 1 : "–"}</b><span>Overall</span></div>
        <div class="rk"><b>${has ? s1.findIndex(r => r.q.id === id) + 1 : "–"}</b><span>${sp}</span></div><div class="rk"><b>${has ? s2.findIndex(r => r.q.id === id) + 1 : "–"}</b><span>${sp} ${esc(g)}</span></div>`;
      const hits = await call("player_hits", { p_league: L.id, p_player: id }).catch(() => []);
      if (card.id !== id || !$("pc-hits")) return;
      const own = L.owner.get(id), mineH = hits.find(x => x.slot === own) || hits[0];
      $("pc-hits").innerHTML = `<p class="pc-line">${mineH ? `In <b>${esc(teamName(mineH.slot))}</b>'s lineup <b>${mineH.weeks}</b> week${mineH.weeks === 1 ? "" : "s"} this year for <b>${f1(+mineH.pts)}</b> points.` : own !== undefined ? `Hasn't made ${esc(teamName(own))}'s lineup yet this year.` : "Not on a roster."}</p>`;
    }
  } catch(e){ if ($("pc-stats")) $("pc-stats").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
async function cardLog(p, X){
  const id = p.id; let R = null; try { R = await research(); } catch(e){}
  const pers = R ? periodsFor(R, X.settings) : [kindOf(X.settings) + "2025", kindOf(X.settings) + "2026"];
  const begun = L && L.done && route.name === "league" && Date.now() >= +new Date(E.CALENDARS[L.settings.calendar].start + "T12:00:00Z");
  if (begun && !pers.includes(leagueYearPer(L.settings))) pers.push(leagueYearPer(L.settings));
  if (!card.per || !pers.includes(card.per)) card.per = begun ? leagueYearPer(L.settings) : R ? curPeriod(R, X.settings) : pers[pers.length - 1];
  const lbl = perLabel;
  $("pc-body").innerHTML = `<div class="seg" style="margin-bottom:10px;flex-wrap:wrap">${pers.map(k => `<button data-gper="${k}" aria-pressed="${k === card.per}">${esc(lbl(k))}</button>`).join("")}</div><div id="gl-t"><p class="hint">Loading games from ESPN…</p></div>`;
  $("pc-body").querySelectorAll("[data-gper]").forEach(b => b.onclick = () => { card.per = b.dataset.gper; cardLog(p, X); });
  if (!p.espn){ $("gl-t").innerHTML = `<p class="hint">No ESPN id for this player, so no game log.</p>`; return; }
  const per = card.per, games = await gameLog(p, per);
  if (card.id !== id || card.per !== per || !$("gl-t")) return;
  if (!games.length){ $("gl-t").innerHTML = `<p class="hint">No games in this period.</p>`; return; }
  const mult = E.multFor(p.sport, X.settings), groups = glGroups(p).map(g => g[0]).filter(g => games.some(x => x.lines[g]));
  const cols = groups.flatMap(g => glCols(p, g).map(c => [g, ...c]));
  const val = (v, name) => { if (!v) return "–"; if (name.includes("+")) return name.split("+").reduce((a, k) => a + (parseFloat(v[k]) || 0), 0); if (name.includes("/")) return name.split("/").map(k => v[k] === undefined ? "–" : esc(v[k])).join("/"); const x = v[name]; return x === undefined || x === "" ? "–" : esc(x); };
  const total = games.reduce((a, g) => a + g.pts * mult, 0);
  $("gl-t").innerHTML = `<p class="pc-line"><b>${games.length}</b> games · <b>${f1(total)}</b> pts · <b>${f1(total / games.length)}</b> per game</p>
    <div class="tw gl"><table><thead><tr><th>Date</th><th>Opp</th><th>Result</th>${cols.map(c => `<th class="n">${c[1]}</th>`).join("")}<th class="n">FPTS</th></tr></thead><tbody>` +
    games.map(g => `<tr${g.post ? ' class="post"' : ""}><td>${esc(new Date(g.date + "T12:00:00").toLocaleDateString(undefined, { month: "numeric", day: "numeric" }))}${g.post ? ` <span class="pos">P</span>` : ""}</td><td>${esc(g.opp)}</td><td class="pos">${esc(g.res)}</td>${cols.map(c => `<td class="n">${val(g.lines[c[0]], c[2])}</td>`).join("")}<td class="n"><b>${f1(g.pts * mult)}</b></td></tr>`).join("") +
    `</tbody></table></div>`;
}
async function cardNews(p){
  const id = p.id;
  $("pc-body").innerHTML = (p.inj ? `<div class="injbox${injQ(p.inj) ? " q" : ""}"><b>${esc(p.inj.status)}</b>${p.inj.ret ? ` · expected back <b>${esc(dateOnly(p.inj.ret))}</b>` : ""}${p.inj.note ? `<div style="margin-top:4px">${esc(p.inj.note)}</div>` : ""}</div>` : `<p class="pc-line">No injury listed.</p>`) + `<div id="nw"><p class="hint">Loading news…</p></div>`;
  if (!p.espn){ $("nw").innerHTML = `<p class="hint">No ESPN id for this player.</p>`; return; }
  let d = null; try { d = await fetch(`https://site.web.api.espn.com/apis/common/v3/sports/${ESPN_PATH[p.sport]}/athletes/${p.espn}/overview`).then(r => r.ok ? r.json() : null); } catch(e){}
  if (card.id !== id || !$("nw")) return;
  if (!d){ $("nw").innerHTML = `<p class="hint">Couldn't reach ESPN for news.</p>`; return; }
  const rw = d.rotowire, news = (d.news || []).slice(0, 8);
  const ng = ((((d.nextGame || {}).league || {}).events) || [])[0];
  $("nw").innerHTML = (rw && rw.headline ? `<div class="note"><span class="hint">Latest note${rw.published ? " · " + esc(day(rw.published)) : ""}</span><b>${esc(rw.headline)}</b>${rw.story ? `<p>${esc(rw.story)}</p>` : ""}</div>` : "") +
    (ng ? `<p class="pc-line">Next game: <b>${esc(ng.shortName || ng.name || "")}</b> · ${esc(when(ng.date))}</p>` : "") +
    (news.length ? `<h3 style="margin:12px 0 6px">Headlines</h3>` + news.map(n => `<a class="newsrow" href="${esc(((n.links || {}).web || {}).href || "#")}" target="_blank" rel="noopener"><b>${esc(n.headline)}</b><span class="pos">${esc(day(n.published || n.lastModified))}</span></a>`).join("") : `<p class="hint">No recent headlines.</p>`);
}
// My roster after every move already decided, and whether there's room to add without dropping.
const rosterMax = t => L.st.picks.filter(x => x.slot === t && ["player", "keeper"].includes(x.kind || "player")).length;
const pendingClaimsAddOnly = () => ((L.mine && L.mine.claims) || []).filter(c => !c.drop).length;
function rosterSpace(t){
  const now = L.rosters[t].filter(x => !x.includes(":coach:") && !L.pendingOut.some(h => h.id === x && h.slot === t)).length + L.pendingIn.filter(h => h.slot === t).length;
  return rosterMax(t) - now - (t === L.me ? pendingClaimsAddOnly() : 0);
}
const canDrop = p => !!(L && L.pool && route.name === "league" && L.done && !L.mock && hasMe() && (L.tx.mode === "waivers" || L.tx.mode === "both") && !p.coach && L.owner.get(p.id) === L.me);
// A drop already scheduled for this player on my team; solo = a plain drop (not half of a claim or trade)
function pendingDrop(id){
  const h = L.pendingOut.find(x => x.id === id && x.slot === L.me); if (!h) return null;
  const paired = L.st.holdings.some(x => x.since === h.until && (x.slot === L.me || x.id === id));
  return { until: h.until, solo: !paired };
}
async function dropPlayer(id){
  const p = L.byId.get(id); if (!p) return;
  const st = E.rosterState(roster(L.me).filter(x => x.id !== id), L.settings), opens = E.startsFor(p, E.rosterState(roster(L.me).filter(x => x.id !== id), L.settings));
  const when = day(W.nextBoundary(p.sport, Date.now() + L.skew));
  if (!confirm(`Drop ${p.name}? He stays on your team through the end of this ${p.sport} week and leaves ${when}.${opens ? " That opens a starting slot you'll want to fill with a waiver claim." : ""}`)) return;
  try { await rpc("drop_player", { p_code: L.code, p_id: id }); toast(`${p.name} will be dropped ${when}.`); } catch(e){ return toast(e.message); }
  closeCard(); await refresh(true);
}
async function undropPlayer(id){
  try { await rpc("cancel_drop", { p_code: L.code, p_id: id }); toast("Drop cancelled."); } catch(e){ return toast(e.message); }
  closeCard(); await refresh(true);
}
function claimForm(p){
  const me = L.me, tx = L.tx, space = rosterSpace(me) > 0, mine = L.rosters[me].filter(x => !L.pendingOut.some(h => h.id === x && h.slot === me)).map(x => L.byId.get(x)).filter(x => x && !x.coach)
    .sort((a, b) => (a.sport === p.sport ? -1 : 0) - (b.sport === p.sport ? -1 : 0) || SPORTS.indexOf(a.sport) - SPORTS.indexOf(b.sport) || L.val.proj(a) - L.val.proj(b));
  return `<div class="claimbox"><h3>Claim ${esc(p.name)}</h3><div class="row" style="align-items:flex-end">
    <label class="fld">Drop <select id="cl-drop" data-live>${space ? `<option value="">Nobody (open roster spot)</option>` : ""}${mine.map(x => `<option value="${esc(x.id)}">${x.sport} · ${esc(x.name)} · ${f0(L.val.proj(x))} proj</option>`).join("")}</select></label>
    ${tx.waiver === "faab" ? `<label class="fld">Bid $ (you have ${(L.st.teams[me] || {}).faab}) <input type="number" id="cl-bid" data-live min="0" step="1" value="0" style="width:100px"></label>` : ""}
    <button class="act primary" id="cl-go">Submit claim</button></div><p class="hint" id="cl-when" style="margin-top:6px"></p></div>`;
}
function wireClaim(p){
  const upd = () => { const d = $("cl-drop").value, now = Date.now() + L.skew, decide = W.nextBoundary(p.sport, now), at = W.execTime(d ? [p.sport, sportOf(d)] : [p.sport], now);
    const plays = W.nextBoundary(p.sport, at - 1) === at ? at : W.nextBoundary(p.sport, at);
    const probs = tradeProblems(L.me, d ? [d] : [], [p.id]).map(x => x.replace(/^You would have/, "This claim would leave you with"));
    $("cl-when").innerHTML = probs.length ? `<span class="err">${probs.map(esc).join(" ")}</span>` : esc(`If it wins: decided ${day(decide)}; ${d ? `${(L.byId.get(d) || {}).name} plays through ${day(at - 864e5)}; ` : "he fills your open roster spot; "}${p.name} counts from the ${p.sport} week starting ${day(plays)}.`);
    $("cl-go").disabled = probs.length > 0; };
  $("cl-drop").onchange = upd; upd();
  $("cl-go").onclick = async () => {
    try { L.mine = await rpc("submit_claim", { p_code: L.code, p_add: p.id, p_drop: $("cl-drop").value || null, p_bid: $("cl-bid") ? Math.floor(+$("cl-bid").value || 0) : 0 });
      toast(`Claim for ${p.name} submitted.`); closeCard(); refresh(true); } catch(e){ toast(e.message); }
  };
}

/* ---------- moves: waivers and trades ---------- */
const sportOf = id => id.split(":")[0];
function txRules(){
  const tx = L.tx, w = tx.mode === "waivers" || tx.mode === "both", tr = tx.mode === "trades" || tx.mode === "both";
  if (tx.mode === "none") return "No trades or waivers.";
  return (w ? `Waivers: ${tx.waiver === "faab" ? `blind FAAB bids from a $${tx.faab} budget, ties to the team lower in the standings` : "inverse standings"}. A claim is decided when the added player's week ends; the dropped player plays out his week. ` : "") +
    (tr ? "Trades: up to 5 players each way" + (L.settings.pickTrades ? " plus next year's picks" : "") + "; players move when their sport's week ends." : "");
}
function pendingHtml(t){
  const ins = L.pendingIn.filter(h => h.slot === t), outs = L.pendingOut.filter(h => h.slot === t);
  if (!ins.length && !outs.length) return "";
  const nm = id => plink(L.byId.get(id) || { id, name: id.split(":")[1] });
  return `<div class="panel"><h3>Pending moves</h3>${ins.map(h => `<p style="margin:2px 0;font-size:13px">In: ${nm(h.id)} ${lgTag(sportOf(h.id))} <span class="pos">joins ${esc(day(h.since))}</span></p>`).join("")}
    ${outs.map(h => `<p style="margin:2px 0;font-size:13px">Out: ${nm(h.id)} ${lgTag(sportOf(h.id))} <span class="pos">leaves ${esc(day(h.until))}</span></p>`).join("")}</div>`;
}
/* Every transaction in the league, newest first: adds, drops, trades, and claims that
   missed. Moves that haven't taken effect yet are marked pending. */
function leagueTxHtml(){
  const H = L.st.holdings, nowT = Date.now() + L.skew, out = [];
  const nm = assetName;
  for (const h of H){
    if (h.since !== null && h.how !== "trade") out.push({ at: h.since, k: "add", h: `<b>${esc(teamName(h.slot))}</b> added ${nm(h.id)} ${lgTag(sportOf(h.id))}${h.how === "waiver" ? " <span class=\"pos\">off waivers</span>" : ""}` });
    if (h.until !== null && !H.some(x => x.id === h.id && x.since === h.until && x.how === "trade")) out.push({ at: h.until, k: "drop", h: `<b>${esc(teamName(h.slot))}</b> dropped ${nm(h.id)} ${lgTag(sportOf(h.id))}` });
  }
  for (const x of L.st.trades.filter(x => ["done", "accepted"].includes(x.status))) out.push({ at: x.decided || x.at, k: "trade", h: `<b>${esc(teamName(x.from))}</b> traded ${x.give.map(nm).join(", ")} to <b>${esc(teamName(x.to))}</b> for ${x.get.map(nm).join(", ")}` });
  for (const x of L.st.trades.filter(x => ["rejected", "failed"].includes(x.status) && x.note)) out.push({ at: x.decided || x.at, k: "none", h: `Trade between ${esc(teamName(x.from))} and ${esc(teamName(x.to))} ${esc(x.status)} (${esc(x.note)})` });
  for (const c of L.st.claims.filter(c => c.status === "lost" || c.status === "failed")) out.push({ at: c.at, k: "none", h: `${esc(teamName(c.slot))} ${c.status === "lost" ? "missed on" : "couldn't claim"} ${nm(c.add)} <span class="pos">${esc(c.note || "")}</span>` });
  out.sort((a, b) => +new Date(b.at) - +new Date(a.at));
  return `<div class="panel"><h3>League transactions</h3>${out.slice(0, 120).map(x => `<div class="txrow${+new Date(x.at) > nowT ? " pend" : ""}"><span class="txk ${x.k}">${{ add: "Add", drop: "Drop", trade: "Trade", none: "—" }[x.k]}</span><span>${x.h}<small>${+new Date(x.at) > nowT ? "pending · takes effect " : ""}${esc(day(x.at))}</small></span><span></span></div>`).join("") || `<p class="hint">No transactions yet.</p>`}</div>`;
}

/* ---------- settings: rules, your team, commissioner ---------- */
/* The league year turns over Dec 31 (Full Year) or on the NFL's opening day (Seasonal Schedule). */
const turnoverTxt = st => st.calendar === "A" ? "Dec 31" : "the NFL's opening day";
function ltypeRules(st){
  const t = E.ltype(st), ord = { inverse: "inverse of the final standings", random: "random", same: "the same as this year", commish: "set by the commissioner" }[st.nextOrder] || "inverse of the final standings";
  const traded = " A traded pick is made by its new owner; a team with more picks than open spots gives up its own latest ones to the teams that traded picks away.";
  if (t === "redraft") return `<p>Redraft: the league ends with the league year. To run it back, the commissioner starts next season: same teams and links, a full new draft.</p>`;
  if (t === "keepers") return `<p>Keepers: each team picks up to ${keepLimit(st)} keepers on My team; when the commissioner starts next season they're on its roster and it drafts the rest. The next draft has to finish by ${turnoverTxt(st)}; its order is ${ord}.${st.pickTrades ? " Next year's picks can be traded." + traded : ""}</p>`;
  return `<p>Dynasty: rosters carry over every year. ${st.rookies === "faab" ? `No rookie draft: at the turnover (${turnoverTxt(st)}) rookies join free agency and FAAB budgets reset.` : `Each team protects up to ${keepLimit(st)} players on My team (no choice: its best ones); the rest go back in the pool for a ${st.rookieRounds || 4}-round draft, finished by ${turnoverTxt(st)}; its order is ${ord}. FAAB budgets reset at the turnover.${st.pickTrades ? " Rookie picks can be traded." + traded : ""}`}</p>`;
}
function rulesHtml(){
  const st = L.settings, cal = st.calendar, B = E.bonusFor(st), cm = L.cm;
  const slots = sp => E.slotTable(sp, st).map(([n, c]) => c > 1 ? `${n}×${c}` : n).join(" · ");
  const note = sp => { const f = E.fmtOf(st, sp); return f && E.FORMATS[sp][f].note ? ` <span class="pos">(${esc(E.FORMATS[sp][f].note)})</span>` : ""; };
  const coachTxt = !cm ? "" : cm === "after" ? " Coach bonus: after the main draft, a new random order snakes 4 rounds; each team takes one coach per sport." : " Coach bonus: fill a sport's 10-man lineup and you get a free pick of that sport's coach right away; whoever fills a lineup first picks first.";
  return `<div class="panel"><h2>How this league works</h2>
    <p>One snake draft for all four sports: 10 starters per sport and a ${st.bench}-man bench shared across all four (${E.roundsFor(st)} rounds)${E.benchCapOf(st) ? `, at most ${E.benchCapOf(st)} bench players from any one sport` : ""}${E.benchMinOf(st) ? `${E.benchCapOf(st) ? " and" : ","} at least ${E.benchMinOf(st)} from each sport` : ""}. You must fill every starting slot: once your picks left equal your open slots, you can only draft players who fill them. ${L.mock ? "" : txRules()}</p>
    <p>${esc(E.CALENDARS[cal].label)}. NBA, NHL and MLB weeks run Monday to Sunday; NFL weeks run Tuesday to Monday. Scoring is weekly: each week, whoever on your roster scored the most fills that sport's starting slots, that week's score locks, and the next week starts fresh. Playoff games count for players whose club is still playing. A two-way player (Ohtani) scores his hitting and pitching together and can fill a P slot only in a week he pitched.</p>${ltypeRules(st)}
    <div class="tw"><table><tbody>${SPORTS.map(sp => `<tr><td>${lgTag(sp)}</td><td style="white-space:normal">${slots(sp)}${note(sp)}</td></tr>`).join("")}</tbody></table></div></div>
    <div class="scoregrid">${SPORTS.map(sp => `<div class="sc"><div class="head">${lgTag(sp)}</div>
      <table><tbody>${E.NATIVE[sp].filter(([l]) => E.hasK(st) || !/^(FG|Extra point|Missed FG)/.test(l)).map(([l, v]) => { const x = Math.round(v * E.multFor(sp, st) * 100) / 100; return `<tr><td>${l}</td><td class="n">${x > 0 ? "+" : ""}${x}</td></tr>`; }).join("")}</tbody></table></div>`).join("")}</div>
    <div class="panel"><p>Every value above is in league points. Hockey keeps its usual values; football is multiplied by ${f1(E.multFor("NFL", st))}, basketball by ${(Math.round(E.multFor("NBA", st) * 100) / 100)} and baseball by ${(Math.round(E.multFor("MLB", st) * 100) / 100)}${st.balance === "points" ? ", so an average team scores about the same in all four sports" : ", so each sport decides about a quarter of the title and the best players in each sport are worth about the same"}.</p>
    <h3>Bonuses</h3><p>Podium in each sport when its season ends: +${B.podium.join(" / +")}. Weekly high score: +${B.weeklyPerSport} per sport playing that week.${E.allFourWeeks(st).length ? ` Scoring in all four sports in week ${E.allFourWeeks(st).join(" or ")}: +${B.allFour}.` : ""}${coachTxt}${cm ? ` Coaches pay +${B.coach.playoffs} for the playoffs, +${B.coach.final} for the final, +${B.coach.title} for the title, ${B.coach.miss} for missing the playoffs and ${B.coach.bottom3} for a bottom-3 finish.` : ""}</p></div>`;
}
/* ---------- your account: picture, team name, your name, team code ---------- */
function renderAccount(){
  const lg = L.st.league, me = hasMe();
  if (!me){ $("tab").innerHTML = `<div class="panel"><p>You're not signed in as a team on this device.</p></div>`; return; }
  $("tab").innerHTML = `
    ${me && L.mock ? `<div class="panel"><h3>Your team</h3><div class="row"><input type="text" id="me-name" maxlength="28" value="${esc(teamName(L.me))}"><button class="act" id="me-save">Rename</button></div></div>` : ""}
    ${me && !L.mock ? `<div class="panel"><h3>Your profile</h3><div class="prof">
      <div class="profpic">${teamAv(L.me, "xl")}<label class="act">${avSrc(L.me) ? "Change picture" : "Upload picture"}<input type="file" id="me-pic" accept="image/*" hidden></label>${avSrc(L.me) ? `<button class="mini" id="me-picx">Remove</button>` : ""}</div>
      <div class="proff"><label class="fld">Team name<input type="text" id="me-name" maxlength="28" value="${esc(teamName(L.me))}"></label>
        <label class="fld">Your name<input type="text" id="me-owner" maxlength="40" placeholder="First and last name" value="${esc(ownerOf(L.me))}"></label>
        <div class="row"><button class="act primary" id="me-save">Save profile</button><span class="hint">Team code <b class="mono">${esc(L.code)}</b></span></div></div></div></div>` : ""}
    `;
  if (me && L.mock) $("me-save").onclick = () => { lastEdit = 0; saveTeam({ p_name: $("me-name").value }); };
  if (me && !L.mock){
    const prof = async (args, msg) => { try { await rpc("set_profile", Object.assign({ p_code: L.code, p_name: null, p_owner: null, p_avatar: null }, args)); lastEdit = 0; toast(msg); await refresh(true); } catch(e){ toast(e.message); } };
    $("me-save").onclick = () => prof({ p_name: $("me-name").value, p_owner: $("me-owner").value }, "Profile saved.");
    $("me-pic").onchange = async e => { const f = e.target.files[0]; if (!f) return; try { prof({ p_avatar: await shrinkImage(f, 256, true, 0.85) }, "Picture updated."); } catch(err){ toast(err.message); } };
    if ($("me-picx")) $("me-picx").onclick = () => prof({ p_avatar: "" }, "Picture removed.");
  }
}
async function renderSettings(){
  const lg = L.st.league, me = hasMe();
  $("tab").innerHTML = `
    ${L.mock ? `<div class="panel"><h3>This mock draft</h3><p>${L.st.picks.length} of ${L.total} picks made.</p><div class="row">
      <button class="act" id="mk-restart">Restart from pick 1</button><button class="act" id="mk-del">Delete it</button><a class="act primary" href="#/mock/new">New mock draft</a></div></div>` : ""}
    ${L.cc ? `<div class="panel" id="cm"><h3>Commissioner</h3><p class="hint">Loading…</p></div>` : ""}
    ${L.mock ? "" : `<div class="panel"><p class="hint">${L.settings.teams} teams · ${esc(E.CALENDARS[L.settings.calendar].label)} · ${E.roundsFor(L.settings)} rounds · ${L.settings.bench}-man bench · ${+lg.clock_hours}-hour pick clock${lg.pause_overnight ? ", paused midnight–8am ET" : ""} · draft opens ${esc(when(lg.draft_start))}</p></div>`}`;
  if (L.mock){
    $("mk-restart").onclick = async () => { if (!confirm("Clear every pick and start this mock over?")) return; await call("mock_restart", { p_code: L.code }); const s = ls.get("quadleague.cele", {}); delete s[L.id + "|league"]; delete s[L.id + "|mine"]; ls.set("quadleague.cele", s); location.hash = `#/league/${L.id}/draft`; refresh(true); };
    $("mk-del").onclick = () => { if (confirm("Delete this mock draft?")){ M.remove(L.id); L = null; location.hash = "#/"; } };
  }
  if (!L.cc) return;
  let rows; try { rows = await rpc("commish_codes", { p_code: L.cc }); } catch(e){ $("cm").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  if (!$("cm")) return;
  const base = location.href.split("#")[0];
  $("cm").innerHTML = `<h3>Commissioner</h3>
    <p>Send each person their own link. Anyone with a link can pick for that team, so send them privately. Your commissioner code is <b class="mono">${esc(L.cc)}</b>; keep it to yourself.</p>
    <div class="tw"><table class="codes"><thead><tr><th>Slot</th><th>Team name</th><th>Code</th><th>Link</th></tr></thead><tbody>${rows.map(r => `<tr><td>${ord(r.slot + 1)}</td>
      <td><input type="text" data-tn="${r.slot}" maxlength="28" value="${esc(r.name)}" style="width:150px"></td><td>${esc(r.code)}</td>
      <td><div class="acts"><button class="mini copy" data-copy="${esc(base + "#/join/" + r.code)}">Copy link</button>${L.code === r.code ? `<span class="pos">your team here</span>` : `<button class="mini" data-useteam="${esc(r.code)}" data-slot="${r.slot}">Use as my team</button>`}</div></td></tr>`).join("")}</tbody></table></div>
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
    <h3 style="margin-top:18px">Draft order</h3>
    ${L.n ? `<p class="hint">Locked: the draft has started.</p>` : `
      <div id="ord-list"></div><div class="row" style="margin-top:8px"><button class="act" id="ord-rand">Randomize</button><button class="act primary" id="ord-save">Save draft order</button></div>`}
    ${L.done && !L.settings.next ? `<h3 style="margin-top:22px">Next season</h3><div id="cm-next"><p class="hint">Loading…</p></div>` : ""}
    <h3 style="margin-top:22px" class="bd">Danger zone</h3>
    <div class="row"><button class="act" id="cm-delete" style="border-color:var(--bad);color:var(--bad)">Delete this league</button></div>`;
  document.querySelectorAll("[data-useteam]").forEach(b => b.onclick = async () => {
    const slot = +b.dataset.slot; saveCode({ code: b.dataset.useteam, league_id: L.id, slot, commish: false, league: lg.name, team: teamName(slot) });
    toast(`This device now plays as ${teamName(slot)} (and stays commissioner).`); await refresh(true);
  });
  document.querySelectorAll("[data-copy]").forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast("Link copied."); } catch(e){ prompt("Copy this link:", b.dataset.copy); } });
  const cu = async (patch, msg) => { lastEdit = 0; try { await rpc("commish_update", { p_code: L.cc, p_patch: patch }); toast(msg); } catch(e){ toast(e.message); } await refresh(true); };
  $("cm-names").onclick = () => { const names = {}; document.querySelectorAll("[data-tn]").forEach(i => names[i.dataset.tn] = i.value); cu({ team_names: names }, "Team names saved."); };
  $("cm-save").onclick = () => cu({ draft_start: new Date($("cm-start").value).toISOString(), clock_hours: +$("cm-clock").value, pause_overnight: $("cm-night").checked }, "Draft settings saved.");
  $("cm-pause").onclick = () => cu({ paused: !lg.paused }, lg.paused ? "Draft resumed; the clock restarts now." : "Draft paused.");
  $("cm-undo").onclick = async () => { if (!confirm("Undo the last pick?")) return; try { await rpc("commish_undo", { p_code: L.cc }); toast("Last pick undone."); } catch(e){ toast(e.message); } await refresh(true); };
  $("cm-delete").onclick = async () => {
    if (prompt(`Delete "${lg.name}" for everyone? Type DELETE to confirm.`) !== "DELETE") return;
    try { await rpc("commish_delete_league", { p_code: L.cc }); ls.set(KEY, codes().filter(c => c.league_id !== L.id)); L = null; toast("League deleted."); location.hash = "#/"; } catch(e){ toast(e.message); }
  };
  if ($("cm-next")) drawNextSeason();
  if (!$("ord-list")) return;
  let order = (L.settings.order || [...Array(L.settings.teams).keys()]).slice();
  const drawOrder = () => {
    $("ord-list").innerHTML = order.map((t, i) => `<div class="qrow"><span class="pos">${i + 1}</span><span><b>${esc(teamName(t))}</b></span><span class="acts"><button class="mini" data-ou="${i}" ${i ? "" : "disabled"}>↑</button><button class="mini" data-od="${i}" ${i < order.length - 1 ? "" : "disabled"}>↓</button></span></div>`).join("");
    $("ord-list").querySelectorAll("[data-ou]").forEach(b => b.onclick = () => { const i = +b.dataset.ou; [order[i - 1], order[i]] = [order[i], order[i - 1]]; lastEdit = Date.now(); drawOrder(); });
    $("ord-list").querySelectorAll("[data-od]").forEach(b => b.onclick = () => { const i = +b.dataset.od; [order[i + 1], order[i]] = [order[i], order[i + 1]]; lastEdit = Date.now(); drawOrder(); });
  };
  drawOrder();
  $("ord-rand").onclick = () => { for (let i = order.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; } lastEdit = Date.now(); drawOrder(); };
  $("ord-save").onclick = async () => {
    const st = Object.assign({}, L.settings, { order }), plan = E.draftPlan(st, st.seed).map(x => x.t);
    lastEdit = 0;
    try { await rpc("commish_set_order", { p_code: L.cc, p_order: order, p_plan: plan }); toast("Draft order saved."); } catch(e){ toast(e.message); }
    await refresh(true);
  };
}


/* ---------- next season: keepers, rookie draft, run it back ---------- */
// How many players each team carries into next season.
function keepLimit(st){
  const t = E.ltype(st), M = E.mainRounds(st);
  return t === "keepers" ? (st.keepers || 3) : t === "dynasty" ? (st.rookies === "faab" ? M : Math.max(0, M - (st.rookieRounds || 4))) : 0;
}
const keepable = t => roster(t).filter(p => !p.coach && !p.missing);
// a team's keepers: what it chose (still on its roster), else dynasty keeps its best by value, keepers leagues keep nobody
function keepersOf(t, chosen){
  const lim = keepLimit(L.settings), ids = new Set(keepable(t).map(p => p.id));
  const mine = (chosen || []).filter(id => ids.has(id)).slice(0, lim);
  if (mine.length || chosen === undefined || E.ltype(L.settings) !== "dynasty") return mine;
  return keepable(t).sort((a, b) => L.val.vor(b) - L.val.vor(a)).slice(0, lim).map(p => p.id);
}
function keepersHtml(){
  if (L.mock || !L.done || !L.mine || L.settings.next || E.ltype(L.settings) === "redraft") return "";
  const lim = keepLimit(L.settings), sel = new Set(L.mine.keep || []), ps = keepable(L.me).sort((a, b) => L.val.vor(b) - L.val.vor(a));
  if (lim >= ps.length && E.ltype(L.settings) === "dynasty") return "";
  return `<div class="panel" id="keep"><div class="wkhead"><b>Keepers for next season</b><span id="keep-n">${sel.size} of ${lim}</span></div>
    <div class="keepl">${ps.map(p => `<label class="chk"><input type="checkbox" data-keep="${esc(p.id)}"${sel.has(p.id) ? " checked" : ""}><span>${esc(p.name)} <small class="pos">${p.sport} ${esc(p.pos.join("/"))}</small></span></label>`).join("")}</div>
    <div class="row" style="margin-top:10px"><button class="act primary" id="keep-save">Save keepers</button></div></div>`;
}
function wireKeepers(){
  if (!$("keep")) return;
  const lim = keepLimit(L.settings), boxes = [...document.querySelectorAll("[data-keep]")];
  const sync = () => { const n = boxes.filter(b => b.checked).length; $("keep-n").textContent = `${n} of ${lim}`; boxes.forEach(b => b.disabled = !b.checked && n >= lim); };
  boxes.forEach(b => b.onchange = () => { lastEdit = Date.now(); sync(); }); sync();
  $("keep-save").onclick = async () => { lastEdit = 0;
    try { L.mine = await call("set_keepers", { p_code: L.code, p_ids: boxes.filter(b => b.checked).map(b => b.dataset.keep) }); toast("Keepers saved."); } catch(e){ toast(e.message); } };
}
async function drawNextSeason(){
  const st = L.settings, lt = E.ltype(st), lim = keepLimit(st);
  let kept = []; if (lt !== "redraft"){ try { kept = await rpc("league_keepers", { p_league: L.id }); } catch(e){} }
  if (!$("cm-next")) return;
  const chosen = t => (kept.find(x => x.slot === t) || {}).keep, nextYr = st.nextSeason || "";
  const what = lt === "redraft" ? "Run it back: same teams and links, empty rosters, a full new draft."
    : lt === "keepers" ? `Each team keeps up to ${lim} players and drafts the rest.`
    : st.rookies === "faab" ? "Rosters carry over; rookies join free agency and FAAB budgets reset." : `Each team protects up to ${lim} players; the rest go back in the pool for a ${st.rookieRounds || 4}-round draft.`;
  const tot = scoreTotals(), defOrd = st.nextOrder && st.nextOrder !== "commish" ? st.nextOrder : (lt === "redraft" ? "same" : "inverse");
  $("cm-next").innerHTML = `<p>${what} Everyone's link opens the new season; this one stays viewable.</p>
    ${lt === "redraft" ? "" : `<div class="tw"><table><tbody>${[...Array(st.teams).keys()].map(t => { const k = keepersOf(t, chosen(t)), c = chosen(t);
      return `<tr><td>${esc(teamName(t))}</td><td class="n">${k.length} / ${lim}</td><td class="pos">${c && c.length ? "chosen" : lt === "dynasty" ? "not chosen: keeps its best" : "not chosen: keeps none"}</td></tr>`; }).join("")}</tbody></table></div>`}
    <div class="settings" style="margin-top:10px">
      <label class="fld">Draft order <select id="nx-ord">${[["inverse", "Inverse of final standings"], ["random", "Random"], ["same", "Same as this year"]].map(([v, l]) => `<option value="${v}"${v === defOrd ? " selected" : ""}${v === "inverse" && !tot ? " disabled" : ""}>${l}</option>`).join("")}</select></label>
      <label class="fld">Draft opens <input type="datetime-local" id="nx-start" value="${localInput(new Date(Date.now() + 7 * 864e5))}"></label></div>
    <div class="row" style="margin-top:10px"><button class="act primary" id="nx-go">Start ${esc(nextYr || "next")} season</button><span class="err" id="nx-err"></span></div>`;
  let armed = false;
  $("nx-go").onclick = async () => {
    if (!armed){ armed = true; $("nx-go").textContent = "Tap again to confirm"; return; }
    $("nx-go").disabled = true;
    try {
      const T = st.teams, keep = {}, keptN = [];
      for (let t = 0; t < T; t++){ keep[t] = lt === "redraft" ? [] : keepersOf(t, chosen(t) || (lt === "dynasty" ? undefined : [])); keptN[t] = keep[t].length; }
      const how = $("nx-ord").value, identity = [...Array(T).keys()];
      let order = how === "same" ? (st.order || identity).slice() : how === "inverse" && tot ? tot.rank.slice().reverse() : identity.slice();
      if (how === "random") for (let i = T - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      const ns = Object.assign({}, st); for (const k of ["next", "prev", "order", "kept", "pickOwners", "mainPicks", "keepLimit"]) delete ns[k];
      Object.assign(ns, { seed: Math.floor(Math.random() * 1e9), order, keepLimit: lt === "redraft" ? 0 : lim });
      if (st.nextSeason){ ns.season = st.nextSeason; ns.nextSeason = String(+st.nextSeason + 1); }
      if (keptN.some(n => n)) ns.kept = keptN;
      const po = {}; for (const x of L.st.pickowners || []){ const f = x.pick.split(":"); if (f[1] === st.nextSeason && +f[3] !== x.slot) po[f[2] + ":" + f[3]] = x.slot; }
      if (Object.keys(po).length){ ns.pickOwners = po; ns.kept = ns.kept || keptN; }
      const full = E.draftPlan(ns, ns.seed); ns.mainPicks = full.filter(x => x.phase === "main").length;
      const owed = [];
      if (E.coachMode(ns) === "earned") for (let t = 0; t < T; t++){ const S = E.rosterState(keep[t].map(id => L.byId.get(id)).filter(Boolean), ns);
        SPORTS.forEach((sp, i) => { const m = S.m[sp]; if (m.size === m.slots.length) owed.push({ slot: t, sport: sp, n: -1000 + t * 4 + i, at: new Date().toISOString() }); }); }
      const r = await rpc("commish_next_season", { p_code: L.cc, p_settings: ns, p_plan: full.map(x => x.t), p_start: new Date($("nx-start").value).toISOString(), p_keep: keep, p_owed: owed });
      for (const c of codes()) if (c.league_id === L.id) saveCode(Object.assign({}, c, { league_id: r.league_id }));
      toast("Next season started."); location.hash = `#/league/${encodeURIComponent(r.league_id)}/settings`;
    } catch(e){ $("nx-err").textContent = e.message; $("nx-go").disabled = false; }
  };
}

/* ---------- league chat (polled on its own, so typing never gets wiped) ---------- */
let chat = { lid: null, msgs: [], last: 0, timer: null, draft: "", likes: {}, likeSig: "", media: {}, loading: {}, file: null };
const chatSeen = () => ls.get("quadleague.chatseen", {});
function startChat(){
  if (!L || L.mock) return;
  if (chat.lid !== L.id){ stopChat(); chat = { lid: L.id, msgs: [], last: 0, timer: null, draft: "", likes: {}, likeSig: "", media: {}, loading: {}, file: null }; }
  if (!chat.timer){ pullChat(); chat.timer = setInterval(pullChat, 8000); }
}
function stopChat(){ clearInterval(chat.timer); chat.timer = null; }
async function pullChat(){
  const lid = chat.lid; if (!lid || (document.visibilityState !== "visible" && chat.msgs.length)) return;
  try {
    const [rows, likes] = await Promise.all([rpc("chat_list", { p_league: lid, p_after: chat.last }), rpc("chat_likes_list", { p_league: lid }).catch(() => null)]);
    if (chat.lid !== lid) return;
    let changed = false;
    if (rows.length){ chat.msgs.push(...rows); chat.last = rows[rows.length - 1].id; changed = true; }
    if (likes){ const sig = likes.map(x => x.m + ":" + x.s + ":" + (x.v || 1)).sort().join(","); if (sig !== chat.likeSig){ chat.likeSig = sig; chat.likes = {}; for (const x of likes) (chat.likes[x.m] ||= []).push({ s: x.s, v: x.v || 1 }); changed = true; } }
    if (changed){ drawChat(); badgeChat(); }
  } catch(e){}
}
function badgeChat(){
  const seen = chatSeen()[chat.lid] || 0, n = chat.msgs.filter(m => m.id > seen && m.slot !== L.me).length;
  document.querySelectorAll("[data-chatct]").forEach(el => { el.textContent = n ? n : ""; el.classList.toggle("on", !!n); });
}
function chatBox(){
  const can = !!(L.code || L.cc);
  return `<div class="chatbox"><div class="chatlist" id="chat-list"></div>${can ? `<div class="chatfile" id="chat-file-on" hidden></div>
    <div class="chatin"><label class="att" title="Send a picture or GIF">${ICONS.pic}<input type="file" id="chat-file" accept="image/*" hidden></label><input id="chat-in" data-live maxlength="500" placeholder="Message the league" autocomplete="off"><button class="act primary" id="chat-send">Send</button></div>` : `<p class="hint">Sign in with your team code to chat.</p>`}</div>`;
}
const ICONS = { pic: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5.5-5.5L6 19"/></svg>`,
  up: `<svg viewBox="0 0 24 24" width="15" height="15"><path d="M7 10v11H3V10h4zm2 11h8.6a2 2 0 0 0 2-1.6l1.3-7A2 2 0 0 0 19 10h-5.2l.8-4a2 2 0 0 0-.6-1.8L13 3 7.6 9.4A2 2 0 0 0 9 10z"/></svg>`,
  down: `<svg viewBox="0 0 24 24" width="15" height="15" style="transform:rotate(180deg)"><path d="M7 10v11H3V10h4zm2 11h8.6a2 2 0 0 0 2-1.6l1.3-7A2 2 0 0 0 19 10h-5.2l.8-4a2 2 0 0 0-.6-1.8L13 3 7.6 9.4A2 2 0 0 0 9 10z"/></svg>` };
/* links in a message: a GIF or image link shows the picture (Giphy page links are turned into their GIF) */
function linkify(txt){
  const parts = String(txt).split(/(https?:\/\/[^\s<]+)/g);
  return parts.map((x, i) => { if (i % 2 === 0) return esc(x);
    let u = x; const g = u.match(/^https?:\/\/(?:www\.)?giphy\.com\/gifs\/(?:[^\/?#]*-)?([A-Za-z0-9]+)(?:[?#].*)?$/); if (g) u = `https://media.giphy.com/media/${g[1]}/giphy.gif`;
    const isImg = /\.(gif|png|jpe?g|webp)(\?[^\s]*)?$/i.test(u) || /^https:\/\/(media\d*\.giphy\.com|media\.tenor\.com|i\.giphy\.com)\//.test(u);
    return isImg ? `<div class="mm"><img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>` : `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(x)}</a>`; }).join("");
}
function drawChat(){
  const el = $("chat-list"); if (!el) return;
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60 || !el.dataset.drawn;
  const mySl = hasMe() ? L.me : L.cc ? -1 : null;
  el.innerHTML = chat.msgs.map(m => { const lk = chat.likes[m.id] || [], mine = lk.find(x => x.s === mySl), nameOf = x => x === -1 ? "Commissioner" : teamName(x);
      const btn = v => { const by = lk.filter(x => x.v === v); return `<button class="react${mine && mine.v === v ? " on" : ""}${by.length ? " has" : ""}" data-react="${m.id}" data-v="${v}" title="${esc(by.map(x => nameOf(x.s)).join(", "))}"${mySl === null ? " disabled" : ""}>${v > 0 ? ICONS.up : ICONS.down}<span>${by.length || ""}</span></button>`; };
      return `<div class="msg${hasMe() && m.slot === L.me ? " mine" : ""}${m.slot === null ? " cm" : ""}">${m.slot === null ? `<span class="tav ini">C</span>` : teamAv(m.slot)}
        <div class="mbody"><div class="mh"><b>${esc(m.slot === null ? m.who : teamName(m.slot))}</b>${m.slot !== null && ownerOf(m.slot) ? `<span class="ow">${esc(ownerOf(m.slot))}</span>` : ""}<span>${esc(when(m.at))}</span></div>
        ${m.msg ? `<div class="mb">${linkify(m.msg)}</div>` : ""}${m.media ? `<div class="mm" data-media="${m.media}">${chat.media[m.media] ? `<img src="${chat.media[m.media]}" alt="">` : `<span class="hint">Loading picture…</span>`}</div>` : ""}
        <div class="reacts${lk.length ? " has" : ""}">${btn(1)}${btn(-1)}</div></div></div>`; }).join("")
    || `<p class="hint" style="padding:10px">No messages yet.</p>`;
  el.dataset.drawn = "1"; if (atBottom) el.scrollTop = el.scrollHeight;
  el.querySelectorAll("[data-react]").forEach(b => b.onclick = () => likeMsg(+b.dataset.react, +b.dataset.v));
  el.querySelectorAll(".mm img").forEach(im => { im.onclick = () => im.closest(".mm").classList.toggle("big"); im.onload = () => { if (atBottom) el.scrollTop = el.scrollHeight; }; });
  for (const m of chat.msgs) if (m.media && !chat.media[m.media] && !chat.loading[m.media]) loadMedia(m.media);
  if (el.offsetParent){ const s = chatSeen(); s[chat.lid] = chat.last; ls.set("quadleague.chatseen", s); badgeChat(); }
}
async function loadMedia(id){
  chat.loading[id] = 1;
  try { const d = await rpc("chat_media_get", { p_league: chat.lid, p_id: id }); if (d){ chat.media[id] = d; drawChat(); } } catch(e){ chat.loading[id] = 0; }
}
async function likeMsg(id, v){
  const mySl = hasMe() ? L.me : L.cc ? -1 : null; if (mySl === null) return;
  const lk = chat.likes[id] || (chat.likes[id] = []), i = lk.findIndex(x => x.s === mySl);
  if (i >= 0 && lk[i].v === v) lk.splice(i, 1); else if (i >= 0) lk[i].v = v; else lk.push({ s: mySl, v });   // show it now; the next poll confirms
  chat.likeSig = ""; drawChat();
  try { await rpc("chat_like", { p_code: L.code || L.cc, p_msg: id, p_v: v }); } catch(e){ toast(e.message); }
  pullChat();
}
/* Pictures: shrunk in the browser to a JPEG (longest side 1280px) before sending. GIFs go as they are (3 MB max) so they still move. */
const readAsData = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error("Couldn't read that file.")); r.readAsDataURL(f); });
async function shrinkImage(f, max, square, q){
  const src = await readAsData(f);
  const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("That file isn't a picture.")); i.src = src; });
  let sx = 0, sy = 0, sw = im.naturalWidth, sh = im.naturalHeight;
  if (square){ const m = Math.min(sw, sh); sx = (sw - m) / 2; sy = (sh - m) / 2; sw = sh = m; }
  const k = Math.min(1, max / Math.max(sw, sh)), c = document.createElement("canvas");
  c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
}
async function pickChatFile(f){
  if (!f) return;
  try {
    if (f.type === "image/gif"){ if (f.size > 3e6) throw new Error("That GIF is over 3 MB. Paste a Giphy link instead."); chat.file = await readAsData(f); }
    else chat.file = await shrinkImage(f, 1280, false, 0.82);
    showChatFile();
  } catch(e){ toast(e.message); }
}
function showChatFile(){
  const el = $("chat-file-on"); if (!el) return;
  el.hidden = !chat.file;
  el.innerHTML = chat.file ? `<img src="${chat.file}" alt=""><button class="mini" id="chat-file-x">Remove</button>` : "";
  if (chat.file) $("chat-file-x").onclick = () => { chat.file = null; showChatFile(); };
}
function wireChat(){
  const inp = $("chat-in");
  if (inp){
    inp.value = chat.draft; inp.oninput = () => { chat.draft = inp.value; };
    let busy = false;
    const send = async () => { const v = inp.value.trim(); if ((!v && !chat.file) || busy) return; busy = true;
      try { await rpc("chat_post", { p_code: L.code || L.cc, p_msg: v, p_media: chat.file }); chat.draft = ""; inp.value = ""; chat.file = null; showChatFile(); pullChat(); }
      catch(e){ toast(e.message); } busy = false; };
    $("chat-send").onclick = send; inp.onkeydown = e => { if (e.key === "Enter") send(); };
    $("chat-file").onchange = e => { pickChatFile(e.target.files[0]); e.target.value = ""; };
    inp.onpaste = e => { const f = [...(e.clipboardData || {}).files || []].find(x => x.type.startsWith("image/")); if (f){ e.preventDefault(); pickChatFile(f); } };
    showChatFile();
  }
  drawChat();
}

/* ---------- draft data: what each roster has filled and still needs ---------- */
function sportFill(t){
  const st = E.rosterState(roster(t), L.settings), out = {};
  for (const sp of SPORTS){ const M = st.m[sp]; out[sp] = { filled: M.size, total: M.slots.length, open: M.slots.filter((x, i) => M.owner[i] < 0).map(x => x.name) }; }
  const players = roster(t).filter(p => !p.coach).length, starters = SPORTS.reduce((a, sp) => a + out[sp].filled, 0);
  return { sp: out, bench: players - starters, coaches: roster(t).filter(p => p.coach).length, left: mainLeft(t), open: st.required };
}
const shortOpen = list => { const c = {}; list.forEach(x => c[x] = (c[x] || 0) + 1); return Object.entries(c).map(([k, n]) => n > 1 ? `${k}×${n}` : k).join(" "); };
function needsStrip(){
  if (!hasMe() || L.done) return "";
  const f = sportFill(L.me);
  return `<div class="needs">${SPORTS.map(sp => { const x = f.sp[sp], full = x.filled === x.total;
      return `<button class="needc ${sp}${full ? " full" : ""}" data-dvgo="roster" title="${full ? "Lineup full" : "Open: " + esc(x.open.join(", "))}"><span class="nt">${img(leagueLogo(sp), "", "")}${sp}</span><b>${x.filled}<small>/${x.total}</small></b>
        <span class="bar"><i style="width:${Math.round(100 * x.filled / x.total)}%"></i></span><span class="no">${full ? "✓ full" : esc(shortOpen(x.open))}</span></button>`; }).join("")}
    <div class="needc bench"><span class="nt">Bench</span><b>${Math.max(0, f.bench)}<small>/${L.settings.bench}</small></b><span class="bar"><i style="width:${Math.round(100 * Math.max(0, f.bench) / L.settings.bench)}%"></i></span>
      <span class="no">${f.left} pick${f.left === 1 ? "" : "s"} left · ${f.open} open</span></div></div>`;
}
function renderTeamsNeeds(){
  const T = L.settings.teams, order = L.settings.order || [...Array(T).keys()];
  const next = t => { for (let k = L.np; k < L.plan.length; k++) if (L.plan[k].t === t) return k - L.np; return null; };
  $("dv").innerHTML = `    <div class="plist"><table class="needs-t"><thead><tr><th>Team</th>${SPORTS.map(sp => `<th>${lgTag(sp)}</th>`).join("")}<th class="n">Bench</th>${L.settings.coaches ? `<th class="n">HC</th>` : ""}<th class="n">Next</th></tr></thead><tbody>` +
    order.map(t => { const f = sportFill(t), n = next(t);
      return `<tr class="${t === L.me ? "me" : ""}"><td><b>${esc(teamName(t))}</b></td>${SPORTS.map(sp => { const x = f.sp[sp];
        return `<td title="${esc(x.open.join(", ") || "full")}"><div class="mini-fill ${sp}"><span class="bar"><i style="width:${Math.round(100 * x.filled / x.total)}%"></i></span><b>${x.filled}/${x.total}</b></div>${x.open.length && x.open.length <= 4 ? `<small class="bd">${esc(shortOpen(x.open))}</small>` : ""}</td>`; }).join("")}
        <td class="n">${Math.max(0, f.bench)}/${L.settings.bench}</td>${L.settings.coaches ? `<td class="n">${f.coaches}/4</td>` : ""}<td class="n pos">${n === null ? "done" : n === 0 ? "now" : "in " + n}</td></tr>`; }).join("") + `</tbody></table></div>`;
}
function renderRosterView(){ $("dv").innerHTML = rosterSide(); wireSide(); }

/* ---------- draft recap and grades ---------- */
function recapHtml(){
  const T = L.settings.teams;
  const pr = [...Array(T).keys()].map(t => SPORTS.map(sp => lineupOf(t, sp).fills.reduce((a, f) => a + (f.player ? L.val.proj(f.player) : 0), 0)));
  const benchV = [...Array(T).keys()].map(t => SPORTS.reduce((a, sp) => a + lineupOf(t, sp).bench.slice(0, 3).reduce((x, p) => x + Math.max(0, L.val.vorBench(p)), 0), 0));
  const score = pr.map((r, t) => r.reduce((a, b) => a + b, 0) + 0.25 * benchV[t]);
  const m = score.reduce((a, b) => a + b, 0) / T, sd = Math.sqrt(score.reduce((a, b) => a + (b - m) ** 2, 0) / T) || 1;
  const grade = z => z > 1.3 ? "A+" : z > 0.8 ? "A" : z > 0.4 ? "B+" : z > 0 ? "B" : z > -0.4 ? "C+" : z > -0.8 ? "C" : z > -1.3 ? "D+" : "D";
  const sportRank = (t, si) => 1 + [...Array(T).keys()].filter(o => pr[o][si] > pr[t][si]).length;
  const rows = [...Array(T).keys()].sort((a, b) => score[b] - score[a]).map(t => {
    const picks = L.st.picks.filter(x => x.slot === t && (x.kind || "player") === "player").map(x => ({ x, p: L.byId.get(x.id) })).filter(o => o.p && L.ovr.get(o.p.id));
    const diff = o => (o.x.n + 1) - L.ovr.get(o.p.id);            // picked later than his value rank = a steal
    const steal = picks.slice().sort((a, b) => diff(b) - diff(a))[0], reach = picks.slice().sort((a, b) => diff(a) - diff(b))[0];
    const ranks = SPORTS.map((sp, si) => sportRank(t, si)), best = ranks.indexOf(Math.min(...ranks)), worst = ranks.indexOf(Math.max(...ranks));
    return `<tr class="${t === L.me ? "me" : ""}"><td><b>${tname(t)}</b></td><td><span class="grade g${grade((score[t] - m) / sd)[0]}">${grade((score[t] - m) / sd)}</span></td>
      <td class="n">${f0(pr[t].reduce((a, b) => a + b, 0))}</td><td>${lgTag(SPORTS[best], `${SPORTS[best]} ${ord(ranks[best])}`)}</td><td>${lgTag(SPORTS[worst], `${SPORTS[worst]} ${ord(ranks[worst])}`)}</td>
      <td>${steal && diff(steal) > 0 ? `${plink(steal.p)} <span class="pos">pick ${steal.x.n + 1}, ranked ${L.ovr.get(steal.p.id)}</span>` : "–"}</td>
      <td>${reach && diff(reach) < 0 ? `${plink(reach.p)} <span class="pos">pick ${reach.x.n + 1}, ranked ${L.ovr.get(reach.p.id)}</span>` : "–"}</td></tr>`; }).join("");
  return `<div class="panel"><h2>Draft recap</h2>
    <div class="tw"><table><thead><tr><th>Team</th><th>Grade</th><th class="n">Proj. starters</th><th>Best sport</th><th>Weakest</th><th>Steal</th><th>Reach</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

/* ---------- ADP: where players go in real drafts and mocks on this site ---------- */
let ADP = null, adpP = null;
function loadAdp(){
  if (ADP) return Promise.resolve(ADP);
  if (!CFG.url) return Promise.resolve(ADP = new Map());
  return adpP || (adpP = rpc("adp_board").then(r => (ADP = new Map((r || []).map(x => [x.id, x])))).catch(() => (ADP = new Map())));
}
const appAdp = p => ADP && ADP.get(p.id);
function adpCell(p){ const a = appAdp(p); return a ? `<span title="Average pick in ${a.n} draft${a.n === 1 ? "" : "s"} on this site (12-team scale)">${f1(a.adp)}</span>` : p.adp ? `<span class="pos" title="ESPN ADP in his sport (no drafts on this site yet)">${f1(p.adp)}ᴱ</span>` : "–"; }
function sendMockAdp(){
  const m = M.list().find(x => x.id === L.id); if (!m || m.adpSent || !CFG.url) return;
  const mine = L.st.picks.filter(x => x.slot === L.me && !x.auto && (x.kind || "player") === "player").map(x => ({ id: x.id, n: x.n + 1, teams: L.settings.teams }));
  M.setFlag(L.id, "adpSent"); if (mine.length) rpc("adp_record", { p_picks: mine.slice(0, 80) }).catch(() => {});
}

/* ---------- one click handler for every player action ---------- */
document.addEventListener("click", e => {
  const t = e.target.closest("[data-pick],[data-coach],[data-q],[data-unq],[data-w],[data-unw],[data-coachtab],[data-close],[data-claim],[data-drop],[data-undrop],[data-trade],[data-card]");
  if (!t) { if (e.target === $("modal")) closeCard(); return; }
  const d = t.dataset;
  if (d.close !== undefined) return closeCard();
  if (d.pick) return draft(d.pick);
  if (d.claim) return openCard(d.claim, "claim");
  if (d.trade) return openTrade(L.owner.get(d.trade), d.trade);
  if (d.drop) return dropPlayer(d.drop);
  if (d.undrop) return undropPlayer(d.undrop);
  if (d.coach) return takeCoach(d.coach);
  if (d.coachtab){ boardSport = "C:" + d.coachtab; draftView = "players"; return renderDraft(); }
  if (d.q) return saveTeam({ p_queue: myQueue().concat([d.q]) }).then(() => toast("Added to your queue."));
  if (d.unq) return saveTeam({ p_queue: myQueue().filter(x => x !== d.unq) });
  if (d.w) return saveTeam({ p_watch: ((L.mine && L.mine.watch) || []).concat([d.w]) }).then(() => toast("Added to your watchlist."));
  if (d.unw) return saveTeam({ p_watch: ((L.mine && L.mine.watch) || []).filter(x => x !== d.unw) });
  if (d.card){ e.preventDefault(); return openCard(d.card); }
});
document.addEventListener("keydown", e => { if (e.key === "Escape") closeCard(); });

document.addEventListener("DOMContentLoaded", () => { applyTheme(ls.get("quadleague.theme", "auto")); $("theme").onclick = cycleTheme; go(); });
})();
