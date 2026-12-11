/* Research data for the Players tab and player cards: every pool player's real games
   from ESPN game logs, scored with the league's standard values (engine NATIVE, same as
   weekly scoring), totalled four ways:
     S2025 / S2026  seasons that START in that year (NFL 2025 = Sep 2025-Feb 2026,
                    NBA/NHL 2025-26, MLB 2025), regular season + playoffs
     C2025 / C2026  calendar years: every game played Jan 1-Dec 31
   plus the counting stats behind them. Points are native (NFL scale); the site divides
   by the league's sport divisor. Writes research-data.js, plus weekly-data.js: each player's
   native points per week for the last 70 weeks (week key = whole weeks since Tue 1970-01-06,
   so NFL weeks run Tue-Mon and the others Mon-Sun with the same key), used for player
   points-per-week and for replaying last year in a league before its own year starts. Run weekly with refresh.py.

   node scripts/research.js            (all pool players; ~4,000 requests, a few minutes)
   node scripts/research.js 40         (first 40 per sport, for a quick test) */
const fs = require("fs"), path = require("path");
const E = require("../engine.js"), W = require("../weeks.js");
const { gamePoints } = require("./score.js");
global.window = global.window || {};
eval(fs.readFileSync(path.join(__dirname, "../pool-data.js"), "utf8"));
const SNAP = window.QuadSnapshot, LIMIT = +process.argv[2] || 0;
const PATH = { NFL: "football/nfl", NBA: "basketball/nba", NHL: "hockey/nhl", MLB: "baseball/mlb" };
const URL = (sp, id, season, cat) => `https://site.web.api.espn.com/apis/common/v3/sports/${PATH[sp]}/athletes/${id}/gamelog?season=${season}${cat ? "&category=" + cat : ""}`;
const num = x => { const v = parseFloat(x); return isFinite(v) ? v : 0; };
const part = (x, i) => num(String(x || "").split("-")[i]);
const today = W.etDate(Date.now()), Y = +today.slice(0, 4);
const PERIODS = [`S${Y - 1}`, `S${Y}`, `C${Y - 1}`, `C${Y}`];

// ESPN season labels to fetch so both years are covered, by sport
const LABELS = { NFL: [Y - 2, Y - 1, Y], NBA: [Y - 1, Y, Y + 1], NHL: [Y - 1, Y, Y + 1], MLB: [Y - 1, Y] };
const startYear = (sp, label) => sp === "NBA" || sp === "NHL" ? label - 1 : label;

// Counting stats kept per group (short keys; the site labels them).
function statLine(sp, group, v){
  const g = k => num(v[k]);
  if (sp === "NBA") return { pts: g("points"), reb: g("totalRebounds"), ast: g("assists"), stl: g("steals"), blk: g("blocks"), tpm: part(v["threePointFieldGoalsMade-threePointFieldGoalsAttempted"], 0), to: g("turnovers") };
  if (sp === "NHL") return group === "G" ? { w: g("wins"), sv: g("saves"), ga: g("goalsAgainst"), so: g("shutouts") }
    : { g: g("goals"), a: g("assists"), sog: g("shotsTotal") };
  if (sp === "MLB"){
    if (group === "P"){ const ip = g("innings"), sbh = v["saves-blownSaves-holds"];
      return { outs: Math.trunc(ip) * 3 + Math.round((ip - Math.trunc(ip)) * 10), k: g("strikeouts"), w: part(v["wins-losses"], 0), sv: part(sbh, 0), hld: part(sbh, 2), er: g("earnedRuns"), ha: g("hits"), bba: g("walks") }; }
    return { ab: g("atBats"), h: g("hits"), hr: g("homeRuns"), r: g("runs"), rbi: g("RBIs"), sb: g("stolenBases"), bb: g("walks") };
  }
  if (group === "K") return { fgm: part(v["fieldGoalsMade-fieldGoalAttempts"], 0), fga: part(v["fieldGoalsMade-fieldGoalAttempts"], 1), xpm: part(v["extraPointsMade-extraPointAttempts"], 0) };
  return { pyd: g("passingYards"), ptd: g("passingTouchdowns"), int: g("interceptions"), ryd: g("rushingYards"), rtd: g("rushingTouchdowns"),
           rec: g("receptions"), recyd: g("receivingYards"), rectd: g("receivingTouchdowns") };
}
async function fetchLog(sp, id, season, cat){
  for (let i = 0; i < 3; i++){
    try { const r = await fetch(URL(sp, id, season, cat), { headers: { "user-agent": "quad-league-research" } }); if (r.status === 404) return null; if (r.ok) return await r.json(); }
    catch(e){}
    await new Promise(r => setTimeout(r, 700 * (i + 1)));
  }
  return null;
}
async function player(p){
  const groups = p.sport === "MLB" ? (p.pos.includes("P") ? (p.twoWay ? [["P", "pitching"], ["H", null]] : [["P", "pitching"]]) : [["H", null]])
    : p.sport === "NHL" ? [[p.pos.includes("G") ? "G" : "S", null]] : p.sport === "NFL" ? [[p.pos.includes("K") ? "K" : "O", null]] : [["X", null]];
  const out = {}, seen = new Set(), wk = {};
  for (const per of PERIODS) out[per] = { pts: 0, gp: 0, st: {}, days: new Set() };
  for (const label of LABELS[p.sport]) for (const [group, cat] of groups){
    const d = await fetchLog(p.sport, p.espn, label, cat); if (!d || !d.names) continue;
    for (const st of d.seasonTypes || []){
      if (/pre.?season|all.?star/i.test(st.displayName || "")) continue;
      for (const c of st.categories || []) for (const e of c.events || []){
        const k = e.eventId + group; if (seen.has(k)) continue; seen.add(k);
        const meta = (d.events || {})[e.eventId] || {}; if (!meta.gameDate) continue;
        const v = {}; d.names.forEach((nm, i) => v[nm] = e.stats[i]);
        const date = W.etDate(Date.parse(meta.gameDate)), pts = gamePoints(p.sport, group, v, meta), line = statLine(p.sport, group, v);
        const dn = Math.floor(Date.parse(date + "T00:00:00Z") / 864e5), key = Math.floor((dn - (p.sport === "NFL" ? 5 : 4)) / 7) + (p.sport === "NFL" ? 0 : 0);
        if (key >= WK0) wk[key] = (wk[key] || 0) + pts;
        for (const per of [`S${startYear(p.sport, label)}`, `C${date.slice(0, 4)}`]){
          const o = out[per]; if (!o) continue;
          o.pts += pts; o.days.add(date);
          for (const [kk, x] of Object.entries(line)) o.st[kk] = (o.st[kk] || 0) + x;
        }
      }
    }
  }
  // games played = days with a game (a two-way player's pitching + hitting line is one game)
  const res = {};
  for (const per of PERIODS){ const o = out[per]; if (!o.days.size) continue;
    res[per] = [Math.round(o.pts * 10) / 10, o.days.size, Object.fromEntries(Object.entries(o.st).filter(([, x]) => x).map(([k, x]) => [k, Math.round(x * 10) / 10]))]; }
  const ks = Object.keys(wk).map(Number).sort((a, b) => a - b);
  if (ks.length) WEEKLY[p.id] = [ks[0]].concat(Array.from({ length: ks[ks.length - 1] - ks[0] + 1 }, (_, i) => Math.round((wk[ks[0] + i] || 0) * 10) / 10));
  return res;
}
const WEEKLY = {}, WK0 = Math.floor((Math.floor(Date.now() / 864e5) - 5) / 7) - 70;
async function main(){
  const pool = E.parseSnapshot(SNAP);
  let list = E.SPORTS.flatMap(sp => (LIMIT ? pool[sp].slice(0, LIMIT) : pool[sp]).filter(p => p.espn));
  const P = {}; let done = 0; const t0 = Date.now();
  const q = list.slice();
  await Promise.all(Array.from({ length: 12 }, async () => { while (q.length){ const p = q.shift(); try { const r = await player(p); if (Object.keys(r).length) P[p.id] = r; } catch(e){} if (++done % 200 === 0) console.log(`${done}/${list.length} players, ${Math.round((Date.now() - t0) / 1000)}s`); } }));
  const label = { [`S${Y - 1}`]: `${Y - 1} season`, [`S${Y}`]: `${Y} season`, [`C${Y - 1}`]: `${Y - 1} calendar year`, [`C${Y}`]: `${Y} calendar year (to date)` };
  const data = { asOf: today, periods: PERIODS, labels: label,
    note: "Seasons that start in that year (NFL Sep-Feb, NBA/NHL Oct-Jun, MLB Mar-Oct), regular season plus playoffs. Calendar years count every game played Jan 1-Dec 31.",
    p: P };
  fs.writeFileSync(path.join(__dirname, "../research-data.js"), "/* Real game logs scored with league values. Built by scripts/research.js. */\nwindow.QuadResearch = " + JSON.stringify(data) + ";\n");
  fs.writeFileSync(path.join(__dirname, "../weekly-data.js"), "/* Native points per week (key = weeks since Tue 1970-01-06): id -> [firstKey, pts...]. Built by scripts/research.js. */\nwindow.QuadWeekly = " + JSON.stringify({ asOf: today, w: WEEKLY }) + ";\n");
  console.log(`research-data.js: ${Object.keys(P).length} players in ${Math.round((Date.now() - t0) / 1000)}s; weekly-data.js: ${Object.keys(WEEKLY).length}`);
}
main().catch(e => { console.error(e); process.exit(1); });
