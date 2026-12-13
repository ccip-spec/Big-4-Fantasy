/* Quad League — rules engine.
   Deterministic: every score derives from (seed, playerId, week), so localStorage only
   ever holds settings + seed + pick lists, never stat tables. Players are real (see
   pool-data.js); there is no generated-player fallback. */

const SPORTS = ["NFL", "NBA", "NHL", "MLB"];

const SLOTS = {
  NFL: [["QB",1,["QB"]],["RB",2,["RB"]],["WR",3,["WR"]],["TE",1,["TE"]],
        ["FLEX",3,["RB","WR","TE"]]],
  NBA: [["PG",1,["PG"]],["SG",1,["SG"]],["SF",1,["SF"]],["PF",1,["PF"]],["C",1,["C"]],
        ["G",1,["PG","SG"]],["F",1,["SF","PF"]],["UTL",3,["PG","SG","SF","PF","C"]]],
  NHL: [["F",3,["C","LW","RW"]],["D",2,["D"]],
        ["UTL",3,["C","LW","RW","D"]],["G",2,["G"]]],
  MLB: [["INF",3,["C","1B","2B","3B","SS","DH"]],["OF",3,["OF"]],["P",4,["P"]]],
};
// Kickers package: a K slot replaces the third FLEX.
const NFL_WITH_K = [["QB",1,["QB"]],["RB",2,["RB"]],["WR",3,["WR"]],["TE",1,["TE"]],
                    ["FLEX",2,["RB","WR","TE"]],["K",1,["K"]]];
// Toggle: carve a dedicated catcher slot out of INF.
const MLB_WITH_C = [["C",1,["C"]],["INF",2,["1B","2B","3B","SS","DH"]],
                    ["OF",3,["OF"]],["P",4,["P"]]];
/* Lineup formats chosen at league creation (leagues with settings.fmt). Every format
   starts 10 per sport. Leagues created before formats existed (no settings.fmt) keep the
   SLOTS / kickers-package / catcher-slot rules above. */
const NBA_ALL = ["PG","SG","SF","PF","C"], NHL_F = ["C","LW","RW"], HIT = ["C","1B","2B","3B","SS","OF","DH"];
const FORMATS = {
  NFL: { k:    { sd: 0.93, label: "QB · RB×2 · WR×3 · TE · FLEX×2 · K", note: "FLEX: RB/WR/TE",
                 slots: [["QB",1,["QB"]],["RB",2,["RB"]],["WR",3,["WR"]],["TE",1,["TE"]],["FLEX",2,["RB","WR","TE"]],["K",1,["K"]]] },
         flex: { sd: 0.97, label: "QB · RB×2 · WR×3 · TE · FLEX×3", note: "FLEX: RB/WR/TE. No kickers.",
                 slots: [["QB",1,["QB"]],["RB",2,["RB"]],["WR",3,["WR"]],["TE",1,["TE"]],["FLEX",3,["RB","WR","TE"]]] } },
  NBA: { g3:   { sd: 1.085, label: "G×3 · F/C×3 · FLEX×4", note: "FLEX: any position",
                 slots: [["G",3,["PG","SG"]],["F/C",3,["SF","PF","C"]],["FLEX",4,NBA_ALL]] },
         g4:   { sd: 0.639, label: "G×4 · F×4 · C×2", note: "",
                 slots: [["G",4,["PG","SG"]],["F",4,["SF","PF"]],["C",2,["C"]]] } },
  NHL: { f6:   { sd: 0.811, label: "F×6 · D×3 · G", note: "F: C/LW/RW",
                 slots: [["F",6,NHL_F],["D",3,["D"]],["G",1,["G"]]] },
         f5:   { sd: 0.865, label: "F×5 · D×3 · G×2", note: "F: C/LW/RW",
                 slots: [["F",5,NHL_F],["D",3,["D"]],["G",2,["G"]]] },
         flex: { sd: 1.067, label: "F×3 · D×2 · G · FLEX×4", note: "FLEX: any skater, no goalies",
                 slots: [["F",3,NHL_F],["D",2,["D"]],["G",1,["G"]],["FLEX",4,["C","LW","RW","D"]]] } },
  MLB: { pos:  { sd: 1.098, label: "C · 1B · 2B · 3B · SS · OF×3 · P×2", note: "A DH can fill any hitter slot",
                 slots: [["C",1,["C","DH"]],["1B",1,["1B","DH"]],["2B",1,["2B","DH"]],["3B",1,["3B","DH"]],["SS",1,["SS","DH"]],["OF",3,["OF","DH"]],["P",2,["P"]]] },
         inf:  { sd: 1.488, label: "OF×3 · IF×4 · P×3", note: "IF: C/1B/2B/3B/SS; a DH counts as IF",
                 slots: [["OF",3,["OF"]],["IF",4,["C","1B","2B","3B","SS","DH"]],["P",3,["P"]]] } },
};
/* sd: each format's spread between teams relative to the older default lineups (measured on
   simulated 12-team calendar-year leagues, then tuned so each sport lands near 25%). Divisors scale by it so every sport still
   decides about a quarter of the title whatever lineups a league picks. */
const FMT_DEFAULT = { NFL: "k", NBA: "g3", NHL: "f6", MLB: "pos" };
const fmtOf = (settings, sp) => settings && settings.fmt ? (FORMATS[sp][settings.fmt[sp]] ? settings.fmt[sp] : FMT_DEFAULT[sp]) : null;
// Does this league start a kicker? (format leagues: the NFL format; older leagues: the kickers package)
const hasK = settings => settings && settings.fmt ? fmtOf(settings, "NFL") === "k" : !!(settings && settings.kickers);
// Older leagues only: kickers drafted in their own rounds after the main draft.
const kRounds = settings => !!(settings && !settings.fmt && settings.kickers);
/* Coach bonus: null (off), "earned" (a free pick the moment you fill a sport's lineup),
   "after" (after the main draft, a new random order snakes 4 rounds, one coach per sport),
   "rounds" (sandbox: one round per sport, each in its own random order). */
function coachMode(settings){
  if (!settings || !settings.coaches) return null;
  if (settings.coachMode) return settings.coachMode;
  return settings.coachEarned ? "earned" : "rounds";
}

/* Rosters: 10 starters per sport (40 total), plus ONE bench shared across all four
   sports (16, 18 or 20 spots, set at league creation).
   Optional packages, chosen at league creation:
   - Kickers: a K slot replaces the 3rd FLEX. Kickers are drafted after the main draft:
     a random order takes one kicker each, then the order reverses for a backup.
   - Coaches: after that, one coach per sport per team, each sport in its own random
     order (one pass). Coaches score bonuses from their club's season (BONUS.coach). */
const STARTERS = 10;
const BENCH_OPTIONS = [16, 18, 20], BENCH_DEFAULT = 18;
function required(sport, settings){ return STARTERS; }
const isK = p => p.sport === "NFL" && p.pos.includes("K");
// Live scoring weeks per calendar option. Option A is approximate: a calendar year
// catches winter/spring playoffs at the start and autumn openers at the end.
const CALENDARS = {
  C: { len: 52, label: "Seasonal Schedule · NFL to NFL · 52 wks",
       weeks: { NFL:[[1,23]], NHL:[[5,41]], NBA:[[7,41]], MLB:[[29,52]] } },
  B: { len: 61, label: "Seasonal Schedule · NFL to World Series · 61 wks",
       weeks: { NFL:[[1,23]], NHL:[[5,41]], NBA:[[7,41]], MLB:[[29,61]] } },
  A: { len: 53, label: "Full Year · Jan to Dec · 53 wks",
       weeks: { NFL:[[1,7],[36,52]], NHL:[[1,24],[41,53]],
                NBA:[[1,24],[43,53]], MLB:[[13,44]] } },
};
/* Real schedules (snapshot.sched): games per league week per club, per calendar, built
   from every club's published schedule (tools/fetch_schedules.py). When loaded, the
   calendar windows and playoff weeks above are replaced by ones derived from the real
   dates, and the simulator plays each club's actual games (byes, 4-game weeks, 2-game
   weeks) instead of a flat average. */
let SCHED = null;                      // {cal: {sport: [club -> Int16Array games per week (1-based)]}}
const AVG_GPW = { NFL: 17/18, NBA: 82/25, NHL: 82/27, MLB: 162/26.5 };   // used where no schedule exists
function loadCalendars(snap){
  if (!snap || !snap.calendars) return;
  for (const cal of Object.keys(snap.calendars)){
    const c = snap.calendars[cal];
    CALENDARS[cal].len = c.len; CALENDARS[cal].weeks = c.weeks; CALENDARS[cal].start = c.start;
    POST[cal] = {}; for (const sp of SPORTS) POST[cal][sp] = c.post[sp] || {};
  }
  SCHED = {};
  for (const cal of Object.keys(snap.sched)){
    SCHED[cal] = {};
    for (const sp of SPORTS) SCHED[cal][sp] = snap.sched[cal][sp].map(str => { const a = str.split(",").map(Number); a.unshift(0); return Int16Array.from(a); });
  }
}
// Today's week number in a calendar (1 if the calendar hasn't started; len+1 if it is over).
const CAL_START = { C: "2026-09-08", B: "2026-09-08", A: "2026-12-29" };   // Tuesdays
function weekOfDate(cal, date){
  const d0 = new Date((CALENDARS[cal].start || CAL_START[cal]) + "T12:00:00Z"), d = date || new Date();
  return Math.max(1, Math.min(CALENDARS[cal].len + 1, Math.floor((d - d0) / 864e5 / 7) + 1));
}
// Club games in a league week. Playoff weeks use the sport's average cadence.
function gamesFor(sport, club, week, cal){
  const pi = POST[cal] && POST[cal][sport] && POST[cal][sport][week];
  if (pi) return sport === "NFL" ? 1 : AVG_GPW[sport];
  if (!isLive(sport, week, cal)) return 0;
  const g = SCHED && SCHED[cal] && club !== undefined ? SCHED[cal][sport][club] : null;
  return g ? g[week] : AVG_GPW[sport];
}

/* ---------- postseason ----------
   Playoff weeks score only for players whose team is still alive -- the rule that a
   Super Bowl week pays only for the players you have on those two teams. Each entry
   is week: [teams still playing, round]. Weeks are approximate, anchored to each
   league's usual schedule; lock them to the real calendar before a live season. */
const TEAMS_IN = { NFL: 32, NBA: 30, NHL: 32, MLB: 30 };
const NFL_POST = (a) => ({ [a]:[12,"Wild Card"], [a+1]:[8,"Divisional"], [a+2]:[4,"Conference"],
                           [a+3]:[0,"Off week"], [a+4]:[2,"Super Bowl"] });
const HOOPS_POST = (a, fin) => ({ [a]:[16,"Round 1"], [a+1]:[16,"Round 1"], [a+2]:[16,"Round 1"],
  [a+3]:[8,"Round 2"], [a+4]:[8,"Round 2"], [a+5]:[4,"Conf. Finals"], [a+6]:[4,"Conf. Finals"],
  [a+7]:[2,fin], [a+8]:[2,fin], [a+9]:[2,fin] });
const MLB_POST = (a, wsWeeks) => { const o = { [a]:[12,"Wild Card"], [a+1]:[8,"Division Series"],
  [a+2]:[4,"LCS"], [a+3]:[4,"LCS"] }; for (let i = 0; i < wsWeeks; i++) o[a+4+i] = [2,"World Series"]; return o; };
const POST = {
  C: { NFL: NFL_POST(19), NBA: HOOPS_POST(32,"Finals"), NHL: HOOPS_POST(32,"Cup Final"), MLB: {} },
  B: { NFL: NFL_POST(19), NBA: HOOPS_POST(32,"Finals"), NHL: HOOPS_POST(32,"Cup Final"), MLB: MLB_POST(56,2) },
  A: { NFL: NFL_POST(3),  NBA: HOOPS_POST(15,"Finals"), NHL: HOOPS_POST(15,"Cup Final"), MLB: MLB_POST(40,1) },
};
function postInfo(sport, week, cal){ const r = POST[cal][sport][week]; return r ? { alive: r[0], round: r[1] } : null; }
/* A sport "scores" in a week when it is in its window AND somebody is playing. The
   NFL's week between the conference games and the Super Bowl is in the window but
   nobody plays, so it must not count toward live-sport bonuses. */
function scoringLive(sport, week, cal){
  if (!isLive(sport, week, cal)) return false;
  const pi = postInfo(sport, week, cal);
  return !pi || pi.alive > 0;
}
/* ---------- club strength and the playoff bracket ----------
   Each league draws one finishing order per sport, strongest-first, by adding random
   noise (Gumbel) to every club's strength: the top N make the playoffs, the top 2 meet
   in the final, the first is champion, the last three are the bottom 3. Strength is
   80% the club's real record (this season counted double, plus last full season,
   regressed toward .500)
   and 20% the strength of its players in the pool. Survivors of each round are nested. */
const PLAYOFF_N = { NFL: 14, NBA: 16, NHL: 16, MLB: 12 };
/* How sharply strength separates clubs. At 1.0 a 20-62 NBA team still made the
   playoffs 16% of the time; at 1.8 the best club's title odds are 15-22% and the worst
   club's playoff odds 0-5%, which is about what the real leagues look like. */
const STRENGTH_BETA = 1.8;
let STRENGTH = null;                  // {sport: [z by club index]}, set by prepareLeague
const _brackets = new Map(), _rankP = new Map();
function prepareLeague(pool, snap){
  loadCalendars(snap);
  STRENGTH = {}; _brackets.clear(); _rankP.clear(); _spells.clear();
  const REG = { NFL: 8, NBA: 20, NHL: 20, MLB: 60 }, TOPN = { NFL: 12, NBA: 8, NHL: 12, MLB: 14 };
  for (const sp of SPORTS){
    const clubs = (snap.clubs && snap.clubs[sp]) || [], n = TEAMS_IN[sp];
    const rec = new Array(n).fill(0.5), ros = new Array(n).fill(0);
    // this season so far (counted double: it is the current roster) + last full
    // season, regressed toward .500
    clubs.forEach((c, i) => {
      const w = 2 * ((c.w || 0) + 0.5 * ((c.ties || 0) + (c.otl || 0))) + (c.pw || 0) + 0.5 * ((c.pties || 0) + (c.potl || 0));
      const g = 2 * ((c.w || 0) + (c.l || 0) + (c.otl || 0) + (c.ties || 0)) + (c.pw || 0) + (c.pl || 0) + (c.potl || 0) + (c.pties || 0);
      rec[i] = (w + REG[sp] * 0.5) / (g + REG[sp]);
    });
    const by = Array.from({length: n}, () => []);
    for (const p of pool[sp]) if (p.teamIdx !== undefined && !p.prospect) by[p.teamIdx].push(weeklyValue(p));
    by.forEach((a, i) => { ros[i] = a.sort((x,y) => y - x).slice(0, TOPN[sp]).reduce((x,y) => x + y, 0); });
    const z = a => { const m = a.reduce((x,y)=>x+y,0)/a.length, sd = Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/a.length) || 1; return a.map(x => (x - m) / sd); };
    const zr = z(rec), zs = z(ros);
    // Records carry most of it; fantasy-roster strength is a weak proxy for winning.
    STRENGTH[sp] = zr.map((x, i) => 0.8 * x + 0.2 * zs[i]);
  }
}
function drawOrder(sport, rnd){
  const n = TEAMS_IN[sport], z = STRENGTH ? STRENGTH[sport] : null;
  return [...Array(n).keys()].map(i => [i, (z ? STRENGTH_BETA * z[i] : 0) - Math.log(-Math.log(rnd() || 1e-12))])
    .sort((a,b) => b[1] - a[1]).map(x => x[0]);
}
// This league's finishing order for a sport (strongest-first), fixed by the season seed.
function bracketOrder(sport, settings, seed){
  const sd = seed === undefined ? settings.seed : seed, key = sd + "|" + sport;
  let o = _brackets.get(key);
  if (!o){ if (_brackets.size > 4000) _brackets.clear(); o = drawOrder(sport, mulberry32(hash3(sd, strHash(sport), 31337))); _brackets.set(key, o); }
  return o;
}
function aliveTeams(sport, week, settings, seed){
  const info = postInfo(sport, week, settings.calendar); if (!info) return null;
  return new Set(bracketOrder(sport, settings, seed).slice(0, info.alive));
}
// P(club finishes in the top k), from 4000 simulated orders. rankP(sport)[club][k].
function rankP(sport){
  if (_rankP.has(sport)) return _rankP.get(sport);
  const n = TEAMS_IN[sport], cnt = Array.from({length: n}, () => new Float64Array(n + 1)), rnd = mulberry32(hash3(7, strHash(sport), 99)), N = 4000;
  for (let s = 0; s < N; s++) drawOrder(sport, rnd).forEach((t, r) => { cnt[t][r + 1]++; });
  const out = cnt.map(c => { const a = new Float64Array(n + 1); for (let k = 1; k <= n; k++) a[k] = a[k-1] + c[k] / N; return a; });
  _rankP.set(sport, out); return out;
}
/* Each player's real club (ESPN's current team), as an index into the snapshot's team
   list. Which clubs make the playoffs and how far they go is simulated per league;
   the rule -- only players on surviving clubs score -- is the real one. */
function teamOf(p){ return p.teamIdx !== undefined ? p.teamIdx : strHash(String(p.id) + "#club") % TEAMS_IN[p.sport]; }

/* Snapshot line: sport|positions|ppg|gpw|twoWay|name|team|espnId|injury
   injury = "status~returnDate~missedShare" when the player is Out / IR / long IL. */
function parseSnapshot(snap){
  const code = { F:"NFL", B:"NBA", H:"NHL", M:"MLB" }, out = { NFL:[], NBA:[], NHL:[], MLB:[] };
  for (const ln of snap.raw.split("\n")){
    const [c, pos, ppg, gpw, two, name, team, espn, inj, av, h, adp, age] = ln.split("|");
    const sp = code[c]; if (!sp || !name) continue;
    const idx = snap.teams && team ? snap.teams[sp].indexOf(team) : -1;   // teams[sp] = clubs[sp] abbreviations, same order
    out[sp].push({ id: `${sp}:${name}`, sport: sp, name, pos: pos.split("/"), ppg: +ppg, gpw: +gpw,
                   twoWay: two === "1", team: team || "", espn: espn || "", teamIdx: idx >= 0 ? idx : undefined,
                   inj: inj ? (([status, ret, missed, note]) => ({ status, ret: ret || "", missed: +missed || 0, note: note || "" }))(inj.split("~")) : null,
                   av: av !== undefined ? +av : undefined, h: h !== undefined ? +h : undefined, adp: adp ? +adp : null, age: age ? +age : null });
  }
  return out;
}

/* Week-to-week scatter around each real player's rate (coefficient of variation of a
   week's points). Only the scatter is modelled; rates and availability are real. */
/* Game-to-game scatter of a player's fantasy points (coefficient of variation),
   measured on real ESPN game logs of the top players in each group (tools/fetch_gamelogs.py,
   2025-26 / 2026 seasons): NBA 0.29, NHL skaters 0.67, goalies 0.83, MLB hitters 0.93,
   starting pitchers 0.61, NFL QB 0.39 / RB 0.54 / WR 0.58 / TE 0.58. A week of n
   appearances scatters by cv / sqrt(n), which reproduces the measured weekly numbers
   (NBA 0.18, NHL 0.38, MLB hitters 0.38). */
const SCALE = { NFL: { cv:0.55 }, NBA: { cv:0.29 }, NHL: { cv:0.67 }, MLB: { cv:0.93 } };
const NFL_CV = { QB:0.39, RB:0.54, WR:0.58, TE:0.58, K:0.45 };
const NHL_G = { cv:0.83 }, MLB_P = { cv:0.61 };

/* ---------- deterministic randomness ---------- */
function mulberry32(a){
  return function(){
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function strHash(s){
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function hash3(a,b,c){
  let h = 2166136261 >>> 0;
  for (const v of [a,b,c]) { h ^= v; h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function gauss(rnd){                    // Box-Muller
  let u = 0, v = 0;
  while (u === 0) u = rnd();
  while (v === 0) v = rnd();
  return Math.sqrt(-2*Math.log(u)) * Math.cos(2*Math.PI*v);
}

/* ---------- injuries in the simulation ----------
   Each player sits out in SPELLS, not a smooth average: a two-state chain per season
   (healthy / out) whose long-run out share is 1 - h (h = his measured health) and
   whose spells last SPELL weeks on average. Deterministic from (seed, player), so the
   same league replays identically. Expected games stay equal to his measured rate. */
const SPELL = { NFL: 2.0, NBA: 2.5, NHL: 2.5, MLB: 3.0 }, MAX_OUT = 0.6;
const _spells = new Map();
function outWeeks(p, seed){
  const key = seed + "|" + p.id;
  let o = _spells.get(key);
  if (o === undefined){
    if (_spells.size > 60000) _spells.clear();
    const q = Math.min(MAX_OUT, 1 - (p.h === undefined ? 1 : p.h));
    if (q <= 0.001) o = null;
    else {
      const rnd = mulberry32(hash3(seed ^ 0x51ED270B, p._h !== undefined ? p._h : (p._h = strHash(String(p.id))), 777));
      const b = 1 / SPELL[p.sport], a = q * b / (1 - q);        // in->out, out->in
      o = new Uint8Array(64); let out = rnd() < q;
      for (let w = 1; w < 64; w++){ o[w] = out ? 1 : 0; out = out ? rnd() >= b : rnd() < a; }
    }
    _spells.set(key, o);
  }
  return o;
}
/* Weekly raw fantasy points for a real player, regenerated from (seed, player, week)
   so localStorage never holds a stat table. His club's real games that week x his
   appearance rate when healthy (av/h) x his real per-game rate, with week-to-week
   scatter; null when his club doesn't play, or he is in an injury spell. */
function weeklyScore(p, week, seed, settings){
  const key = p._h !== undefined ? p._h : (p._h = strHash(String(p.id)));
  const cal = (settings && settings.calendar) || "C";
  const g = gamesFor(p.sport, p.teamIdx, week, cal);
  if (g <= 0) return null;
  const o = outWeeks(p, seed); if (o && o[week]) return null;
  const rnd = mulberry32(hash3(seed ^ 0x9E3779B9, key, week));
  const sc = scaleFor(p);
  const h = p.h === undefined ? 1 : Math.max(p.h, 0.05), av = p.av === undefined ? p.gpw / AVG_GPW[p.sport] : p.av;
  if (p.sport === "NFL"){
    // one game a week when healthy; av/h is his share of club games (a backup RB ~1)
    if (rnd() > Math.min(1, av / h)) return null;
    return Math.max(0, p.ppg + p.ppg * sc.cv * gauss(rnd));
  }
  const n = Math.max(1, Math.min(1, av / h) * g), base = p.ppg * Math.min(1, av / h) * g;
  return Math.max(0, base + base * (sc.cv / Math.sqrt(n)) * gauss(rnd));
}

function scaleFor(p){
  if (p.sport === "MLB" && p.pos.includes("P") && !p.twoWay) return MLB_P;
  if (p.sport === "NHL" && p.pos.includes("G")) return NHL_G;
  if (p.sport === "NFL") return { cv: NFL_CV[p.pos[0]] || SCALE.NFL.cv };
  return SCALE[p.sport];
}
/* Expected points in a week. This — not points per game — is what a draft board has
   to rank on: an ace's 25 points a start is worth ~30 a week, a hitter's 11 a game is
   worth ~70. Rank on per-game rate and every MLB board opens with six pitchers. */
function weeklyValue(p){ return p.ppg * p.gpw; }

/* ---------- lineup matcher ---------- */
function slotTable(sport, settings){
  const f = fmtOf(settings, sport); if (f) return FORMATS[sport][f].slots;
  if (sport === "MLB" && settings.catcherSlot) return MLB_WITH_C;
  if (sport === "NFL" && settings.kickers) return NFL_WITH_K;
  return SLOTS[sport];
}
function expandSlots(sport, settings){
  const out = [];
  for (const [name, count, elig] of slotTable(sport, settings))
    for (let i = 0; i < count; i++) out.push({ name, elig });
  return out;
}

/* Hungarian (Jonker-Volgenant). rows = slots, cols = players, rows <= cols.
   Greedy "fill the scarcest slot first" is wrong the moment a player carries dual
   eligibility, and in best ball nobody would ever notice the stranded points. */
function hungarian(cost, n, m){
  const INF = Infinity;
  const u = new Float64Array(n+1), v = new Float64Array(m+1);
  const p = new Int32Array(m+1), way = new Int32Array(m+1);
  for (let i = 1; i <= n; i++){
    p[0] = i; let j0 = 0;
    const minv = new Float64Array(m+1).fill(INF);
    const used = new Uint8Array(m+1);
    do {
      used[j0] = 1;
      const i0 = p[j0]; let delta = INF, j1 = -1;
      for (let j = 1; j <= m; j++) if (!used[j]){
        const cur = cost[i0-1][j-1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++){
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
        else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const res = new Int32Array(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j] > 0) res[p[j]-1] = j - 1;
  return res;
}

const BLOCK = 1e7;
/* Returns {total, fills:[{slot, player, pts}]} for one sport in one week. */
function fillWeek(roster, sport, week, seed, settings){
  const pool = [], alive = aliveTeams(sport, week, settings, seed);
  for (const p of roster){
    if (p.sport !== sport) continue;
    if (alive && !alive.has(teamOf(p))) continue;         // eliminated / not in the playoffs
    if (p.startWeek && week < p.startWeek) continue;      // prospect who hasn't reached his league yet
    const pts = weeklyScore(p, week, seed, settings);
    if (pts !== null) pool.push({ p, pts });
  }
  const slots = expandSlots(sport, settings);
  if (!pool.length) return { total: 0, fills: slots.map(s => ({ slot: s.name, player: null, pts: 0 })) };

  const n = slots.length, m = pool.length;
  if (m < n){                      // pad with dummy players so rows <= cols
    while (pool.length < n) pool.push({ p: null, pts: 0 });
  }
  const M = pool.length;
  const cost = [];
  for (let i = 0; i < n; i++){
    const row = new Float64Array(M).fill(BLOCK);
    for (let j = 0; j < M; j++){
      const c = pool[j];
      if (c.p && c.p.pos.some(x => slots[i].elig.includes(x))) row[j] = -c.pts;
    }
    cost.push(row);
  }
  const asg = hungarian(cost, n, M);
  let total = 0; const fills = [];
  for (let i = 0; i < n; i++){
    const j = asg[i];
    const ok = j >= 0 && cost[i][j] < BLOCK/2;
    if (ok) total += -cost[i][j];
    fills.push({ slot: slots[i].name, player: ok ? pool[j].p : null, pts: ok ? -cost[i][j] : 0 });
  }
  return { total, fills };
}

/* Best-ball lineup from known points (real scoring): entries [{p, pts, pos?}] for one sport
   (pos overrides p.pos for that week: a two-way player who didn't pitch has no P).
   Same exact solver as fillWeek. Returns {total, fills:[{slot, player, pts}]}. */
function lineupFrom(entries, sport, settings){
  const slots = expandSlots(sport, settings), pool = entries.filter(e => e.pts > 0).slice();
  if (!pool.length) return { total: 0, fills: slots.map(s => ({ slot: s.name, player: null, pts: 0 })) };
  while (pool.length < slots.length) pool.push({ p: null, pts: 0 });
  const n = slots.length, M = pool.length, cost = [];
  for (let i = 0; i < n; i++){
    const row = new Float64Array(M).fill(BLOCK);
    for (let j = 0; j < M; j++){ const c = pool[j]; if (c.p && (c.pos || c.p.pos).some(x => slots[i].elig.includes(x))) row[j] = -c.pts; }
    cost.push(row);
  }
  const asg = hungarian(cost, n, M); let total = 0; const fills = [];
  for (let i = 0; i < n; i++){ const j = asg[i], ok = j >= 0 && cost[i][j] < BLOCK / 2; if (ok) total += -cost[i][j];
    fills.push({ slot: slots[i].name, player: ok ? pool[j].p : null, pts: ok ? -cost[i][j] : 0 }); }
  return { total, fills };
}
function weekRange(sport, cal){
  const spans = CALENDARS[cal].weeks[sport], out = [];
  for (const [a,b] of spans) for (let w = a; w <= b; w++) out.push(w);
  return out;
}
function isLive(sport, week, cal){
  return CALENDARS[cal].weeks[sport].some(([a,b]) => week >= a && week <= b);
}
function annualRaw(roster, sport, seed, settings){
  let t = 0;
  for (const w of weekRange(sport, settings.calendar))
    t += fillWeek(roster, sport, w, seed, settings).total;
  return t;
}

/* ---------- draft ---------- */
function needMap(sport, settings){
  const need = new Map();
  for (const [ ,count, elig] of slotTable(sport, settings)){
    const k = elig.slice().sort().join("|");
    need.set(k, (need.get(k) || 0) + count);
  }
  return need;
}
function consume(need, p){
  const keys = [...need.keys()].sort((a,b) => a.split("|").length - b.split("|").length);
  for (const k of keys){
    if (need.get(k) > 0 && p.pos.some(x => k.split("|").includes(x))){
      need.set(k, need.get(k) - 1); return;
    }
  }
}

/* ---------- draft intelligence ----------
   Ranking on raw points per week makes every drafter hoard quarterbacks: five of
   the top ten NFL players by raw points are QBs, but a lineup starts one. What a
   pick is worth is its value OVER REPLACEMENT -- how much better he is than the
   best player at his position still on the wire once every league starting slot
   is filled. */
function replacementLevels(pool, sport, settings){
  const T = settings.teams;
  const slots = slotTable(sport, settings).map(([ , count, elig]) => ({ elig, cap: count * T }))
    .sort((a,b) => a.elig.length - b.elig.length);         // most restrictive slot first
  const players = pool[sport].slice().sort((a,b) => weeklyValue(b) - weeklyValue(a));
  const repl = {};
  for (const p of players){
    const s = slots.find(x => x.cap > 0 && p.pos.some(q => x.elig.includes(q)));
    if (s){ s.cap--; continue; }
    for (const q of p.pos) if (repl[q] === undefined) repl[q] = weeklyValue(p);
  }
  return repl;
}
function vorOf(p, repl){
  return weeklyValue(p) - Math.min(...p.pos.map(q => repl[q] === undefined ? 0 : repl[q]));
}
/* Most players a sensible best-ball drafter carries at a position: every slot he can
   fill, plus half again (at least one) for byes, injuries and off weeks. Stops a
   bench full of backup quarterbacks. */
function depthCap(sport, pos, settings){
  let n = 0;
  for (const [ , count, elig] of slotTable(sport, settings)) if (elig.includes(pos)) n += count;
  return n + Math.max(1, Math.ceil(n / 2));
}
/* ---------- one combined draft ----------
   Every team drafts all four sports in ONE snake draft: 10 starters per sport, the
   second kicker, and the shared bench, in any order it likes. To rank a quarterback
   against a starting pitcher the board needs one currency: projected SEASON league
   points, and value over replacement in those points.

   projection = points per week (real rate x real availability x the sport's multiplier)
                x the weeks his league plays inside this league's calendar, counting a
                playoff week as the chance his club is still alive (12 of 32 NFL clubs in
                the Wild Card round, 2 in the Super Bowl ...).
   VOR        = projection - what the replacement player at his position would score over
                the same season. This is the number that says who goes #1 overall. */
function effWeeks(sport, settings, start = 1, club){
  const cal = settings.calendar || "C"; let e = 0;
  const rp = club !== undefined ? rankP(sport)[club] : null;
  for (const w of weekRange(sport, cal)){
    if (w < start || !scoringLive(sport, w, cal)) continue;
    const pi = postInfo(sport, w, cal);
    e += !pi ? 1 : rp ? rp[pi.alive] : pi.alive / TEAMS_IN[sport];
  }
  return e;
}
// Expected CLUB games in the league year for a player: his club's real schedule, with
// each playoff week counted at the chance his club is still alive.
function expGames(sport, settings, start = 1, club){
  const cal = settings.calendar || "C"; let e = 0;
  const rp = club !== undefined ? rankP(sport)[club] : null;
  for (const w of weekRange(sport, cal)){
    if (w < start || !scoringLive(sport, w, cal)) continue;
    const pi = postInfo(sport, w, cal);
    const g = gamesFor(sport, club, w, cal);
    e += g * (!pi ? 1 : rp ? rp[pi.alive] : pi.alive / TEAMS_IN[sport]);
  }
  return e;
}
/* ---------- league types ----------
   redraft: the league ends with the league year. keepers: each team keeps up to N players and
   drafts the rest again. dynasty: rosters carry over, rookies arrive by a rookie draft or by FAAB.
   Age curves (production relative to peak, by sport and position): before the peak window a player
   gains `up` a year, after it he loses `down` a year. Keeper value looks 3 years out blended with
   this year; dynasty blends a 3-year and a 5-year look. */
const LTYPES = ["redraft", "keepers", "dynasty"];
const ltype = s => (s && LTYPES.includes(s.ltype)) ? s.ltype : "redraft";
const AGE = { NFL: { QB: [26, 33, .05, .08], RB: [22, 26, .03, .15], WR: [24, 29, .06, .10], TE: [25, 30, .08, .10], K: [24, 38, .02, .03] },
  NBA: { _: [24, 30, .08, .07] }, NHL: { _: [24, 29, .10, .07], G: [27, 33, .06, .07] }, MLB: { _: [26, 31, .07, .07], P: [26, 31, .05, .08] } };
function ageRel(p, k){
  if (!p.age) return 1;
  const c = AGE[p.sport][p.pos.find(q => AGE[p.sport][q]) || "_"] || AGE[p.sport]._ || [25, 30, .05, .08];
  const lvl = a => a < c[0] ? Math.pow(1 - c[2], c[0] - a) : a > c[1] ? Math.pow(1 - c[3], a - c[1]) : 1;
  return lvl(p.age + k) / lvl(p.age);
}
const ageAvg = (p, H) => { let t = 0; for (let k = 0; k < H; k++) t += ageRel(p, k); return t / H; };
function ageMult(p, settings){
  const t = ltype(settings); if (t === "redraft" || p.coach) return 1;
  return t === "keepers" ? (1 + ageAvg(p, 3)) / 2 : (ageAvg(p, 3) + ageAvg(p, 5)) / 2;
}
function makeValuer(pool, settings){
  const repl = {}, ew = {}, cache = new Map();
  const s0 = settings.startWeek || 1;
  // bench replacement: the level at the END of the draft (starters + the shared bench)
  const replB = {}, deep = { ...settings, teams: Math.ceil(settings.teams * (1 + (settings.bench || BENCH_DEFAULT) / (STARTERS * 4))) };
  for (const sp of SPORTS){ repl[sp] = replacementLevels(pool, sp, settings); replB[sp] = replacementLevels(pool, sp, deep); ew[sp] = effWeeks(sp, settings, s0); }
  const weekly = p => weeklyValue(p) * multFor(p.sport, settings);
  // per-game rate x share of club games he appears in x his club's expected games
  const perGame = p => p.ppg * (p.av === undefined ? p.gpw / AVG_GPW[p.sport] : p.av);
  const proj = p => {
    let v = cache.get(p.id);
    if (v === undefined){
      v = perGame(p) * expGames(p.sport, settings, Math.max(s0, p.startWeek || 1), p.teamIdx) * multFor(p.sport, settings);
      cache.set(p.id, v);
    }
    return v;
  };
  // replacement's season = his weekly rate x the sport's average weeks (any club)
  const replWeekly = p => Math.min(...p.pos.map(q => repl[p.sport][q] === undefined ? 0 : repl[p.sport][q])) * multFor(p.sport, settings);
  // keeper / dynasty leagues: what he's worth over the next few years (age curve), not just this one
  const am = p => ageMult(p, settings), aged = (p, v) => v > 0 ? v * am(p) : v;
  const vor = p => aged(p, proj(p) - replWeekly(p) * ew[p.sport]);
  const vorBench = p => aged(p, proj(p) - Math.min(...p.pos.map(q => replB[p.sport][q] === undefined ? 0 : replB[p.sport][q])) * multFor(p.sport, settings) * ew[p.sport]);
  // expected games in this league year, for display: games/week x weeks his club plays
  const games = p => (p.av === undefined ? p.gpw / AVG_GPW[p.sport] : p.av) * expGames(p.sport, settings, Math.max(s0, p.startWeek || 1), p.teamIdx);
  return { weekly, proj, vor, vorBench, repl, ew, games, perGame };
}
/* A team's needs across all four sports, for the MAIN draft. Open starting slots come
   from a maximum matching of the roster onto the slots, so a dual-eligible player (a DH,
   a G/F) never blocks a slot another player could only fill. In older leagues with the
   kickers package, kickers come later in their own rounds, so K never counts here. */
function matchSlots(posLists, slots){
  const owner = new Int16Array(slots.length).fill(-1);
  const fits = (i, s) => posLists[i].some(q => slots[s].elig.includes(q));
  const aug = (i, seen) => { for (let s = 0; s < slots.length; s++){ if (seen[s] || !fits(i, s)) continue; seen[s] = 1;
    if (owner[s] < 0 || aug(owner[s], seen)){ owner[s] = i; return true; } } return false; };
  let size = 0; for (let i = 0; i < posLists.length; i++) if (aug(i, new Uint8Array(slots.length))) size++;
  return { owner, size, posLists, slots };
}
function rosterState(mine, settings){
  const need = {}, count = {}, n = {}, m = {}, lists = {}; let k = 0;
  const skipK = kRounds(settings);
  for (const sp of SPORTS) lists[sp] = [];
  for (const p of mine){
    if (p.coach) continue;
    if (isK(p) && skipK){ k++; continue; }
    if (isK(p)) k++;
    lists[p.sport].push(p.pos); n[p.sport] = (n[p.sport] || 0) + 1;
    for (const q of p.pos) count[p.sport + ":" + q] = (count[p.sport + ":" + q] || 0) + 1;
  }
  let open = 0;
  for (const sp of SPORTS){
    const slots = expandSlots(sp, settings).filter(x => !(skipK && x.name === "K"));
    m[sp] = matchSlots(lists[sp], slots);
    need[sp] = new Map();
    slots.forEach((x, i) => { if (m[sp].owner[i] < 0){ const key = x.elig.slice().sort().join("|"); need[sp].set(key, (need[sp].get(key) || 0) + 1); } });
    open += slots.length - m[sp].size;
  }
  // bench minimum per sport (settings.benchMin): those bench spots must be filled too
  const bm = benchMinOf(settings), short = {}; let req = open;
  if (bm) for (const sp of SPORTS){ short[sp] = Math.max(0, bm - ((n[sp] || 0) - m[sp].size)); req += short[sp]; }
  return { need, count, n, k, open, required: req, short, m };
}
/* Bench limit per sport (settings.benchCap, 0 = none): stops a bench of nothing but one sport. */
const benchOf = (sp, st) => (st.n[sp] || 0) - (st.m && st.m[sp] ? st.m[sp].size : 0);
const benchCapOf = settings => settings && settings.benchCap ? Math.max(+settings.benchCap, Math.ceil((settings.bench || BENCH_DEFAULT) / 4)) : 0;
// Bench minimum per sport (settings.benchMin, 0 = none): every team carries at least this many bench players in each sport.
const benchMinOf = settings => settings && settings.benchMin ? Math.min(+settings.benchMin, Math.floor((settings.bench || BENCH_DEFAULT) / 4)) : 0;
const benchFull = (sp, st, settings) => { const c = benchCapOf(settings); return c > 0 && benchOf(sp, st) >= c; };
// Does p fill an open STARTING slot? (would adding him grow the matching)
function startsFor(p, st){
  const M = st.m && st.m[p.sport];
  if (!M) return [...st.need[p.sport].entries()].some(([key, n]) => n > 0 && p.pos.some(x => key.split("|").includes(x)));
  if (M.size >= M.slots.length) return false;
  const owner = Int16Array.from(M.owner), lists = M.posLists.concat([p.pos]), i0 = lists.length - 1;
  const fits = (i, s) => lists[i].some(q => M.slots[s].elig.includes(q));
  const aug = (i, seen) => { for (let s = 0; s < M.slots.length; s++){ if (seen[s] || !fits(i, s)) continue; seen[s] = 1;
    if (owner[s] < 0 || aug(owner[s], seen)){ owner[s] = i; return true; } } return false; };
  return aug(i0, new Uint8Array(M.slots.length));
}
// Open starting slots per sport, as display labels (["NHL G", "MLB C"]).
function openSlots(st, settings){
  const out = [];
  for (const sp of SPORTS){ const M = st.m && st.m[sp]; if (!M) continue; M.slots.forEach((x, i) => { if (M.owner[i] < 0) out.push({ sport: sp, slot: x.name, elig: x.elig }); }); }
  return out;
}
function fillsRequired(p, st, settings){ return startsFor(p, st) || !!(st.short && st.short[p.sport] > 0); }
// Main draft: no kickers, no coaches, and the team must still be able to fill every slot.
function canTake(p, st, settings, picksLeft){
  if (p.coach || (isK(p) && (kRounds(settings) || !hasK(settings)))) return false;
  const starts = startsFor(p, st);
  if (!starts && benchFull(p.sport, st, settings)) return false;
  return st.required - (fillsRequired(p, st, settings) ? 1 : 0) <= picksLeft - 1;
}
/* A bench player only scores in weeks a starter doesn't, so he is worth a fraction of
   his VOR. Football (byes, injuries) and hockey (goalie starts, 3 UTL) use a bench far
   more than basketball and baseball (measured marginal value of a bench spot, per
   sport). Past the depth cap he is worth nothing. */
const BENCH_FACTOR = { NFL: 0.5, NBA: 0.25, NHL: 0.5, MLB: 0.25 };
/* Measured share of a bench player's projection that actually reaches the lineup, by
   how many bench players that sport already has (1st, 2nd, ... 8th+), from simulated
   seasons with real schedules and injuries. */
const BENCH_CURVE = { NFL: [.6,.75,.65,.55,.5,.4,.37,.3,.25], NBA: [.85,.67,.52,.38,.3,.28,.27,.25,.25],
                      NHL: [.77,.55,.43,.39,.33,.31,.29,.29,.28], MLB: [.47,.4,.37,.37,.37,.37,.37,.35,.34] };
function fitValue(p, st, valuer, settings){
  if (startsFor(p, st)) return valuer.vor(p);
  if (p.pos.every(q => (st.count[p.sport + ":" + q] || 0) >= depthCap(p.sport, q, settings))) return valuer.vor(p) - 1e6;
  // bench: value over the END-of-draft replacement, so a bench pick is never "least
  // negative x smallest factor" (which quietly fills a bench with one sport)
  const d = Math.min(8, Math.max(0, (st.n[p.sport] || 0) - STARTERS));
  return valuer.vorBench(p) * BENCH_CURVE[p.sport][d];
}
/* One pick for a drafter. avail: everyone still on the board (all sports). mine: his
   roster. score(p, st): how he values p. When every remaining pick is needed for an
   open starting slot (or the 2nd kicker), only those players are considered. */
function choosePick(avail, mine, settings, picksLeft, score, bound){
  /* bound (optional): {vor, slack} with avail sorted by vor descending. No player can
     score above max(vor, 0) + slack, so the scan stops once that falls below the best. */
  const st = rosterState(mine, settings), must = st.required >= picksLeft;
  let b = null, bv = -Infinity;
  for (const p of avail){
    if (bound && Math.max(bound.vor(p), 0) + bound.slack < bv) break;
    if (!canTake(p, st, settings, picksLeft) || (must && !fillsRequired(p, st, settings))) continue;
    const v = score(p, st); if (v > bv){ bv = v; b = p; }
  }
  return b;
}
/* Does adding p fill the last open starting slot of his sport (kickers aside)? Returns the
   sport, else null. Used for earned coach picks. */
function completesLineup(mine, p, settings){
  if (!p || p.coach || (isK(p) && kRounds(settings))) return null;
  const open = st => { const M = st.m[p.sport]; return M.slots.length - M.size; };
  return open(rosterState(mine, settings)) > 0 && open(rosterState(mine.concat([p]), settings)) === 0 ? p.sport : null;
}
// Main-draft rounds: every starting slot (except K in older kickers-package leagues), plus the bench.
const mainRounds = settings => STARTERS * 4 - (kRounds(settings) ? 1 : 0) + (settings.bench || BENCH_DEFAULT);
// Rounds shown to people: main rounds, kicker rounds (older leagues) and the 4 coach picks.
const roundsFor = settings => mainRounds(settings) + (kRounds(settings) ? 2 : 0) + (settings.coaches ? 4 : 0);
/* The whole pick order: [{t, phase, sport?, round}]. Main rounds snake. Kicker rounds:
   a random order for the first kicker, reversed for the backup. Coach rounds: one per
   sport, each in its own random order, once through. */
function shuffleTeams(T, rnd){ const a = [...Array(T).keys()]; for (let i = T - 1; i > 0; i--){ const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
/* Next-season drafts (settings.kept / settings.pickOwners): each team drafts only what its keepers
   leave open (mainRounds - kept[t]), snaking until everyone is full. A traded pick ("r:t" -> slot:
   team t's r-th pick) is made by its new owner; a team that ends up with more picks than open spots
   gives up its own latest ones, which go to the teams that traded picks away, so every roster still
   fills exactly. */
function keeperMain(settings, M){
  const T = settings.teams, kept = settings.kept || [], ord = Array.isArray(settings.order) && settings.order.length === T ? settings.order : [...Array(T).keys()];
  const need = t => Math.max(0, M - (+kept[t] || 0)), total = [...Array(T).keys()].reduce((a, t) => a + need(t), 0), got = new Array(T).fill(0), main = [];
  for (let r = 0; main.length < total; r++) for (const pos of (r % 2 === 0 ? [...Array(T).keys()] : [...Array(T).keys()].reverse())){
    const t = ord[pos]; if (got[t] < need(t)) main.push({ t, phase: "main", round: r, orig: t, k: got[t]++ }); }
  const po = settings.pickOwners || {};
  for (const x of main){ const o = po[(x.k + 1) + ":" + x.orig]; if (o !== undefined && +o >= 0 && +o < T) x.t = +o; }
  const cnt = new Array(T).fill(0); main.forEach(x => cnt[x.t]++);
  const spare = [];
  for (let t = 0; t < T; t++) for (let i = main.length - 1; i >= 0 && cnt[t] > need(t); i--) if (main[i].t === t && main[i].orig === t){ spare.push(i); cnt[t]--; }
  spare.sort((a, b) => a - b);
  for (let t = 0; t < T; t++) while (cnt[t] < need(t) && spare.length){ main[spare.shift()].t = t; cnt[t]++; }
  return main.map(({ t, round }) => ({ t, phase: "main", round, fixed: true }));
}
function draftPlan(settings, seed){
  const T = settings.teams, M = mainRounds(settings), keep = settings.kept || settings.pickOwners;
  const plan = keep ? keeperMain(settings, M) : []; let round = keep ? (plan.length ? plan[plan.length - 1].round + 1 : 0) : 0;
  if (!keep) for (let r = 0; r < M; r++, round++) for (const t of (r % 2 === 0 ? [...Array(T).keys()] : [...Array(T).keys()].reverse())) plan.push({ t, phase: "main", round });
  if (kRounds(settings)){
    const o = shuffleTeams(T, mulberry32(hash3(seed, 911, 1)));
    o.forEach(t => plan.push({ t, phase: "K", round })); round++;
    o.slice().reverse().forEach(t => plan.push({ t, phase: "K", round })); round++;
  }
  // "earned": no coach rounds; a team earns a free coach pick the moment it fills a sport's lineup
  const cm = coachMode(settings);
  if (cm === "rounds") for (const sp of SPORTS){
    shuffleTeams(T, mulberry32(hash3(seed, strHash(sp), 2))).forEach(t => plan.push({ t, phase: "C", sport: sp, round })); round++;
  }
  // "after": a new random order snakes 4 rounds; each team takes one coach per sport, any sport order
  if (cm === "after"){
    const o = shuffleTeams(T, mulberry32(hash3(seed, 4242, 3)));
    for (let r = 0; r < 4; r++, round++) (r % 2 === 0 ? o : o.slice().reverse()).forEach(t => plan.push({ t, phase: "C", sport: null, round }));
  }
  // commissioner's draft order: settings.order[i] = the team that picks i-th in round 1
  const ord = settings.order;
  if (Array.isArray(ord) && ord.length === T) for (const x of plan) if (!x.fixed) x.t = ord[x.t];
  for (const x of plan) delete x.fixed;
  return plan;
}
/* Coaches: one per club, scoring from the club's finish (BONUS.coach). */
function coachesFrom(snap){
  const out = {};
  for (const sp of SPORTS) out[sp] = ((snap.clubs && snap.clubs[sp]) || []).map((c, i) => ({
    id: `${sp}:coach:${c.abbr}`, sport: sp, name: c.coach || `${c.name} ${sp === "MLB" ? "manager" : "coach"} (name not listed)`, pos: ["HC"], team: c.abbr,
    club: c.name, teamIdx: i, coach: true, ppg: 0, gpw: 0, record: c }));
  return out;
}
// When a coach is paid: the week that sport's title is decided inside this calendar
// (its last playoff week). A calendar with no playoff for the sport (NFL-to-NFL has
// no MLB postseason) pays at the end of the sport's window on the simulated bracket.
function coachPayWeek(sport, cal){
  const post = Object.keys((POST[cal] && POST[cal][sport]) || {}).map(Number);
  return post.length ? Math.max(...post) : Math.max(...weekRange(sport, cal));
}
// A coach's result: from his club's place in this league's finishing order.
function coachResult(sport, club, settings, seed){
  const r = bracketOrder(sport, settings, seed).indexOf(club), n = TEAMS_IN[sport], B = BONUS.coach;
  const made = r < PLAYOFF_N[sport], fin = r < 2, won = r === 0, bot = r >= n - 3;
  const pts = (made ? B.playoffs : B.miss) + (fin ? B.final : 0) + (won ? B.title : 0) + (bot ? B.bottom3 : 0);
  return { pts, made, fin, won, bot, rank: r + 1 };
}
function coachEV(c){
  const p = rankP(c.sport)[c.teamIdx], n = TEAMS_IN[c.sport], B = BONUS.coach, pm = p[PLAYOFF_N[c.sport]];
  return pm * B.playoffs + (1 - pm) * B.miss + p[2] * B.final + p[1] * B.title + (1 - p[n - 3]) * B.bottom3;
}
// Kicker rounds: best kicker by projection. Coach rounds: best expected coach bonus.
function chooseSpecial(avail, phase, sport, valuer, sports){
  // sport null (coach rounds after the draft): any sport in `sports` (the ones this team has no coach for yet)
  let b = null, bv = -Infinity;
  for (const p of avail){
    if (phase === "K" ? !isK(p) : !(p.coach && (sport ? p.sport === sport : (!sports || sports.includes(p.sport))))) continue;
    const v = phase === "K" ? valuer.proj(p) : coachEV(p);
    if (v > bv){ bv = v; b = p; }
  }
  return b;
}
/* A drafter's valuation: fit value plus a fixed personal opinion (noise), so bots
   disagree. In one combined draft, players from four sports sit close together in
   value, so opinion reorders the board fast: at 3% of projection a team drafting on
   exact value won 40% of leagues against 11 bots. At 1%, with measured game-log scatter
   and injuries, a team drafting on exact value finishes about where a CPU does. */
const BOT_NOISE = 0.01;
function botScorer(valuer, settings, seed, team, noise){
  const cache = new Map();
  return (p, st) => {
    let n = cache.get(p.id);
    if (n === undefined){
      n = noise ? Math.abs(valuer.proj(p)) * BOT_NOISE * noise * gauss(mulberry32(hash3(seed, strHash(String(p.id)), 5000 + team))) : 0;
      cache.set(p.id, n);
    }
    return fitValue(p, st, valuer, settings) + n;
  };
}
/* Full draft for a simulated league (balance checks, audits): main snake, then the
   kicker and coach rounds if those packages are on. coaches: list from coachesFrom(). */
function draftLeague(pool, settings, seed, noiseOf = () => 1, coaches = []){
  const T = settings.teams, valuer = makeValuer(pool, settings), plan = draftPlan(settings, seed), M = mainRounds(settings);
  const all = SPORTS.flatMap(sp => pool[sp]).sort((a,b) => valuer.vor(b) - valuer.vor(a));
  const bound = { vor: valuer.vor, slack: 4 * BOT_NOISE * Math.max(...all.map(p => valuer.proj(p))) * Math.max(1, ...Array.from({length: T}, (_, t) => noiseOf(t))) };
  const scorers = Array.from({length: T}, (_, t) => botScorer(valuer, settings, seed, t, noiseOf(t)));
  const teams = Array.from({length: T}, () => []), taken = new Set(), made = new Array(T).fill(0);
  for (const slot of plan){
    const t = slot.t; let pk;
    if (slot.phase === "main"){ pk = choosePick(all.filter(p => !taken.has(p.id)), teams[t], settings, M - made[t], scorers[t], bound); made[t]++; }
    else pk = chooseSpecial((slot.phase === "K" ? all : coaches).filter(p => !taken.has(p.id)), slot.phase, slot.sport, valuer, SPORTS.filter(sp => !teams[t].some(x => x.coach && x.sport === sp)));
    if (!pk) continue;
    taken.add(pk.id); teams[t].push(pk);
  }
  return teams;
}

/* Older spread-based weights (each sport's gap between teams equalised). League points no longer
   use them -- see EQUAL / multFor below -- but the balance tools still read them. */
const DIVISOR = {
  C: { NFL: 1, NBA: 12.2, NHL: 3.57, MLB: 2.24 },
  A: { NFL: 1, NBA: 11.5, NHL: 3.47, MLB: 2.46 },
  B: { NFL: 1, NBA: 11.8, NHL: 3.58, MLB: 2.62 },
};
/* Kickers package: a K slot (a low-spread position) replaces a FLEX, which narrows
   football's spread, so the other three divisors rise 8% to keep football at a quarter. */
const KICKER_DIV = 1.08;
function divisorFor(sport, settings){
  const d = DIVISOR[settings.calendar || "C"][sport];
  if (settings && settings.fmt){
    if (sport === "NFL") return d;
    return +(d * FORMATS[sport][fmtOf(settings, sport)].sd / FORMATS.NFL[fmtOf(settings, "NFL")].sd).toFixed(2);
  }
  return sport !== "NFL" && hasK(settings) ? +(d * KICKER_DIV).toFixed(2) : d;
}
/* League points: equal share. Each sport is weighted so an average team's season total is the
   same in all four, so each sport makes up about a quarter of all points scored. EQUAL holds an
   average team's season lineup total in each sport's own scoring (native points), by calendar and
   lineup format ("_" = leagues from before formats; "_kc" = with the kickers / catcher options),
   measured by replaying the last 12 months of real weekly box scores on simulated 4-, 8- and 12-team
   drafts (scripts/calibrate.js). Hockey keeps its own values (x1); the others are scaled to match it.
   ptScale = what one standard football point is worth in league points (bonuses scale with it). */
const EQUAL = {"A":{"NFL":{"k":2256,"flex":2262,"_":2245,"_kc":2277},"NBA":{"g3":27465,"g4":26686,"_":27349,"_kc":27602},"NHL":{"f6":8947,"f5":8603,"flex":9112,"_":8982,"_kc":8889},"MLB":{"pos":12490,"inf":12275,"_":11310,"_kc":11020}},"C":{"NFL":{"k":2533,"flex":2555,"_":2521,"_kc":2535},"NBA":{"g3":30123,"g4":29491,"_":30100,"_kc":30380},"NHL":{"f6":9519,"f5":9239,"flex":9654,"_":9517,"_kc":9552},"MLB":{"pos":10754,"inf":10459,"_":9691,"_kc":9349}},"B":{"NFL":{"k":2513,"flex":2564,"_":2557,"_kc":2535},"NBA":{"g3":30328,"g4":29493,"_":29927,"_kc":29928},"NHL":{"f6":9466,"f5":9018,"flex":9530,"_":9422,"_kc":9597},"MLB":{"pos":12566,"inf":12308,"_":11311,"_kc":11017}}};
const eqKey = (sp, s) => { const f = fmtOf(s, sp); if (f) return f; if (sp === "NFL") return s && s.kickers ? "_kc" : "_"; if (sp === "MLB") return s && s.catcherSlot ? "_kc" : "_"; return "_"; };
/* Impact weights: equal point totals still let football and basketball decide most titles and put
   football stars far above everyone (an elite RB beat replacement by ~1.6x what a baseball star did).
   These tilt each sport so every sport decides about a quarter of the title AND the top players line
   up across sports (fit on last year's real weeks, simulated 10-team drafts; scripts/calibrate.js).
   Cost: baseball ends up with the most total points. settings.balance === "points" turns them off. */
const IMPACT = { NFL: 0.71, NBA: 0.78, NHL: 1, MLB: 1.55 };
function equalMult(sport, settings){ const s = settings || {}, T = EQUAL[s.calendar] || EQUAL.C; return T.NHL[eqKey("NHL", s)] / T[sport][eqKey(sport, s)]; }
function multFor(sport, settings){ return equalMult(sport, settings) * (settings && settings.balance === "points" ? 1 : IMPACT[sport]); }
const ptScale = settings => equalMult("NFL", settings);
const bonusFor = settings => { const k = ptScale(settings), r = x => Math.round(x * k);
  return { podium: BONUS.podium.map(r), weeklyPerSport: Math.round(BONUS.weeklyPerSport * k * 10) / 10, allFour: r(BONUS.allFour),
           coach: Object.fromEntries(Object.entries(BONUS.coach).map(([a, x]) => [a, r(x)])) }; };
function equalize(raw, sport, settings){ return raw * multFor(sport, settings); }

/* Native values actually applied by the loader. Only lines that ESPN's season feed
   can supply are listed -- anything not scored is not shown as if it were. */
const NATIVE = {
  NFL: [["Passing yard",0.04],["Passing TD",4],["Interception",-1],
        ["Rushing / receiving yard",0.1],["Rushing / receiving TD",6],["Reception",1],
        ["2-point conversion",2],["FG 0-39 yds",3],["FG 40-49 yds",4],["FG 50+ yds",5],
        ["Extra point",1],["Missed FG or XP",-1],["Fumble lost",-2]],
  NBA: [["Point",1],["3-pointer made (bonus)",0.5],["Rebound",1.25],["Assist",1.5],
        ["Steal",2],["Block",2],["Turnover",-0.5],["Double-double",1.5],["Triple-double",3]],
  NHL: [["Goal",8.5],["Assist",5],["Shot on goal",1.5],
        ["Goalie win",6],["Save",0.7],["Goal against",-3.5],["Shutout",4],["OT loss",2]],
  MLB: [["Single",3],["Double",5],["Triple",8],["Home run",10],["Run",2],["RBI",2],
        ["Walk",2],["Stolen base",5],
        ["Inning pitched",2.25],["Strikeout (pitcher)",2],["Win",4],["Save",5],["Hold",2],["Earned run",-2],
        ["Hit allowed",-0.6],["Walk allowed",-0.6]],
};
/* Fantasy points for one ESPN game-log line (shared by the scoring job, the research job and
   the site's game logs). v: stat name -> value as ESPN prints it. */
const _num = x => { const v = parseFloat(x); return isFinite(v) ? v : 0; };
const _part = (x, i) => _num(String(x || "").split("-")[i]);
let _V = null;
// Fantasy points for one game line, by stat group. Only lines the draft projections also use.
function gamePoints(sport, group, v){
  const V = _V || (_V = Object.fromEntries(SPORTS.map(sp => [sp, Object.fromEntries(NATIVE[sp])])));
  const g = k => _num(v[k]);
  if (sport === "NBA"){
    const pts = g("points"), reb = g("totalRebounds"), ast = g("assists"), stl = g("steals"), blk = g("blocks");
    const dd = [pts, reb, ast, stl, blk].filter(x => x >= 10).length, n = V.NBA;
    return pts * n["Point"] + _part(v["threePointFieldGoalsMade-threePointFieldGoalsAttempted"], 0) * n["3-pointer made (bonus)"] + reb * n["Rebound"] + ast * n["Assist"]
      + stl * n["Steal"] + blk * n["Block"] + g("turnovers") * n["Turnover"] + (dd >= 2 ? n["Double-double"] : 0) + (dd >= 3 ? n["Triple-double"] : 0);
  }
  if (sport === "NHL"){
    const n = V.NHL;
    if (group === "G"){
      return g("wins") * n["Goalie win"] + g("saves") * n["Save"] + g("goalsAgainst") * n["Goal against"] + g("shutouts") * n["Shutout"] + g("overtimeLosses") * n["OT loss"];
    }
    return g("goals") * n["Goal"] + g("assists") * n["Assist"] + g("shotsTotal") * n["Shot on goal"];
  }
  if (sport === "MLB"){
    const n = V.MLB;
    if (group === "P"){
      const ip = g("innings"), outs = Math.trunc(ip) * 3 + Math.round((ip - Math.trunc(ip)) * 10), sbh = v["saves-blownSaves-holds"];
      return outs * n["Inning pitched"] / 3 + g("strikeouts") * n["Strikeout (pitcher)"] + _part(v["wins-losses"], 0) * n["Win"] + _part(sbh, 0) * n["Save"] + _part(sbh, 2) * n["Hold"]
        + g("earnedRuns") * n["Earned run"] + g("hits") * n["Hit allowed"] + g("walks") * n["Walk allowed"];
    }
    const h = g("hits"), d = g("doubles"), t = g("triples"), hr = g("homeRuns");
    return (h - d - t - hr) * n["Single"] + d * n["Double"] + t * n["Triple"] + hr * n["Home run"] + g("runs") * n["Run"] + g("RBIs") * n["RBI"] + g("walks") * n["Walk"] + g("stolenBases") * n["Stolen base"];
  }
  // NFL
  const n = V.NFL;
  if (group === "K"){
    const fg = k => _part(v[k], 0), att = k => _part(v[k], 1);
    const short = fg("fieldGoalsMade1_19-fieldGoalAttempts1_19") + fg("fieldGoalsMade20_29-fieldGoalAttempts20_29") + fg("fieldGoalsMade30_39-fieldGoalAttempts30_39");
    const made = _part(v["fieldGoalsMade-fieldGoalAttempts"], 0), miss = _part(v["fieldGoalsMade-fieldGoalAttempts"], 1) - made + att("extraPointsMade-extraPointAttempts") - fg("extraPointsMade-extraPointAttempts");
    return short * n["FG 0-39 yds"] + fg("fieldGoalsMade40_49-fieldGoalAttempts40_49") * n["FG 40-49 yds"] + fg("fieldGoalsMade50-fieldGoalAttempts50") * n["FG 50+ yds"]
      + fg("extraPointsMade-extraPointAttempts") * n["Extra point"] + miss * n["Missed FG or XP"];
  }
  return g("passingYards") * n["Passing yard"] + g("passingTouchdowns") * n["Passing TD"] + g("interceptions") * n["Interception"]
    + (g("rushingYards") + g("receivingYards")) * n["Rushing / receiving yard"] + (g("rushingTouchdowns") + g("receivingTouchdowns")) * n["Rushing / receiving TD"]
    + g("receptions") * n["Reception"] + g("fumblesLost") * n["Fumble lost"];
}
const NOT_SCORED = {
  NFL: "100/300-yard game bonuses need game logs, which ESPN's season feed doesn't have, so the sandbox can't score them.",
  NBA: "",
  NHL: "Blocked shots and shorthanded points aren't in ESPN's season feed.",
  MLB: "Hit-by-pitch and caught stealing aren't in ESPN's season feed. Ohtani is listed at P and scores his hitting and pitching lines together.",
};
function scoringTable(sport, settings){
  const m = multFor(sport, settings);
  return NATIVE[sport].map(([label, v]) => [label, +(v * m).toFixed(3)]);
}

/* Bonuses, sized by the audit against the title race. Podium per sport is paid when
   that sport's season ends; the weekly high score pays per live sport so a
   four-sport week is worth more than a baseball-only one. Podium was 1000/500/250;
   once bots drafted on value over replacement, teams finished closer together and
   that size reached ~8% of standings variance, so it was cut to 800/400/200 (same
   4:2:1 shape). On the football scale (all points ~11x smaller) that is 75/35/20.
   About 1.5% of variance; changes the champion in 7-14% of leagues: worth chasing,
   never enough to override a full season. */
const BONUS = { podium: [75, 35, 20], weeklyPerSport: 2.5, allFour: 25,
  // Coaches package: paid in the week that sport's championship is decided.
  coach: { playoffs: 10, final: 15, title: 25, miss: -5, bottom3: -10 } };

/* All-four bonus: +25 to every team that scores in all four sports in a week when
   all four are live. Only the calendar-year option (A) has such weeks: 43 (MLB LCS)
   and 44 (World Series). In the audit ~70% of teams hit it in a qualifying week; the
   ones that miss have no MLB player on a club still alive. */
function allFourWeeks(settings){
  const cal = CALENDARS[settings.calendar || "C"], out = [];
  for (let w = 1; w <= cal.len; w++) if (SPORTS.every(s => scoringLive(s, w, settings.calendar || "C"))) out.push(w);
  return out;
}

/* Balance check: share of within-league spread each sport contributes under the
   published multipliers, averaged over n simulated leagues. */
function balanceLeague(pool, settings, L){
  /* One simulated league: each sport's within-league variance of season league
     points. Draft noise, weekly luck and the playoff bracket all vary with L. */
  const T = settings.teams, teams = draftLeague(pool, settings, hash3(settings.seed, 900 + L, 77));
  const out = {};
  for (const sport of SPORTS){
    const x = teams.map(tm => equalize(annualRaw(tm, sport, 11000 + L, settings), sport, settings));
    const m = x.reduce((a,b)=>a+b,0) / T;
    out[sport] = x.reduce((a,b)=>a+(b-m)*(b-m),0) / T;
  }
  return out;
}
function balanceCheck(pool, settings, n){
  const v = {}; SPORTS.forEach(s => v[s] = 0);
  for (let L = 0; L < n; L++){ const r = balanceLeague(pool, settings, L); SPORTS.forEach(s => v[s] += r[s]); }
  const tot = SPORTS.reduce((a,s)=>a+v[s],0), out = {};
  SPORTS.forEach(s => out[s] = 100 * v[s] / tot);
  return out;
}

/* Export explicitly. Top-level `const` in a classic script lives in the global
   lexical environment and is NOT a property of window, so another script reading
   `window.SPORTS` would get undefined. Hang one namespace object instead. */
const QuadEngine = {
  LTYPES, ltype, ageMult, benchOf, benchFull, benchCapOf, benchMinOf, SPORTS, SLOTS, MLB_WITH_C, NFL_WITH_K, FORMATS, FMT_DEFAULT, fmtOf, hasK, kRounds, coachMode, openSlots, matchSlots, STARTERS, BENCH_OPTIONS, BENCH_DEFAULT, required, isK, CALENDARS, SCALE, DIVISOR, divisorFor,
  mulberry32, hash3, strHash, gauss, weeklyScore, slotTable, expandSlots,
  hungarian, fillWeek, lineupFrom, weekRange, isLive, annualRaw, needMap,
  consume, equalize, weeklyValue, scaleFor,
  PLAYOFF_N, prepareLeague, bracketOrder, rankP, mainRounds, draftPlan, coachesFrom, coachResult, coachEV, chooseSpecial, coachPayWeek,
  replacementLevels, vorOf, depthCap, choosePick, botScorer, draftLeague, scoringLive,
  effWeeks, expGames, gamesFor, loadCalendars, weekOfDate, outWeeks, AVG_GPW, makeValuer, rosterState, startsFor, fillsRequired, canTake, fitValue, roundsFor, completesLineup, BENCH_FACTOR,
  gamePoints, multFor, equalMult, IMPACT, EQUAL, ptScale, bonusFor, NATIVE, POST, postInfo, aliveTeams, teamOf, parseSnapshot, TEAMS_IN, NOT_SCORED, scoringTable, BONUS, allFourWeeks, balanceCheck, balanceLeague,
};
if (typeof window !== "undefined") window.QuadEngine = QuadEngine;
if (typeof module !== "undefined") module.exports = QuadEngine;
