/* Weekly scoring job (daily). Real stats from ESPN game logs, scored with the league's
   standard values (engine NATIVE), bucketed into league weeks by Eastern game date:
   NBA/NHL/MLB Monday-Sunday, NFL Tuesday-Monday. A player counts for a team in a
   sport-week only if the team held him the whole week. Each team's best-ball lineup is
   solved exactly from those points, then divided by the sport's divisor. Weeks still in
   progress are written as not final and recomputed on the next run. */
const { E, W, rpc, ready } = require("./lib.js");
const PATH = { NFL: "football/nfl", NBA: "basketball/nba", NHL: "hockey/nhl", MLB: "baseball/mlb" };
const URL = (sp, id, season, cat) => `https://site.web.api.espn.com/apis/common/v3/sports/${PATH[sp]}/athletes/${id}/gamelog?season=${season}${cat ? "&category=" + cat : ""}`;
const num = x => { const v = parseFloat(x); return isFinite(v) ? v : 0; };
const part = (x, i) => num(String(x || "").split("-")[i]);
const V = Object.fromEntries(E.SPORTS.map(sp => [sp, Object.fromEntries(E.NATIVE[sp])]));

// Fantasy points for one game line, by stat group. Only lines the draft projections also use.
function gamePoints(sport, group, v, meta){
  const g = k => num(v[k]);
  if (sport === "NBA"){
    const pts = g("points"), reb = g("totalRebounds"), ast = g("assists"), stl = g("steals"), blk = g("blocks");
    const dd = [pts, reb, ast, stl, blk].filter(x => x >= 10).length, n = V.NBA;
    return pts * n["Point"] + part(v["threePointFieldGoalsMade-threePointFieldGoalsAttempted"], 0) * n["3-pointer made (bonus)"] + reb * n["Rebound"] + ast * n["Assist"]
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
      return outs * n["Inning pitched"] / 3 + g("strikeouts") * n["Strikeout (pitcher)"] + part(v["wins-losses"], 0) * n["Win"] + part(sbh, 0) * n["Save"] + part(sbh, 2) * n["Hold"]
        + g("earnedRuns") * n["Earned run"] + g("hits") * n["Hit allowed"] + g("walks") * n["Walk allowed"];
    }
    const h = g("hits"), d = g("doubles"), t = g("triples"), hr = g("homeRuns");
    return (h - d - t - hr) * n["Single"] + d * n["Double"] + t * n["Triple"] + hr * n["Home run"] + g("runs") * n["Run"] + g("RBIs") * n["RBI"] + g("walks") * n["Walk"] + g("stolenBases") * n["Stolen base"];
  }
  // NFL
  const n = V.NFL;
  if (group === "K"){
    const fg = k => part(v[k], 0), att = k => part(v[k], 1);
    const short = fg("fieldGoalsMade1_19-fieldGoalAttempts1_19") + fg("fieldGoalsMade20_29-fieldGoalAttempts20_29") + fg("fieldGoalsMade30_39-fieldGoalAttempts30_39");
    const made = part(v["fieldGoalsMade-fieldGoalAttempts"], 0), miss = part(v["fieldGoalsMade-fieldGoalAttempts"], 1) - made + att("extraPointsMade-extraPointAttempts") - fg("extraPointsMade-extraPointAttempts");
    return short * n["FG 0-39 yds"] + fg("fieldGoalsMade40_49-fieldGoalAttempts40_49") * n["FG 40-49 yds"] + fg("fieldGoalsMade50-fieldGoalAttempts50") * n["FG 50+ yds"]
      + fg("extraPointsMade-extraPointAttempts") * n["Extra point"] + miss * n["Missed FG or XP"];
  }
  return g("passingYards") * n["Passing yard"] + g("passingTouchdowns") * n["Passing TD"] + g("interceptions") * n["Interception"]
    + (g("rushingYards") + g("receivingYards")) * n["Rushing / receiving yard"] + (g("rushingTouchdowns") + g("receivingTouchdowns")) * n["Rushing / receiving TD"]
    + g("receptions") * n["Reception"] + g("fumblesLost") * n["Fumble lost"];
}
// ESPN season label for a game date: NFL 2026 = Sep 2026-Feb 2027; NBA/NHL 2027 = Oct 2026-Jun 2027.
function seasonOf(sport, ds){
  const y = +ds.slice(0, 4), m = +ds.slice(5, 7);
  if (sport === "NFL") return m >= 8 ? y : y - 1;
  if (sport === "NBA" || sport === "NHL") return m >= 9 ? y + 1 : y;
  return y;
}
// Which season of each sport an NFL-start calendar (C or B) plays: the NFL season it opens with,
// the NBA/NHL seasons that start that fall, and the next year's MLB season.
function leagueSeason(sport, cal){ const y = +cal.start.slice(0, 4); return sport === "NFL" ? y : y + 1; }
const cache = new Map();
async function fetchLog(sport, id, season, cat){
  const k = [sport, id, season, cat].join("|"); if (cache.has(k)) return cache.get(k);
  const pr = (async () => {
    for (let i = 0; i < 3; i++){
      try { const r = await fetch(URL(sport, id, season, cat), { headers: { "user-agent": "quad-league-scoring" } }); if (r.status === 404) return null; if (r.ok) return await r.json(); }
      catch(e){}
      await new Promise(r => setTimeout(r, 800 * (i + 1)));
    }
    return null;
  })();
  cache.set(k, pr); return pr;
}
// All of a player's games in the given seasons: [{date, pts}] (regular season and playoffs).
async function playerGames(p, seasons){
  if (!p.espn) return [];
  const groups = p.sport === "MLB" ? (p.pos.includes("P") ? (p.twoWay ? [["P", "pitching"], ["H", null]] : [["P", "pitching"]]) : [["H", null]])
    : p.sport === "NHL" ? [[p.pos.includes("G") ? "G" : "S", null]] : p.sport === "NFL" ? [[p.pos.includes("K") ? "K" : "O", null]] : [["X", null]];
  const out = [];
  for (const season of seasons) for (const [group, cat] of groups){
    const d = await fetchLog(p.sport, p.espn, season, cat); if (!d || !d.names) continue;
    for (const st of d.seasonTypes || []){
      if (/pre.?season|all.?star/i.test(st.displayName || "")) continue;
      for (const c of st.categories || []) for (const e of c.events || []){
        const meta = (d.events || {})[e.eventId] || {}; if (!meta.gameDate) continue;
        const v = {}; d.names.forEach((nm, i) => v[nm] = e.stats[i]);
        out.push({ date: W.etDate(Date.parse(meta.gameDate)), pts: gamePoints(p.sport, group, v, meta), ev: e.eventId + group, group });
      }
    }
  }
  const seen = new Set(); return out.filter(g => !seen.has(g.ev) && seen.add(g.ev));
}
async function pool(items, n, fn){ const q = items.slice(); await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }

async function scoreLeague(lg, M, today){
  const settings = M.settings, cal = E.CALENDARS[settings.calendar], B = W.bounds(cal, settings.calendar), T = settings.teams, rows = [];
  if (!lg.holdings.length) return rows;
  const ids = [...new Set(lg.holdings.map(h => h.id))], games = new Map();
  await pool(ids, 8, async id => {
    const p = M.byId.get(id); if (!p || p.coach) return;
    const seasons = [...new Set([B.from, B.to].filter(ds => ds <= today).concat([today < B.to ? today : B.to]).map(ds => seasonOf(p.sport, ds)))];
    // calendar-year leagues count every game played in 2027; the others count one season per sport
    // (NFL to NFL: the 2026 NFL season, 2026-27 NBA/NHL, 2027 MLB)
    const keep = g => g.date >= B.from && g.date <= B.to && g.date <= today && (settings.calendar === "A" || seasonOf(p.sport, g.date) === leagueSeason(p.sport, cal));
    games.set(id, (await playerGames(p, seasons)).filter(keep));
  });
  for (const sp of E.SPORTS) for (let w = 1; w <= cal.len; w++){
    const win = W.weekWindow(cal, sp, w); if (win.from > today || win.to < B.from || win.from > B.to) continue;
    const final = win.to < today, weekRows = [];
    for (let t = 0; t < T; t++){
      const entries = [];
      for (const id of ids){
        const p = M.byId.get(id); if (!p || p.sport !== sp || p.coach || (E.isK(p) && !E.hasK(settings))) continue;
        if (!W.heldAll(lg.holdings, t, id, win.start, win.end)) continue;
        const wk = (games.get(id) || []).filter(g => g.date >= win.from && g.date <= win.to), pts = wk.reduce((a, g) => a + g.pts, 0);
        // a two-way player (Ohtani) is P-eligible only in a week he pitched; all his points count wherever he plays
        const pos = p.twoWay && !wk.some(g => g.group === "P") ? p.pos.filter(q => q !== "P") : null;
        if (pts) entries.push(pos ? { p, pts, pos } : { p, pts });
      }
      const lu = E.lineupFrom(entries, sp, settings), m = E.multFor(sp, settings);
      weekRows.push({ w, slot: t, sport: sp, pts: Math.round(lu.total * m * 10) / 10, final,
        lineup: lu.fills.map(f => ({ s: f.slot, id: f.player ? f.player.id : null, pts: Math.round(f.pts * m * 10) / 10 })) });
    }
    if (weekRows.some(r => r.pts !== 0)) rows.push(...weekRows);
  }
  return rows;
}
async function run(leagues, todayOverride){
  const { leagueModel } = require("./lib.js"), today = todayOverride || W.etDate(Date.now());
  for (const lg of leagues){
    if (!lg.holdings.length) continue;
    const rows = await scoreLeague(lg, leagueModel(lg), today);
    for (let i = 0; i < Math.max(rows.length, 1); i += 400) await rpc("job_write_scores", { p_league: lg.id, p_rows: rows.slice(i, i + 400), p_first: i === 0 });
    console.log(`${lg.name}: ${rows.length} team-weeks written`);
  }
}
module.exports = { run, gamePoints, playerGames, seasonOf, scoreLeague };
if (require.main === module){
  if (!ready()){ console.log("SUPABASE_URL / SUPABASE_SERVICE_KEY not set; nothing to do."); process.exit(0); }
  rpc("job_leagues").then(l => run(l)).catch(e => { console.error(e); process.exit(1); });
}
