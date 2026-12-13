/* Shared by the jobs: database calls (secret key), the player pool with a league's
   prospects, and the draft/roster logic from engine.js. */
const fs = require("fs"), path = require("path");
const E = require("../engine.js"), C = require("../clock.js"), W = require("../weeks.js");
global.window = global.window || {};
eval(fs.readFileSync(path.join(__dirname, "../pool-data.js"), "utf8"));
const SNAP = window.QuadSnapshot, URL_ = process.env.SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_KEY;
const ready = () => !!(URL_ && KEY);
async function rpc(fn, args){
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST",
    headers: Object.assign({ "content-type": "application/json", "content-profile": "quad", "accept-profile": "quad", apikey: KEY }, /^eyJ/.test(KEY) ? { authorization: `Bearer ${KEY}` } : {}),
    body: JSON.stringify(args || {}) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && j.message) || `HTTP ${r.status}`);
  return j;
}
const models = new Map();
function leagueModel(lg){
  const key = lg.id + "|" + lg.writeins.length;
  if (models.has(key)) return models.get(key);
  const settings = Object.assign({ startWeek: 1, transactions: false }, lg.settings), pool = E.parseSnapshot(SNAP);
  E.prepareLeague(pool, SNAP);
  const next = sp => { const s = E.CALENDARS[settings.calendar].weeks[sp]; return s.length > 1 ? s[s.length - 1][0] : E.CALENDARS[settings.calendar].len + 1; };
  for (const w of lg.writeins) if (pool[w.sport] && !pool[w.sport].some(p => p.id === w.id))
    pool[w.sport].push(Object.assign({}, w, { pos: (w.pos || []).slice(), prospect: true, startWeek: w.startMode === "now" ? 0 : next(w.sport) }));
  E.prepareLeague(pool, SNAP);
  const coaches = E.SPORTS.flatMap(sp => E.coachesFrom(SNAP)[sp]), byId = new Map();
  for (const sp of E.SPORTS) for (const p of pool[sp]) byId.set(p.id, p); for (const c of coaches) byId.set(c.id, c);
  const all = E.SPORTS.flatMap(sp => pool[sp]).filter(p => E.hasK(settings) || !E.isK(p)), val = E.makeValuer(pool, settings);
  if (!settings.fmt && settings.coaches && !settings.coachMode) settings.coachEarned = true;     // shared leagues before formats: earned coach picks
  const m = { settings, pool, byId, all, coaches, clubs: SNAP.clubs || {}, val, sorted: all.slice().sort((a,b) => val.vor(b) - val.vor(a)), plan: E.draftPlan(settings, settings.seed),
    bound: { vor: val.vor, slack: 4 * 0.01 * Math.max(...all.map(p => val.proj(p))) }, scorer: E.botScorer(val, settings, settings.seed, 0, 0) };
  models.set(key, m); return m;
}
// Who is on the clock (mirrors ql_clock). "earned" coach picks are free picks outside the order;
// "after" coach picks are rounds of the order, so every pick counts.
const snakeCount = lg => lg.picks.filter(p => (p.kind || "player") === "player" || (E.coachMode(lg.settings) === "after" && p.kind !== "keeper")).length;
function clockOf(lg, M){ const np = snakeCount(lg); return np < M.plan.length ? M.plan[np] : null; }
// Draft fully over: every snake pick made and every earned coach pick taken (mirrors ql_done).
const draftDone = (lg, M) => !clockOf(lg, M) && !(lg.owed || []).length;
// Next coach pick due in each sport: the team that filled that lineup first.
const coachLine = lg => { const first = {}; for (const o of (lg.owed || []).slice().sort((a, b) => a.n - b.n)) if (!first[o.sport]) first[o.sport] = o; return Object.values(first); };
// Draft: the pick for the team on the clock. Queue first (if allowed), then best fit.
function choosePick(M, picks, queue, useBoard, sl){
  const taken = new Set(picks.map(p => p.id));
  const mine = picks.filter(p => p.slot === sl.t).map(p => M.byId.get(p.id)).filter(Boolean);
  const mainLeft = E.mainRounds(M.settings) - mine.filter(p => !p.coach && !(E.isK(p) && E.kRounds(M.settings))).length, st = E.rosterState(mine, M.settings);
  const coachSports = E.SPORTS.filter(sp => !mine.some(p => p.coach && p.sport === sp));
  const legal = p => p && !taken.has(p.id) && (sl.phase === "K" ? E.isK(p) : sl.phase === "C" ? (p.coach && (sl.sport ? p.sport === sl.sport : coachSports.includes(p.sport))) : E.canTake(p, st, M.settings, mainLeft));
  for (const id of queue || []){ const p = M.byId.get(id); if (legal(p)) return p; }
  if (!useBoard) return null;
  if (sl.phase !== "main") return E.chooseSpecial((sl.phase === "K" ? M.all : M.coaches).filter(p => !taken.has(p.id)), sl.phase, sl.sport, M.val, coachSports);
  return E.choosePick(M.sorted.filter(p => !taken.has(p.id)), mine, M.settings, mainLeft, M.scorer, M.bound);
}
// Players team `slot` holds at time t (not counting future arrivals).
const heldAt = (holdings, slot, t) => holdings.filter(h => h.slot === slot && (h.since === null || +new Date(h.since) <= t) && (h.until === null || +new Date(h.until) > t)).map(h => h.id);
module.exports = { E, C, W, SNAP, rpc, ready, leagueModel, choosePick, clockOf, draftDone, coachLine, snakeCount, heldAt };
