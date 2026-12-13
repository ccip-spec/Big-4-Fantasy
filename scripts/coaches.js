/* Coach bonus from real results (used by the scoring job). Each sport's coaches are paid once,
   in the week that sport's title is decided inside the league's calendar (engine coachPayWeek):
   playoffs or miss, final, title, and bottom 3 of the regular season (BONUS.coach).
   Postseason games and the final come from ESPN's scoreboard; the bottom 3 from ESPN's standings.
   A calendar whose window ends before the sport's playoffs (MLB in NFL-to-NFL leagues) pays at
   the end of the window from the standings then: top PLAYOFF_N make the playoffs, no final or title. */
const E = require("../engine.js"), W = require("../weeks.js");
const PATH = { NFL: "football/nfl", NBA: "basketball/nba", NHL: "hockey/nhl", MLB: "baseball/mlb" };
const FINAL = { NFL: /super bowl/i, NBA: /nba finals/i, NHL: /stanley cup final/i, MLB: /world series/i };
const ymd = ds => ds.replace(/-/g, "");
// ESPN season label for a date (same rule as score.js)
function seasonOf(sport, ds){
  const y = +ds.slice(0, 4), m = +ds.slice(5, 7);
  if (sport === "NFL") return m >= 8 ? y : y - 1;
  if (sport === "NBA" || sport === "NHL") return m >= 9 ? y + 1 : y;
  return y;
}
// ESPN club -> our abbreviation (by abbreviation, else by name)
function clubKey(sport, team, clubs){
  const a = team.abbreviation, c = clubs.find(x => x.abbr === a) || clubs.find(x => x.name === team.displayName || x.name === team.name);
  return c ? c.abbr : a;
}
function standingsTable(d, sport, clubs){
  const out = {};
  const walk = n => { for (const c of n.children || []) walk(c);
    for (const e of (n.standings || {}).entries || []){ const st = {}; for (const x of e.stats || []) st[x.name] = x.value;
      const w = st.wins || 0, l = st.losses || 0, otl = st.otLosses || st.overtimeLosses || 0, t = st.ties || 0, gp = w + l + otl + t;
      out[clubKey(sport, e.team, clubs)] = gp ? (sport === "NHL" ? (2 * w + otl) / (2 * gp) : (w + t / 2) / gp) : 0; } };
  if (d) walk(d);
  return out;
}
/* Results for one sport in one league calendar. get(url) -> parsed JSON or null.
   Returns null until the sport's result is final, else { week, clubs: {abbr: {pts, made, fin, won, bot}} }. */
async function coachResults(sport, calName, today, clubs, get, B){
  const cal = E.CALENDARS[calName], post = Object.keys((E.POST[calName] || {})[sport] || {}).map(Number).sort((a, b) => a - b);
  const week = E.coachPayWeek(sport, calName), B0 = B || E.BONUS.coach, res = {};
  const pay = (abbr, made, fin, won, bot) => res[abbr] = { pts: (made ? B0.playoffs : B0.miss) + (fin ? B0.final : 0) + (won ? B0.title : 0) + (bot ? B0.bottom3 : 0), made, fin, won, bot };
  if (post.length){
    const from = W.weekWindow(cal, sport, post[0]).from, to = W.weekWindow(cal, sport, post[post.length - 1]).to;
    if (today < from) return null;
    const sb = await get(`https://site.api.espn.com/apis/site/v2/sports/${PATH[sport]}/scoreboard?dates=${ymd(W.addDays(from, -10))}-${ymd(W.addDays(to, 14))}&limit=1000`);
    const evs = ((sb && sb.events) || []).filter(e => e.season && +e.season.type === 3);
    const made = new Set(), wins = {}; let finalDate = null, finalists = new Set();
    for (const e of evs){
      const c = (e.competitions || [])[0]; if (!c) continue;
      const teams = (c.competitors || []).map(x => ({ k: clubKey(sport, x.team || {}, clubs), win: !!x.winner }));
      teams.forEach(t => made.add(t.k));
      const label = [e.name, e.shortName].concat((c.notes || []).map(n => n.headline)).join(" ");
      if (FINAL[sport].test(label)){
        teams.forEach(t => finalists.add(t.k)); finalDate = (e.date || "").slice(0, 10);
        if (c.status && c.status.type && c.status.type.completed) teams.forEach(t => { if (t.win) wins[t.k] = (wins[t.k] || 0) + 1; });
      }
    }
    const need = sport === "NFL" ? 1 : 4, champ = Object.keys(wins).find(k => wins[k] >= need);
    if (!champ) return null;                                         // title not decided yet
    const tbl = standingsTable(await get(`https://site.api.espn.com/apis/v2/sports/${PATH[sport]}/standings?season=${seasonOf(sport, finalDate || to)}`), sport, clubs);
    const order = clubs.map(c => c.abbr).filter(a => tbl[a] !== undefined).sort((a, b) => tbl[a] - tbl[b]), bottom = new Set(order.slice(0, 3));
    for (const c of clubs) pay(c.abbr, made.has(c.abbr), finalists.has(c.abbr), c.abbr === champ, bottom.has(c.abbr));
    return { week, clubs: res };
  }
  // no playoffs inside this calendar: standings at the end of the sport's window
  const end = W.weekWindow(cal, sport, week).to;
  if (today <= end) return null;
  const tbl = standingsTable(await get(`https://site.api.espn.com/apis/v2/sports/${PATH[sport]}/standings?season=${seasonOf(sport, end)}`), sport, clubs);
  const order = clubs.map(c => c.abbr).filter(a => tbl[a] !== undefined).sort((a, b) => tbl[b] - tbl[a]);
  if (!order.length) return null;
  const top = new Set(order.slice(0, E.PLAYOFF_N[sport])), bottom = new Set(order.slice(-3));
  for (const c of clubs) pay(c.abbr, top.has(c.abbr), false, false, bottom.has(c.abbr));
  return { week, clubs: res };
}
/* week_scores rows for a league's coaches: sport "HC-NFL" etc. (standings add them as a bonus). */
async function coachRows(lg, M, today, get, cache = new Map()){
  if (!M.settings.coaches) return [];
  const rows = [], B = E.bonusFor(M.settings).coach, cal = M.settings.calendar;
  for (const sp of E.SPORTS){
    const key = sp + cal + today;
    if (!cache.has(key)) cache.set(key, coachResults(sp, cal, today, (M.clubs || {})[sp] || [], get).catch(() => null));
    const r = await cache.get(key); if (!r) continue;
    const held = new Map();
    for (const h of lg.holdings) if (h.id.startsWith(sp + ":coach:") && h.until === null) held.set(h.slot, h.id);
    for (const [slot, id] of held){
      const abbr = id.split(":").pop(), x = r.clubs[abbr]; if (!x) continue;
      const why = x.won ? "title" : x.fin ? "final" : x.made ? "playoffs" : "missed";
      const val = Math.round(((x.made ? B.playoffs : B.miss) + (x.fin ? B.final : 0) + (x.won ? B.title : 0) + (x.bot ? B.bottom3 : 0)) * 10) / 10;
      rows.push({ w: r.week, slot, sport: "HC-" + sp, pts: val, final: true, lineup: [{ s: "HC", id, pts: val, why: why + (x.bot ? ", bottom 3" : "") }] });
    }
  }
  return rows;
}
module.exports = { coachResults, coachRows, standingsTable, seasonOf };
