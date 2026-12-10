// Formats + "after the draft" coach rounds, end to end through the database and the auto-pick job.
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { E, rpc } = require("../scripts/lib.js");
let pass = 0, fail = 0; const ck = (n, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n}${!ok && info !== undefined ? "  [" + info + "]" : ""}`); };
const anon = async (fn, args) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "anon" }, body: JSON.stringify(args) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
(async () => {
  const settings = { seed: 77, teams: 4, bench: 16, calendar: "A", fmt: { NFL: "flex", NBA: "g4", NHL: "flex", MLB: "inf" }, coaches: true, coachMode: "after",
    startWeek: 1, tx: { mode: "none", waiver: "faab", faab: 0 } };
  settings.mainPicks = E.mainRounds(settings) * settings.teams;
  const plan = E.draftPlan(settings, settings.seed);
  ck("plan: 56 main rounds + 4 coach rounds", plan.length === (56 + 4) * 4 && plan.slice(-16).every(x => x.phase === "C" && x.sport === null), plan.length);
  const r = await anon("create_league", { p_name: "After test", p_settings: settings, p_plan: plan.map(x => x.t), p_clock: 1, p_pause: false, p_start: new Date(Date.now() - 6e4).toISOString() });
  const codes = r.teams.map(t => t.code);
  // a coach can't be taken in the main rounds
  const first = plan[0].t;
  try { await anon("make_pick", { p_code: codes[first], p_player: "NFL:coach:PHI", p_n: 0, p_completes: null }); ck("coach refused in main rounds", false); }
  catch(e){ ck("coach refused in main rounds", /after the main draft/.test(e.message), e.message); }
  for (const c of codes) await anon("set_team", { p_code: c, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  const { run } = require("../scripts/autopick.js");
  let made = 0; for (let i = 0; i < 6; i++) made += await run(await rpc("job_leagues"));
  const lg = (await rpc("job_leagues")).find(l => l.id === r.league_id);
  ck("every pick made", lg.picks.length === plan.length, `${lg.picks.length}/${plan.length}`);
  const st = await anon("league_state", { p_league: r.league_id });
  const M = require("../scripts/lib.js").leagueModel(lg);
  for (let t = 0; t < 4; t++){
    const mine = lg.picks.filter(p => p.slot === t).map(p => M.byId.get(p.id));
    const coaches = mine.filter(p => p.coach).map(p => p.sport).sort().join(",");
    ck(`team ${t + 1}: lineups full, one coach per sport, coaches last`, E.rosterState(mine, settings).open === 0 && coaches === "MLB,NBA,NFL,NHL"
      && lg.picks.filter(p => p.slot === t).slice(-4).every(p => p.kind === "coach"), `${E.rosterState(mine, settings).open} open, ${coaches}`);
    ck(`team ${t + 1}: no kickers in a no-kicker league`, !mine.some(E.isK));
  }
  ck("holdings sent once the draft is done", st.holdings.length === plan.length, st.holdings.length);
  // undo a coach round pick puts that team back on the clock
  const cc = r.commish_code; await anon("commish_undo", { p_code: cc });
  const s2 = await anon("league_state", { p_league: r.league_id });
  ck("undo a coach pick: draft reopens", s2.picks.length === plan.length - 1 && s2.holdings.length === 0, s2.picks.length);
  console.log(`\nPASS ${pass}  FAIL ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
