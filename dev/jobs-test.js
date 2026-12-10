// Job test against the local stand-in: draft a calendar-C league by auto-pick, then score it with real ESPN game logs.
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { E, rpc } = require("../scripts/lib.js"), auto = require("../scripts/autopick.js"), score = require("../scripts/score.js");
const anon = async (fn, a) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "dev" }, body: JSON.stringify(a) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
(async () => {
  const st = { seed: 777, teams: 4, bench: 18, calendar: process.argv[2] || "C", catcherSlot: true, kickers: false, coaches: false, startWeek: 1, transactions: false, tx: { mode: "both", waiver: "faab", faab: 100 } };
  const plan = E.draftPlan(st, st.seed).map(x => x.t);
  const L = await anon("create_league", { p_name: "Jobs " + st.calendar, p_settings: st, p_plan: plan, p_clock: 12, p_pause: false, p_start: new Date(Date.now() - 60e3).toISOString() });
  for (const t of L.teams) await anon("set_team", { p_code: t.code, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  for (let i = 0; i < 5; i++){ const ls = (await rpc("job_leagues")).filter(l => l.id === L.league_id); await auto.run(ls); }
  const lg = (await rpc("job_leagues")).find(l => l.id === L.league_id);
  console.log("picks", lg.picks.length, "of", lg.plan.length, "holdings", lg.holdings.length);
  const t0 = Date.now(); await score.run([lg]); console.log("scored in", ((Date.now() - t0) / 1000).toFixed(0), "s");
  const s = await anon("league_state", { p_league: L.league_id });
  const by = {}; for (const r of s.scores) by[r.sport] = (by[r.sport] || 0) + 1;
  console.log("score rows by sport", JSON.stringify(by), "weeks", [...new Set(s.scores.map(r => r.w))].sort((a,b)=>a-b).join(","));
  const tot = {}; for (const r of s.scores) (tot[r.slot] ||= {})[r.sport] = ((tot[r.slot] || {})[r.sport] || 0) + +r.pts;
  console.log("season totals by team/sport", JSON.stringify(tot));
  const d = await anon("week_detail", { p_league: L.league_id, p_week: 12 });
  const nba = d.find(r => r.slot === 0 && r.sport === "NBA"); console.log("week 12 team 1 NBA", nba && nba.pts, nba && JSON.stringify(nba.lineup.slice(0, 4)));
  require("fs").writeFileSync("/tmp/jobs-league.json", JSON.stringify({ id: L.league_id, codes: L.teams, cc: L.commish_code }));
})().catch(e => { console.error(e); process.exit(1); });
